"""Service tests for the interview room. AI and speech are disabled, so these run offline."""
import importlib
import os
import sys
import tempfile
import threading
from types import SimpleNamespace
from unittest.mock import patch

import pytest
import requests

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# These tests clear the store, so they never use the real DATABASE_URL. TEST_DATABASE_URL runs them on a spare Postgres.
os.environ.update(DATABASE_URL=os.environ.get("TEST_DATABASE_URL", ""), INTERVIEW_SERVICE_SECRET="test-secret", GEMINI_API_KEY="", GOOGLE_API_KEY="", INTERVIEW_DATA_DIR=tempfile.mkdtemp())

service = importlib.import_module("app")
from question_engine import QuestionEngine, extract_priority_topics, normalize_question  # noqa: E402
from store import RoomStore  # noqa: E402

HEADERS = {"X-Elevatr-Service-Secret": "test-secret"}
HANDOFF = {
    "interview_id": "abc",
    "job_title": "Data Engineer",
    "job_desc": "We need Python, SQL and machine learning experience for data pipelines.",
    "resume_text": "SECRET-RESUME built Python pipelines and SQL warehouses at Acme.",
    "topics": ["Python", "SQL"],
    "max_questions": 2,
    "time_limit_minutes": 20,
    "callback_url": "http://app.test/api/interviews/abc",
    "callback_token": "SECRET-TOKEN",
}


class Reply:
    def __init__(self, status=200, body=None):
        self.status_code, self.ok, self._body = status, status < 400, body or {}
        self.headers = {"content-type": "application/json"}

    def json(self):
        return self._body


class MainApp:
    """Stands in for the Next.js app, and records what it is sent."""

    def __init__(self):
        self.calls, self.replies = [], {}

    def __call__(self, url, json, headers, timeout):
        path = url.rsplit("/", 1)[1]
        self.calls.append((path, json, headers))
        reply = self.replies.get(path, Reply())
        if isinstance(reply, Exception):
            raise reply
        return reply

    def sent(self, path):
        return [body for name, body, _ in self.calls if name == path]


@pytest.fixture
def main_app():
    app = MainApp()

    class Inline:
        """Runs background work immediately, so tests don't race it."""

        def __init__(self, target, args=(), daemon=None):
            self.run = lambda: target(*args)

        def start(self):
            self.run()

    service.rooms.clear()
    service.practice_starts.clear()
    service.engine = QuestionEngine(api_key="")
    with patch.object(service.requests, "post", app), patch.object(service, "threading", SimpleNamespace(Thread=Inline)):
        yield app


@pytest.fixture
def client(main_app):
    return service.app.test_client()


def handoff(client, **changes):
    response = client.post("/handoff-context", json={**HANDOFF, **changes}, headers=HEADERS)
    assert response.status_code == 200
    return response.get_json()["context_id"]


def join(client, room_id):
    response = client.post("/join", json={"room_id": room_id})
    assert response.status_code == 200, response.get_json()
    return response.get_json()


def answer(client, room_id, connection, question, text="I built pipelines."):
    return client.post("/answer", json={"room_id": room_id, "connection": connection, "question": question, "text": text})


def age(room_id, seconds):
    with service.rooms.edit(room_id) as room:
        room["started_at"] -= seconds


def test_handoff_requires_secret(client):
    assert client.post("/handoff-context", json=HANDOFF).status_code == 401
    assert client.post("/handoff-context", json=HANDOFF, headers={"X-Elevatr-Service-Secret": "wrong"}).status_code == 401


def test_nothing_private_reaches_the_browser(client):
    room_id = handoff(client)
    seen = client.get(f"/?context_id={room_id}").get_data(as_text=True) + str(join(client, room_id))
    assert "Data Engineer" in seen
    for secret in ("SECRET-TOKEN", "SECRET-RESUME", "app.test"):
        assert secret not in seen


def test_interview_runs_to_the_last_question_and_reports_what_it_recorded(client, main_app):
    room_id = handoff(client)
    joined = join(client, room_id)
    assert (joined["question"], joined["max_questions"]) == (1, 2)
    assert answer(client, room_id, joined["connection"], 1).get_json()["question"] == 2
    assert answer(client, room_id, joined["connection"], 2, "I tuned the warehouse.").get_json()["ended"] is True

    [result] = main_app.sent("result")
    assert [turn["role"] for turn in result["turns"]] == ["interviewer", "candidate"] * 2
    assert result["turns"][3]["text"] == "I tuned the warehouse."
    assert (result["callback_token"], result["questions_answered"]) == ("SECRET-TOKEN", 2)
    assert all(headers["X-Elevatr-Service-Secret"] == "test-secret" for _, _, headers in main_app.calls)
    assert [name for name, _, _ in main_app.calls] == ["start", "result", "evaluate"]


def test_a_finished_room_is_locked_for_good(client, main_app):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    client.post("/finish", json={"room_id": room_id, "connection": connection})

    assert client.post("/join", json={"room_id": room_id}).status_code == 410
    assert answer(client, room_id, connection, 1).status_code == 410
    assert 'data-view="ended"' in client.get(f"/?context_id={room_id}").get_data(as_text=True)
    # Relaunching from the main app leads to the same locked room, not a new one.
    assert handoff(client) == room_id
    assert client.post("/join", json={"room_id": room_id}).status_code == 410
    assert len(main_app.sent("result")) == 1


def test_relaunching_or_reloading_resumes_instead_of_restarting(client, main_app):
    room_id = handoff(client)
    first = join(client, room_id)
    answer(client, room_id, first["connection"], 1)
    assert handoff(client, job_title="Changed", max_questions=30) == room_id
    again = join(client, room_id)
    assert again["question"] == 2
    assert again["max_questions"] == 2
    assert again["turns"][0] == first["turns"][0]
    assert len(main_app.sent("start")) == 1


def test_details_can_change_until_the_interview_starts(client):
    room_id = handoff(client)
    assert handoff(client, max_questions=5) == room_id
    assert join(client, room_id)["max_questions"] == 5


def test_the_newest_window_takes_over(client):
    room_id = handoff(client)
    old = join(client, room_id)["connection"]
    new = join(client, room_id)["connection"]
    refused = answer(client, room_id, old, 1)
    assert (refused.status_code, refused.get_json()["code"]) == (409, "taken_over")
    assert answer(client, room_id, new, 1).status_code == 200


def test_the_main_app_decides_whether_the_room_is_open(client, main_app):
    room_id = handoff(client)
    main_app.replies["start"] = Reply(403, {"message": "The room isn't open yet."})
    refused = client.post("/join", json={"room_id": room_id})
    assert (refused.status_code, refused.get_json()["error"]) == (409, "The room isn't open yet.")
    main_app.replies["start"] = requests.ConnectionError()
    assert client.post("/join", json={"room_id": room_id}).status_code == 503
    del main_app.replies["start"]
    assert join(client, room_id)["question"] == 1


def test_a_repeated_answer_is_recorded_once(client):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    first = answer(client, room_id, connection, 1).get_json()
    repeat = answer(client, room_id, connection, 1).get_json()
    assert repeat["turns"] == first["turns"]


def test_an_abandoned_interview_is_submitted_when_time_runs_out(client, main_app):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    answer(client, room_id, connection, 1)
    service.housekeeping()
    assert not main_app.sent("result")
    age(room_id, 20 * 60 + service.OVERTIME_SECONDS + 1)
    service.housekeeping()
    [result] = main_app.sent("result")
    assert result["questions_answered"] == 1
    assert result["completion_reason"] == "The candidate left before finishing."
    assert client.post("/join", json={"room_id": room_id}).status_code == 410


def test_a_last_answer_after_time_is_kept_and_ends_the_interview(client, main_app):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    age(room_id, 20 * 60 + 5)
    done = answer(client, room_id, connection, 1, "Just in time.").get_json()
    assert done["ended"] and done["end_reason"] == "Time ran out."
    assert main_app.sent("result")[0]["turns"][-1]["text"] == "Just in time."


def test_failed_delivery_is_retried_until_it_gets_through(client, main_app):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    main_app.replies["result"] = requests.ConnectionError()
    # The candidate isn't held up by an outage that isn't theirs.
    assert client.post("/finish", json={"room_id": room_id, "connection": connection}).status_code == 200
    service.housekeeping()
    assert len(main_app.sent("result")) == 1  # waiting before the next attempt

    main_app.replies["result"] = Reply(200)
    with service.rooms.edit(room_id) as room:
        room["next_delivery_at"] = 0
    service.housekeeping()
    service.housekeeping()
    assert len(main_app.sent("result")) == 2
    assert len(main_app.sent("evaluate")) == 1


def test_personal_data_is_removed_once_delivered(client):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    client.post("/finish", json={"room_id": room_id, "connection": connection})
    room = service.rooms.get(room_id)
    assert room["delivered"] and not room["resume_text"] and not room["turns"] and not room["callback_token"]


def test_leaving_three_times_ends_the_interview_but_camera_notes_never_do(client, main_app):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    event = lambda kind: client.post("/events", json={"room_id": room_id, "connection": connection, "kind": kind}).get_json()
    for _ in range(10):
        assert event("no_face")["ended"] is False
    assert event("left_screen")["strikes"] == 1
    # Reloading doesn't wipe the count.
    connection = join(client, room_id)["connection"]
    assert event("left_screen")["strikes"] == 2
    assert event("left_screen")["ended"] is True
    [result] = main_app.sent("result")
    assert result["proctor_violations"] == 3
    assert len(result["proctor_events"]) == 13


def test_interviews_survive_a_restart(client):
    room_id = handoff(client)
    answer(client, room_id, join(client, room_id)["connection"], 1, "Saved to disk.")
    reopened = RoomStore(os.environ["DATABASE_URL"] or os.path.join(service.DATA_DIR, "rooms.db"))
    assert reopened.get(room_id)["turns"][1]["text"] == "Saved to disk."


def test_concurrent_answers_stay_with_their_candidate(client):
    joined = {}
    for index in range(8):
        room_id = handoff(client, interview_id=f"id-{index}")
        joined[room_id] = join(client, room_id)["connection"]
    workers = [threading.Thread(target=lambda r=room_id, c=connection: answer(service.app.test_client(), r, c, 1, f"answer-{r}")) for room_id, connection in joined.items()]
    [worker.start() for worker in workers]
    [worker.join() for worker in workers]
    for room_id in joined:
        assert [turn["text"] for turn in service.rooms.get(room_id)["turns"] if turn["role"] == "candidate"] == [f"answer-{room_id}"]


def test_old_rooms_are_deleted_but_never_undelivered_ones(client, main_app):
    delivered, stuck = handoff(client, interview_id="one"), handoff(client, interview_id="two")
    for room_id in (delivered, stuck):
        if room_id == stuck:
            main_app.replies["result"] = Reply(500)
        connection = join(client, room_id)["connection"]
        client.post("/finish", json={"room_id": room_id, "connection": connection})
        with service.rooms.edit(room_id) as room:
            room["created_at"] -= service.ROOM_TTL_SECONDS + 1
    service.housekeeping()
    assert service.rooms.get(delivered) is None
    assert service.rooms.get(stuck) is not None


def test_empty_and_unknown_requests_are_refused(client):
    room_id = handoff(client)
    connection = join(client, room_id)["connection"]
    assert answer(client, room_id, connection, 1, "   ").status_code == 400
    assert answer(client, "nope", connection, 1).status_code == 404
    assert answer(client, room_id, "nope", 1).status_code == 409
    assert client.get(f"/speech/{room_id}/1").status_code == 404
    assert client.get(f"/speech/{room_id}/9?connection={connection}").status_code == 404


def test_template_questions_do_not_repeat():
    engine = QuestionEngine(api_key="")
    room = service.new_room("Data Engineer", HANDOFF["job_desc"], HANDOFF["resume_text"], 8, 20)
    seen = set()
    for _ in range(8):
        question, source = engine.next_question(room)
        assert source == "template"
        assert normalize_question(question) not in seen
        seen.add(normalize_question(question))
        room["turns"].append({"role": "interviewer", "text": question})


def test_topic_matching_uses_whole_terms():
    assert "aws" not in extract_priority_topics("Experience with labor laws and draws")
    assert "aws" in extract_priority_topics("Deployed on AWS")
