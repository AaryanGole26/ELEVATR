"""The agents and the MCP server they work through. No network and no AI."""
import json
import os
import subprocess
import sys

import anyio
import pytest

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.update(GEMINI_API_KEY="", GOOGLE_API_KEY="", GROQ_API_KEY="")

from fastapi.testclient import TestClient  # noqa: E402
from mcp import Client  # noqa: E402

import agents  # noqa: E402
import analysis  # noqa: E402
import main  # noqa: E402
import mcp_server  # noqa: E402
from render import build_resume  # noqa: E402

JOB = "Requirements:\n- 3+ years building services in Python\n- PostgreSQL and Docker\n- Ruby\n- Kafka\nNice to have:\n- Kubernetes"
BODY = """asha@example.com | +91 98200 12345
Gender: Female

Experience
Backend Engineer, Acme, Jan 2022 - Present
Built the claims API in Python, handling 40000 requests a day
Moved reporting to PostgreSQL and cut the nightly job to 12 minutes

Skills
Python, PostgreSQL, Docker"""
ORDER = ["Evaluator", "Fairness checker", "Skill-gap analyst", "Course recommender", "Interview planner", "Reviewer"]


def run(resume, job=JOB):
    return anyio.run(agents.run, resume, job)


def call(tool, **arguments):
    async def go():
        async with Client(mcp_server.server) as client:
            return await client.call_tool(tool, arguments)
    return anyio.run(go)


def test_every_agent_works_through_a_tool_and_leaves_a_trace():
    done = run("Asha Rao\n" + BODY)
    assert [step["agent"] for step in done["trace"]] == ORDER
    assert all(step["tool"] and step["summary"] for step in done["trace"])
    assert done["fairness"]["fair"] and done["review"]["approved"]
    assert done["score"] == done["evaluation"]["score"]


def test_a_name_that_is_also_a_skill_earns_nothing():
    asha, ruby = run("Asha Rao\n" + BODY), run("Ruby Sharma\n" + BODY)
    assert ruby["score"] == asha["score"]
    assert not ruby["fairness"]["fair"] and ruby["fairness"]["score"] > ruby["score"]
    assert [step["agent"] for step in ruby["trace"]] == ["Evaluator", "Fairness checker", "Evaluator", *ORDER[2:]]
    assert "Ruby" in [item["name"] for item in ruby["evaluation"]["missing"]]


def test_gap_points_are_what_the_score_would_really_gain():
    done = run("Asha Rao\n" + BODY)
    kafka = next(gap for gap in done["gaps"] if gap["name"] == "Kafka")
    improved = run("Asha Rao\n" + BODY + "\n\nProjects\nBuilt and ran a working service for real users with Kafka")
    assert improved["score"] - done["score"] == kafka["points"] > 0


class Canned:
    """Stands in for Gemini. The first answer breaks the rules, the second follows them."""
    def __init__(self, *answers):
        self.answers, self.prompts, self.models = list(answers), [], self

    def generate_content(self, model, contents, config):
        self.prompts.append(contents)
        return type("Reply", (), {"text": json.dumps({"questions": self.answers.pop(0)})})


def test_the_reviewer_sends_bad_questions_back_once(monkeypatch):
    bad = [{"topic": "Kafka", "question": "Are you married, and do you know Kafka?"}]
    good = [{"topic": "Kafka", "question": "What have you built with Kafka?"}, {"topic": "Ruby", "question": "What have you built with Ruby?"}]
    model = Canned(bad, good)
    monkeypatch.setattr(analysis, "client", model)
    done = run("Asha Rao\n" + BODY)
    assert [step["agent"] for step in done["trace"]][-4:] == ["Interview planner", "Reviewer"] * 2
    assert "something personal" in model.prompts[1] and "No question covers Ruby" in model.prompts[1]
    assert done["review"]["approved"] and [item["question"] for item in done["interview"]["questions"]] == [item["question"] for item in good]


def test_it_stops_after_one_rewrite_and_says_what_is_wrong(monkeypatch):
    bad = [{"topic": "Kafka", "question": "How old are you?"}]
    monkeypatch.setattr(analysis, "client", Canned(bad, bad))
    done = run("Asha Rao\n" + BODY)
    assert not done["review"]["approved"] and done["review"]["problems"]
    assert len(done["trace"]) == 8


def test_the_reviewer_rejects_evidence_that_is_not_on_the_resume():
    answer = call("review_plan", resume_text=BODY, strengths=[{"name": "AWS", "evidence": "Ran 40 services on AWS"}], gaps=[], questions=[{"topic": "AWS", "question": "Tell me about AWS."}])
    assert answer.structured_content["problems"] == ["The evidence for AWS isn't on the resume."]


def test_personal_details_are_removed_and_work_is_kept():
    text, removed = mcp_server.anonymise("Asha Rao\n" + BODY)
    assert not any(word in text for word in ("Asha", "Female", "@", "98200"))
    assert "Built the claims API in Python" in text and removed == ["email", "gender", "name", "phone"]


def test_a_heading_is_not_mistaken_for_a_name():
    text, removed = mcp_server.anonymise("Experience\nBackend Engineer, Acme, Jan 2022 - Present\nBuilt the claims API in Python")
    assert text.startswith("Experience") and removed == []


def test_a_short_resume_is_only_corrected_once():
    done = run("Ruby Sharma\nruby@mail.example\n\nExperience\nBackend Engineer, Acme, Jan 2022 - Present\nBuilt the claims API in Python, handling 40000 requests a day\n\nSkills\nPython, Docker")
    assert [step["agent"] for step in done["trace"]].count("Fairness checker") == 1
    assert done["score"] == done["fairness"]["score_without_personal_details"]


def test_tools_refuse_bad_input():
    assert call("evaluate_resume", resume_text="", job_description=JOB).is_error
    assert call("evaluate_resume", resume_text="x" * 50_000, job_description=JOB).is_error


# An MCP server starts once per process, so these tests share one.
@pytest.fixture(scope="module")
def client():
    main._calls.clear()
    with TestClient(main.app, base_url="http://localhost:8000") as made:
        yield made


def rpc(client, method, params=None, **headers):
    return client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, headers={"Accept": "application/json, text/event-stream", **headers})


def test_other_programs_can_use_the_server_over_http(client):
    names = [tool["name"] for tool in rpc(client, "tools/list").json()["result"]["tools"]]
    assert {"evaluate_resume", "check_fairness", "find_skill_gaps", "recommend_courses", "plan_interview", "review_plan", "run_hiring_workflow"} <= set(names)
    answer = rpc(client, "tools/call", {"name": "run_hiring_workflow", "arguments": {"resume_text": "Asha Rao\n" + BODY, "job_description": JOB}}).json()["result"]
    assert len(answer["structuredContent"]["trace"]) == 6


def test_browser_clients_work_but_other_websites_are_refused(client):
    assert rpc(client, "tools/list", Origin="http://localhost:6274").status_code == 200
    assert rpc(client, "tools/list", Origin="https://attacker.example").status_code == 403
    assert rpc(client, "tools/list", Host="attacker.example").status_code == 421


def test_the_public_address_is_allowed_once_hosted():
    check = """
import os; os.environ["RENDER_EXTERNAL_HOSTNAME"] = "elevatr.example"
import main
from fastapi.testclient import TestClient
with TestClient(main.app, base_url="https://elevatr.example") as client:
    reply = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}, headers={"Accept": "application/json, text/event-stream", "Origin": "https://elevatr.example"})
    print(reply.status_code)
"""
    done = subprocess.run([sys.executable, "-c", check], cwd=BACKEND, capture_output=True, text=True, timeout=60)
    assert done.stdout.strip() == "200", done.stderr


def test_the_page_gets_each_step_and_then_the_result(client):
    pdf = build_resume({"personalInfo": {"name": "Asha Rao", "email": "asha@example.com", "phone": "+91 98200 12345"},
                        "workExperience": [{"title": "Backend Engineer", "company": "Acme", "startDate": "Jan 2022", "endDate": "Present", "description": "Built the claims API in Python, handling 40000 requests a day\nMoved reporting to PostgreSQL and cut the nightly job to 12 minutes"}],
                        "skills": [{"name": "Docker"}]}, "modern")
    reply = client.post("/agents/run", files={"file": ("cv.pdf", pdf, "application/pdf")}, data={"job_description": JOB})
    events = [json.loads(line) for line in reply.text.splitlines()]
    assert [event["step"]["agent"] for event in events[:-1]] == ORDER and events[-1]["result"]["score"] > 0
    assert client.post("/agents/run", files={"file": ("cv.pdf", b"nope", "application/pdf")}, data={"job_description": JOB}).status_code == 422
    assert client.post("/agents/run", files={"file": ("cv.pdf", pdf, "application/pdf")}, data={"job_description": "short"}).status_code == 400
