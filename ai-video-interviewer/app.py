"""ELEVATR AI interview service.

Runs the live interview: questions, speech and session signals. The main app hands over each
interview server-to-server, and this service reports the transcript back the same way, so the
candidate's browser never holds the resume, the callback URL or the shared secret.

One interview has exactly one room. Relaunching, reloading or changing device rejoins that room
with the same questions, and a finished room never reopens.
"""
import hmac
import logging
import os
import shutil
import subprocess
import tempfile
import threading
import time
from uuid import uuid4

import requests
import speech_recognition as sr
from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request, send_file
from flask_cors import CORS
from gtts import gTTS
from pypdf import PdfReader
from werkzeug.middleware.proxy_fix import ProxyFix

from question_engine import QuestionEngine, extract_priority_topics
from store import RoomStore

HERE = os.path.dirname(os.path.abspath(__file__))

# Real environment variables take priority over this file. All services share the root .env.local.
load_dotenv(os.path.join(HERE, "..", ".env.local"))

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("interview-service")

SERVICE_SECRET = os.environ.get("INTERVIEW_SERVICE_SECRET", "")
MAIN_APP_URL = os.environ.get("NEXT_PUBLIC_APP_URL", "http://localhost:3000").rstrip("/")
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("INTERVIEW_ALLOWED_ORIGINS", MAIN_APP_URL).split(",")
    if origin.strip()
]
DATA_DIR = os.environ.get("INTERVIEW_DATA_DIR", os.path.join(HERE, "data"))

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_ANSWER_CHARS = 6000
MAX_FIELD_CHARS = 60_000
MAX_EVENTS = 200
MAX_STRIKES = 3
# After time runs out, how long a last answer may still arrive before the room closes itself.
OVERTIME_SECONDS = 60
# A delivered room keeps only its "finished" marker, so its link can explain itself.
ROOM_TTL_SECONDS = 7 * 24 * 60 * 60
PRACTICE_TTL_SECONDS = 3 * 60 * 60
# Each round asks the database what is open, so it isn't run more often than it needs to be.
HOUSEKEEPING_SECONDS = 30

# Leaving the interview counts towards ending it. The rest is noted for HR: a camera can lose a
# face because of lighting, skin tone or a fidget, and that must not cost anyone an interview.
STRIKE_EVENTS = {"left_screen"}
NOTED_EVENTS = {"no_face", "several_faces", "camera_off", "camera_dark", "pasted"}

app = Flask(__name__, static_folder="static", template_folder="templates")
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
if os.environ.get("TRUST_PROXY_HEADERS") == "true":
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
CORS(app, resources={r"/health": {"origins": ALLOWED_ORIGINS}})

engine = QuestionEngine()
# With DATABASE_URL, rooms live in the same Postgres as everything else and survive a host that wipes its disk.
rooms = RoomStore(os.environ.get("DATABASE_URL") or os.path.join(DATA_DIR, "rooms.db"))
AUDIO_DIR = os.path.join(DATA_DIR, "audio")
os.makedirs(AUDIO_DIR, exist_ok=True)


def now():
    return time.time()


def clamp(value, default, low, high):
    try:
        value = int(value)
    except (TypeError, ValueError):
        value = default
    return max(low, min(value, high))


def refuse(message, status, code=None):
    return jsonify({"error": message, "code": code}), status


# ── Rooms ────────────────────────────────────────────────────────────────────────────────────────

def new_room(job_title, job_desc, resume_text, max_questions, minutes, interview_id="", callback_url="", callback_token="", topics=()):
    return {
        "id": str(uuid4()),
        "created_at": now(),
        "interview_id": interview_id,
        "job_title": job_title,
        "job_desc": job_desc,
        "resume_text": resume_text,
        "jd_topics": list(topics) or extract_priority_topics(job_desc, 14),
        "resume_topics": extract_priority_topics(resume_text, 14),
        "covered_topics": [],
        "used_templates": [],
        "turns": [],
        "max_questions": max_questions,
        "limit_seconds": minutes * 60,
        "started_at": None,
        "ended_at": None,
        "end_reason": "",
        "connection": None,
        "strikes": 0,
        "events": [],
        "callback_url": callback_url,
        "callback_token": callback_token,
        "delivered": not callback_url,
        "next_delivery_at": 0,
        "delivery_attempts": 0,
    }


def questions_asked(room):
    return sum(1 for turn in room["turns"] if turn["role"] == "interviewer")


def elapsed(room):
    return int((room["ended_at"] or now()) - room["started_at"]) if room["started_at"] else 0


def snapshot(room):
    """What the candidate's page shows. The resume, callback URL and token are never included."""
    return {
        "turns": [{"role": turn["role"], "text": turn["text"]} for turn in room["turns"]],
        "question": questions_asked(room),
        "max_questions": room["max_questions"],
        "remaining_seconds": max(0, room["limit_seconds"] - elapsed(room)),
        "strikes": room["strikes"],
        "max_strikes": MAX_STRIKES,
        "ended": bool(room["ended_at"]),
        "end_reason": room["end_reason"],
        "practice": not room["interview_id"],
    }


def end_room(room, reason):
    if room["ended_at"]:
        return
    room["ended_at"] = now()
    room["end_reason"] = reason


def main_app(room, path, payload, timeout):
    return requests.post(
        f"{room['callback_url']}/{path}",
        json={"callback_token": room["callback_token"], **payload},
        headers={"X-Elevatr-Service-Secret": SERVICE_SECRET},
        timeout=timeout,
    )


def deliver(room_id):
    """Sends a finished interview to the main app. Housekeeping retries until it gets through."""
    with rooms.edit(room_id) as room:
        if not room or room["delivered"] or not room["ended_at"] or now() < room["next_delivery_at"]:
            return bool(room and room["delivered"])
        room["delivery_attempts"] += 1
        room["next_delivery_at"] = now() + min(600, 10 * 2 ** room["delivery_attempts"])
        try:
            response = main_app(room, "result", {
                "turns": [{"role": turn["role"], "text": turn["text"]} for turn in room["turns"]],
                "questions_answered": sum(1 for turn in room["turns"] if turn["role"] == "candidate"),
                "max_questions": room["max_questions"],
                "active_interview_seconds": elapsed(room),
                "proctor_violations": room["strikes"],
                "proctor_events": room["events"],
                "completion_reason": room["end_reason"][:500],
            }, timeout=20)
        except requests.RequestException as exc:
            logger.error("Result delivery failed for %s: %s", room["interview_id"], type(exc).__name__)
            return False
        # 409 and 410 mean the main app already holds a final state for this interview.
        if not response.ok and response.status_code not in (409, 410):
            logger.error("Result delivery for %s returned %s", room["interview_id"], response.status_code)
            return False
        room["delivered"] = True
        evaluate = {key: room[key] for key in ("callback_url", "callback_token", "interview_id")}
        # Nothing personal is needed here any more. The main app holds the only copy.
        room.update(job_desc="", resume_text="", turns=[], events=[], callback_token="",
                    jd_topics=[], resume_topics=[])

    # Also after a 409: an earlier attempt may have been saved without its reply reaching us.
    if response.ok or response.status_code == 409:
        threading.Thread(target=request_evaluation, args=(evaluate,), daemon=True).start()
    return True


def request_evaluation(room):
    try:
        main_app(room, "evaluate", {}, timeout=300)
    except requests.RequestException as exc:
        # The transcript is safe, and HR has a button to evaluate it.
        logger.warning("Evaluation request failed for %s: %s", room["interview_id"], type(exc).__name__)


def housekeeping():
    """Closes rooms whose candidate left, retries deliveries, and deletes old data."""
    for room_id in rooms.ids():
        with rooms.edit(room_id) as room:
            if not room:
                continue
            if room["started_at"] and not room["ended_at"] and now() > room["started_at"] + room["limit_seconds"] + OVERTIME_SECONDS:
                answered_all = questions_asked(room) and room["turns"][-1]["role"] == "candidate"
                end_room(room, "Time ran out." if answered_all else "The candidate left before finishing.")
            ttl = ROOM_TTL_SECONDS if room["interview_id"] else PRACTICE_TTL_SECONDS
            # An undelivered interview is never deleted, however old it is.
            expired = room["delivered"] and now() > room["created_at"] + ttl
            pending = room["ended_at"] and not room["delivered"]
        if expired:
            rooms.delete(room_id)
        elif pending:
            deliver(room_id)
    for entry in os.scandir(AUDIO_DIR):
        if entry.stat().st_mtime < now() - 3600:
            os.remove(entry.path)


def housekeeping_loop():
    # The first round runs at once: after a restart, finished interviews may be waiting to go out.
    while True:
        try:
            housekeeping()
        except Exception:
            logger.exception("Housekeeping failed")
        time.sleep(HOUSEKEEPING_SECONDS)


# ── Speech ───────────────────────────────────────────────────────────────────────────────────────

def find_ffmpeg():
    found = os.environ.get("FFMPEG_BINARY") or shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


FFMPEG = find_ffmpeg()


def transcribe(audio_file):
    """Each request gets its own temp directory, so concurrent candidates can't mix up audio."""
    with tempfile.TemporaryDirectory(prefix="elevatr_audio_") as folder:
        source, target = os.path.join(folder, "in.webm"), os.path.join(folder, "out.wav")
        audio_file.save(source)
        subprocess.run([FFMPEG, "-y", "-i", source, "-ac", "1", "-ar", "16000", target], check=True, capture_output=True, timeout=60)
        recognizer = sr.Recognizer()
        with sr.AudioFile(target) as stream:
            return recognizer.recognize_google(recognizer.record(stream))


def extract_pdf_text(file_storage):
    try:
        return "\n".join(page.extract_text() or "" for page in PdfReader(file_storage.stream).pages[:10]).strip()[:20_000]
    except Exception as exc:
        logger.warning("Could not read uploaded PDF: %s", type(exc).__name__)
        return ""


# ── Pages ────────────────────────────────────────────────────────────────────────────────────────

@app.after_request
def security_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    # The room id is in the address, so it is never sent to another site.
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(self), fullscreen=(self)"
    if not request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(413)
def too_large(_error):
    return refuse("That file is too large.", 413)


@app.route("/")
def index():
    room_id = (request.args.get("context_id") or "").strip()
    room = rooms.get(room_id) if room_id else None
    state = "practice" if not room_id else "missing" if not room else "ended" if room["ended_at"] else "ready"
    page = {"state": state, "main_app_url": MAIN_APP_URL}
    if room:
        page.update(room_id=room_id, job_title=room["job_title"], max_questions=room["max_questions"],
                    minutes=room["limit_seconds"] // 60, started=bool(room["started_at"]), max_strikes=MAX_STRIKES,
                    practice=not room["interview_id"])
    return render_template("index.html", page=page)


@app.route("/health")
def health():
    return jsonify({"status": "ok", "ai_questions": engine.ai_enabled, "server_transcription": bool(FFMPEG)})


@app.route("/favicon.ico")
def favicon():
    return ("", 204)


# ── API ──────────────────────────────────────────────────────────────────────────────────────────

@app.route("/handoff-context", methods=["POST"])
def handoff_context():
    """Accepts an interview from the main app. Only callers holding the shared secret are allowed."""
    provided = request.headers.get("X-Elevatr-Service-Secret", "")
    if not SERVICE_SECRET or not hmac.compare_digest(provided.encode(), SERVICE_SECRET.encode()):
        return refuse("Unauthorized", 401)

    payload = request.get_json(silent=True) or {}
    interview_id = str(payload.get("interview_id") or "").strip()
    job_desc = (payload.get("job_desc") or "").strip()[:MAX_FIELD_CHARS]
    callback_url = (payload.get("callback_url") or "").strip().rstrip("/")
    if not interview_id or not job_desc or not callback_url.startswith(("http://", "https://")):
        return refuse("Missing interview, job description or callback URL.", 400)

    fresh = new_room(
        str(payload.get("job_title") or "this role")[:200], job_desc,
        (payload.get("resume_text") or "").strip()[:MAX_FIELD_CHARS],
        clamp(payload.get("max_questions"), 8, 1, 30), clamp(payload.get("time_limit_minutes"), 20, 1, 180),
        interview_id, callback_url, str(payload.get("callback_token") or ""),
        [str(topic)[:60] for topic in payload.get("topics") or []][:14],
    )
    room_id = rooms.add(fresh)
    if room_id != fresh["id"]:
        with rooms.edit(room_id) as room:
            # Not started yet: take the latest details, in case HR changed the slot or the length.
            if not room["started_at"] and not room["ended_at"]:
                room.update({key: value for key, value in fresh.items() if key not in ("id", "created_at", "events")})
    return jsonify({"success": True, "context_id": room_id, "launch_url": f"/?context_id={room_id}"})


def ask_next(room, opening=False):
    question, source = engine.next_question(room, opening=opening)
    room["turns"].append({"role": "interviewer", "text": question})
    logger.info("Question %s asked (source: %s)", questions_asked(room), source)


@app.route("/join", methods=["POST"])
def join():
    """Starts the interview, or rejoins it. The newest window takes over from any older one."""
    room_id = str((request.get_json(silent=True) or {}).get("room_id") or "")
    with rooms.edit(room_id) as room:
        if not room:
            return refuse("This room no longer exists. Please reopen it from your interview link.", 404, "missing")
        if room["ended_at"]:
            return refuse("This interview is finished, and the room is locked.", 410, "ended")

        if not room["started_at"]:
            if room["callback_url"]:
                # The main app has the final say on whether the room is open.
                try:
                    allowed = main_app(room, "start", {}, timeout=10)
                except requests.RequestException:
                    return refuse("We couldn't reach the hiring team's system. Please try again in a moment.", 503)
                if not allowed.ok:
                    message = (allowed.json() if "json" in allowed.headers.get("content-type", "") else {}).get("message")
                    return refuse(message or "This interview can't be started right now.", 409, "refused")
            room["started_at"] = now()
        if not room["turns"]:
            ask_next(room, opening=True)
            # Writing the first question can take a few seconds. That isn't the candidate's time.
            room["started_at"] = now()
        room["connection"] = str(uuid4())
        return jsonify({**snapshot(room), "connection": room["connection"]})


practice_starts = {}


@app.route("/practice", methods=["POST"])
def practice():
    """A room with no employer behind it. Nothing is reported anywhere."""
    # Practice is open to anyone and uses the AI quota, so each address gets a few an hour.
    # On a host, connections come from its proxy, which names the visitor in a header.
    visitor = (os.environ.get("TRUST_PROXY_HEADERS") == "true" and request.headers.get("CF-Connecting-IP")) or request.remote_addr
    recent = [at for at in practice_starts.get(visitor, []) if at > now() - 3600]
    if len(recent) >= 6:
        return refuse("That's a lot of practice. Please try again in an hour.", 429)
    if len(practice_starts) > 5000:
        practice_starts.clear()
    practice_starts[visitor] = [*recent, now()]
    job_desc = (request.form.get("job_desc") or "").strip()[:MAX_FIELD_CHARS]
    upload = request.files.get("resume")
    resume_text = extract_pdf_text(upload) if upload and upload.filename else ""
    if len(job_desc) < 20 or not resume_text:
        return refuse("Add a text-based PDF resume and a job description.", 400)
    room = new_room("Practice interview", job_desc, resume_text,
                    clamp(request.form.get("max_questions"), 5, 1, 12), clamp(request.form.get("minutes"), 15, 5, 45))
    return jsonify({"room_id": rooms.add(room)})


def room_problem(room, connection):
    if not room:
        return refuse("This room no longer exists. Please reopen it from your interview link.", 404, "missing")
    if room["ended_at"]:
        return refuse("This interview is finished, and the room is locked.", 410, "ended")
    if not connection or connection != room["connection"]:
        return refuse("This interview is open in another window.", 409, "taken_over")
    return None


def record_answer(room_id, connection, question, text):
    """Records the answer to `question` and asks the next one. Sending the same answer twice is harmless."""
    text = (text or "").strip()[:MAX_ANSWER_CHARS]
    with rooms.edit(room_id) as room:
        problem = room_problem(room, connection)
        if problem:
            return problem
        # The browser retries when a response gets lost. That answer is already in, so just catch it up.
        if question != questions_asked(room):
            return jsonify(snapshot(room))
        if not text:
            return refuse("We didn't catch an answer. Please try again, or type it.", 400, "empty")

        if room["turns"][-1]["role"] != "candidate":
            room["turns"].append({"role": "candidate", "text": text, "at": elapsed(room)})
        if elapsed(room) >= room["limit_seconds"]:
            end_room(room, "Time ran out.")
        elif questions_asked(room) >= room["max_questions"]:
            end_room(room, "All questions answered.")
        else:
            ask_next(room)
        result = snapshot(room)
    if result["ended"]:
        threading.Thread(target=deliver, args=(room_id,), daemon=True).start()
    return jsonify(result)


@app.route("/answer", methods=["POST"])
def answer():
    body = request.get_json(silent=True) or {}
    return record_answer(str(body.get("room_id") or ""), body.get("connection"), clamp(body.get("question"), 0, 0, 100), str(body.get("text") or ""))


@app.route("/answer-audio", methods=["POST"])
def answer_audio():
    """Turns a recording into text, for browsers without speech recognition. The page then sends it as an answer."""
    room = rooms.get(request.form.get("room_id") or "")
    problem = room_problem(room, request.form.get("connection"))
    if problem:
        return problem
    audio = request.files.get("audio")
    if not audio:
        return refuse("No audio was received.", 400)
    if not FFMPEG:
        return refuse("Voice answers aren't available in this browser. Please type your answer.", 503, "no_speech")
    try:
        return jsonify({"text": transcribe(audio)})
    except sr.UnknownValueError:
        return refuse("We couldn't make out any speech. Please try again, or type your answer.", 400, "empty")
    except Exception as exc:
        logger.warning("Transcription failed: %s", type(exc).__name__)
        return refuse("We couldn't process that recording. Please try again, or type your answer.", 502)


@app.route("/events", methods=["POST"])
def events():
    """Records what the page noticed. Counting happens here, so reloading doesn't reset it."""
    body = request.get_json(silent=True) or {}
    room_id, kind = str(body.get("room_id") or ""), str(body.get("kind") or "")
    if kind not in STRIKE_EVENTS | NOTED_EVENTS:
        return refuse("Unknown event.", 400)
    with rooms.edit(room_id) as room:
        problem = room_problem(room, body.get("connection"))
        if problem:
            return problem
        if len(room["events"]) < MAX_EVENTS:
            room["events"].append({"kind": kind, "at_seconds": elapsed(room)})
        if kind in STRIKE_EVENTS:
            room["strikes"] += 1
            if room["strikes"] >= MAX_STRIKES and room["interview_id"]:
                end_room(room, "Ended after the candidate left the interview screen three times.")
        result = snapshot(room)
    if result["ended"]:
        threading.Thread(target=deliver, args=(room_id,), daemon=True).start()
    return jsonify(result)


@app.route("/finish", methods=["POST"])
def finish():
    """The candidate ends early, or the page's clock runs out."""
    body = request.get_json(silent=True) or {}
    room_id = str(body.get("room_id") or "")
    with rooms.edit(room_id) as room:
        problem = room_problem(room, body.get("connection"))
        if problem:
            return problem
        out_of_time = elapsed(room) >= room["limit_seconds"] - 2
        end_room(room, "Time ran out." if out_of_time else "The candidate ended the interview.")
        result = snapshot(room)
    # The answers are saved, so the candidate can leave now even if the main app is briefly down.
    threading.Thread(target=deliver, args=(room_id,), daemon=True).start()
    return jsonify(result)


@app.route("/speech/<room_id>/<int:question>")
def speech(room_id, question):
    """The question read aloud. If it can't be made, the page uses the browser's own voice."""
    room = rooms.get(room_id)
    if not room or request.args.get("connection") != room["connection"]:
        return refuse("Not found", 404)
    asked = [turn["text"] for turn in room["turns"] if turn["role"] == "interviewer"]
    if not 1 <= question <= len(asked):
        return refuse("Not found", 404)
    path = os.path.join(AUDIO_DIR, f"{room['id']}-{question}.mp3")
    if not os.path.exists(path):
        partial = f"{path}.{uuid4().hex}"
        try:
            gTTS(text=asked[question - 1].replace("*", "").strip(), lang="en", timeout=6).save(partial)
            os.replace(partial, path)
        except Exception as exc:
            logger.warning("Text-to-speech failed: %s", type(exc).__name__)
            if os.path.exists(partial):
                os.remove(partial)
            return refuse("Speech isn't available.", 503)
    return send_file(path, mimetype="audio/mpeg")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5001))
    if not SERVICE_SECRET:
        logger.warning("INTERVIEW_SERVICE_SECRET is not set: interviews from the main app will be refused.")
    if not engine.ai_enabled:
        logger.warning("GEMINI_API_KEY is not set: using template questions.")
    threading.Thread(target=housekeeping_loop, daemon=True).start()
    logger.info("Keeping interviews in %s", rooms.kind)
    try:
        from waitress import serve

        logger.info("Interview service listening on port %s", port)
        serve(app, host=os.environ.get("HOST", "127.0.0.1"), port=port, threads=16)
    except ImportError:
        app.run(debug=False, host="127.0.0.1", port=port, threaded=True)
