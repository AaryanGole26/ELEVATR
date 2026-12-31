"""ELEVATR resume tools API: checks a resume against a job, and builds one."""
import contextlib
import json
import logging
import os
import re
import time
from typing import List, Optional

import requests
import uvicorn
from dotenv import load_dotenv

HERE = os.path.dirname(os.path.abspath(__file__))
# Real environment variables take priority. All services share the root .env.local.
load_dotenv(os.path.join(HERE, ".env"))
load_dotenv(os.path.join(HERE, "..", "..", ".env.local"))

from fastapi import FastAPI, Form, Request, UploadFile  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse, Response, StreamingResponse  # noqa: E402
from pydantic import BaseModel  # noqa: E402

import agents  # noqa: E402
import analysis  # noqa: E402
import mcp_server  # noqa: E402
from job_link import LinkError, read_job_link  # noqa: E402
from parser import UnreadableFile, parse_resume  # noqa: E402
from render import TEMPLATES, build_resume  # noqa: E402
from report import build_report  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("resume-api")

mcp_app = mcp_server.http_app()


@contextlib.asynccontextmanager
async def lifespan(_app):
    async with mcp_server.server.session_manager.run():
        yield


app = FastAPI(title="ELEVATR resume tools", lifespan=lifespan)
app.router.routes.extend(mcp_app.routes)  # MCP over HTTP, at /mcp

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
RATE_WINDOW_SECONDS = 60
RATE_LIMITS = {"/analyze-resume": 10, "/extract-job": 10, "/upload_resume": 20, "/generate_resume": 40, "/export-pdf": 20, "/chat": 20, "/agents/run": 6, "/mcp": 120}
_calls: dict = {}

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.environ.get(
            "RESUME_API_ALLOWED_ORIGINS",
            "http://localhost:8080,http://127.0.0.1:8080,http://localhost:3000,http://127.0.0.1:3000",
        ).split(",")
        if origin.strip()
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def problem(message, status=400):
    return JSONResponse({"error": message}, status_code=status)


def caller(request):
    """The visitor's address. On a host, connections come from its proxy, which names the visitor in a header."""
    if os.environ.get("TRUST_PROXY_HEADERS") == "true":
        named = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        if named:
            return named
    return request.client.host if request.client else ""


@app.middleware("http")
async def limit_requests(request: Request, call_next):
    try:
        size = int(request.headers.get("content-length") or 0)
    except ValueError:
        return problem("Invalid request.")
    if size > MAX_UPLOAD_BYTES:
        return problem("That file is too large. The limit is 10 MB.", 413)

    limit = RATE_LIMITS.get(request.url.path)
    if limit and request.method == "POST":
        key, now = (caller(request), request.url.path), time.time()
        if len(_calls) > 10_000:
            _calls.clear()
        recent = [at for at in _calls.get(key, []) if at > now - RATE_WINDOW_SECONDS]
        if len(recent) >= limit:
            return problem("Too many requests. Please wait a minute and try again.", 429)
        _calls[key] = [*recent, now]
    return await call_next(request)


@app.exception_handler(Exception)
async def unexpected_error(request, exc):
    # The details stay in the server log: stack traces reveal internals to callers.
    logger.error("Unhandled error on %s", request.url.path, exc_info=exc)
    return problem("Something went wrong on our side. Please try again.", 500)


@app.get("/")
def health():
    return {"status": "running", "ai_suggestions": analysis.client is not None}


class JobLink(BaseModel):
    url: str


# Plain "def" routes run in a thread, so slow parsing, network and AI calls don't block other people.
@app.post("/extract-job")
def extract_job(payload: JobLink):
    try:
        return read_job_link(payload.url[:2000])
    except LinkError as exc:
        return problem(str(exc), 422)


@app.post("/analyze-resume")
def analyze_resume(file: UploadFile, job_description: str = Form(...)):
    job_description = job_description.strip()[:50_000]
    if len(job_description) < 40:
        return problem("Paste the full job description, so there's something to compare with.")
    try:
        return analysis.analyze(file.file.read(), job_description)
    except analysis.UnreadableResume as exc:
        return problem(str(exc), 422)


@app.post("/agents/run")
def run_agents(file: UploadFile, job_description: str = Form(...)):
    """Runs the hiring workflow. Sends one line of JSON as each agent finishes, then the result."""
    job_description = job_description.strip()[: mcp_server.MAX_JOB]
    if len(job_description) < 40:
        return problem("Paste the full job description, so there's something to compare with.")
    try:
        resume_text = analysis.read_pdf(file.file.read())[0][: mcp_server.MAX_RESUME]
    except analysis.UnreadableResume as exc:
        return problem(str(exc), 422)

    async def lines():
        try:
            async for event in agents.stream(resume_text, job_description):
                yield json.dumps(event) + "\n"
        except Exception as exc:
            logger.error("The agents stopped", exc_info=exc)
            yield json.dumps({"error": "The agents stopped before they finished. Please try again."}) + "\n"

    # Without no-transform, a proxy may hold the lines back and send them all at the end.
    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"})


class Report(BaseModel):
    result: dict
    title: Optional[str] = ""


@app.post("/export-pdf")
def export_pdf(payload: Report):
    """Builds the report from the result the page holds. Nothing is kept here between requests."""
    try:
        pdf = build_report(payload.result, (payload.title or "")[:150])
    except (KeyError, TypeError, ValueError):
        return problem("That result is incomplete. Run the check again.")
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": 'attachment; filename="resume-check.pdf"'})


@app.get("/templates")
def templates():
    return {"templates": [{"id": key, "label": look["label"]} for key, look in TEMPLATES.items()]}


@app.post("/upload_resume")
def upload_resume(file: UploadFile):
    try:
        return {"parsed": parse_resume(file.file.read(), file.filename or "")}
    except UnreadableFile as exc:
        return problem(str(exc), 422)


class ResumeRequest(BaseModel):
    template: str = "modern"
    data: dict


@app.post("/generate_resume")
def generate_resume(payload: ResumeRequest):
    try:
        pdf = build_resume(payload.data, payload.template)
    except ValueError as exc:
        return problem(str(exc))
    info = payload.data.get("personalInfo")
    name = re.sub(r"[^A-Za-z0-9]+", "-", str(info.get("name") or "") if isinstance(info, dict) else "").strip("-").lower()
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name or "my"}-resume.pdf"'})


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    messages: List[ChatMessage]


CHAT_PROMPT = (
    "You are Neuro, the assistant in Elevatr's resume tools. Help with resumes, job descriptions and interview preparation. "
    "Be brief and practical. Never invent experience, numbers or qualifications for someone's resume: ask them for the facts."
)


@app.post("/chat")
def chat(payload: ChatRequest):
    """The provider key stays on the server."""
    api_key = os.environ.get("GROQ_API_KEY", "")
    if not api_key:
        return problem("The assistant isn't set up on this server.", 503)
    messages = [
        {"role": message.role, "content": message.content[:4000]}
        for message in payload.messages[-20:]
        if message.role in ("user", "assistant") and message.content.strip()
    ]
    if not messages:
        return problem("Type a message first.")
    try:
        response = requests.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json={"model": os.environ.get("GROQ_MODEL") or "openai/gpt-oss-20b", "messages": [{"role": "system", "content": CHAT_PROMPT}, *messages], "max_tokens": 700},
            timeout=30,
        )
        response.raise_for_status()
        return {"reply": response.json()["choices"][0]["message"]["content"]}
    except Exception as exc:
        logger.warning("Chat provider failed: %s", type(exc).__name__)
        return problem("The assistant is unavailable right now. Please try again shortly.", 503)


if __name__ == "__main__":
    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8000)))
