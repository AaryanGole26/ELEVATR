"""Tests for the resume tools. No network and no AI: suggestions are checked with canned model output."""
import json
import os
import sys
from datetime import date

import fitz
import pytest

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
os.environ.update(GEMINI_API_KEY="", GOOGLE_API_KEY="", GROQ_API_KEY="")

from fastapi.testclient import TestClient  # noqa: E402

import analysis  # noqa: E402
import job_link  # noqa: E402
import main  # noqa: E402
from parser import parse_resume  # noqa: E402
from render import build_resume  # noqa: E402
from screening import screen  # noqa: E402

FIXTURES = os.path.join(BACKEND, "..", "..", "tests", "fixtures", "screening.json")
JD = "Requirements:\nPython, PostgreSQL and Docker\n2+ years of experience\nNice to have:\nKafka"
RESUME = {
    "personalInfo": {"name": "Asha Rao", "email": "asha@example.com", "phone": "+91 98765 43210", "location": "Pune, India", "linkedin": "linkedin.com/in/asharao", "github": "github.com/asharao", "website": ""},
    "summary": "Backend engineer who likes boring, reliable systems.",
    "workExperience": [
        {"title": "Backend Engineer", "company": "Acme Insurance", "location": "Pune", "startDate": "Jan 2023", "endDate": "", "current": True,
         "description": "Built the claims API in Python, handling 40000 requests a day\nMoved reporting to PostgreSQL and cut the nightly job to 12 minutes\nResponsible for on-call rota and incident reviews across the team"},
        {"title": "Intern", "company": "Globex", "location": "", "startDate": "Jun 2022", "endDate": "Dec 2022", "description": "Wrote integration tests for the billing service used by 3 teams"},
    ],
    "projects": [{"name": "Rasoi", "technologies": "React, FastAPI", "url": "https://github.com/asharao/rasoi", "description": "Recipe planner that suggests meals from what is in the fridge"}],
    "education": [{"degree": "B.E. Computer Engineering", "institution": "VCET Mumbai", "startDate": "2018", "endDate": "2022", "gpa": "8.4/10"}],
    "skills": [{"name": "Python"}, {"name": "PostgreSQL"}, {"name": "Docker"}],
    "certifications": [{"name": "Cloud Digital Leader", "issuer": "Google Cloud", "issueDate": "Mar 2024"}],
}


@pytest.fixture
def client():
    main._calls.clear()
    return TestClient(main.app)


def pdf_text(content):
    with fitz.open(stream=content, filetype="pdf") as doc:
        return "\n".join(page.get_text() for page in doc)


def upload(client, content, name="resume.pdf", path="/analyze-resume", **form):
    return client.post(path, files={"file": (name, content, "application/pdf")}, data=form)


@pytest.mark.parametrize("case", json.load(open(FIXTURES, encoding="utf-8")), ids=lambda case: case["name"])
def test_scores_match_the_recruiter_side(case):
    result = screen(case["resume"], case["jd"], date(2026, 12, 31))
    assert result["score"] == case["score"]
    assert [item["name"] for item in result["matched"]] == case["matched"]
    assert [item["name"] for item in result["missing"]] == case["missing"]
    if "years" in case:
        assert result["years"]["found"] == case["years"]


def test_skills_copy_is_current():
    shared = open(os.path.join(BACKEND, "..", "..", "shared", "skills.json"), encoding="utf-8").read()
    assert open(os.path.join(BACKEND, "skills.json"), encoding="utf-8").read() == shared, "Run: npm run sync:shared"


@pytest.mark.parametrize("template", ["classic", "modern", "compact"])
def test_a_built_resume_can_be_read_back(template):
    parsed = parse_resume(build_resume(RESUME, template), "resume.pdf")
    info = parsed["personalInfo"]
    assert (info["name"], info["email"]) == ("Asha Rao", "asha@example.com")
    assert "linkedin.com/in/asharao" in info["linkedin"] and "github.com/asharao" in info["github"]
    jobs = parsed["workExperience"]
    assert [(job["title"], job["company"], job["endDate"]) for job in jobs] == [("Backend Engineer", "Acme Insurance", "Present"), ("Intern", "Globex", "Dec 2022")]
    assert len(jobs[0]["description"].split("\n")) == 3
    assert parsed["projects"][0]["name"] == "Rasoi"
    assert parsed["education"][0]["institution"] == "VCET Mumbai"
    assert {"Python", "PostgreSQL", "Docker"} <= {skill["name"] for skill in parsed["skills"]}
    assert parsed["certifications"][0]["name"] == "Cloud Digital Leader"


def test_nothing_is_invented_for_empty_fields():
    text = pdf_text(build_resume({"personalInfo": {"name": "Sam"}, "skills": []}, "modern"))
    assert text.split() == ["Sam"]
    with pytest.raises(ValueError):
        build_resume({"personalInfo": {}}, "modern")


def test_markup_and_unsafe_links_are_printed_as_text(client):
    data = {"personalInfo": {"name": "<b>Eve</b> & Co", "website": "javascript:alert(1)"}, "summary": "\\input{/etc/passwd} <img src='file:///etc/passwd'/>"}
    for template in ("classic", "../../../secret.tex"):
        response = client.post("/generate_resume", json={"template": template, "data": data})
        assert response.status_code == 200
        assert "<b>Eve</b> & Co" in pdf_text(response.content)
        with fitz.open(stream=response.content, filetype="pdf") as doc:
            assert not [link for page in doc for link in page.get_links() if "javascript" in str(link)]


def test_names_beyond_western_europe_survive():
    assert "Łukasz Żółć" in pdf_text(build_resume({"personalInfo": {"name": "Łukasz Żółć"}}, "classic"))


def test_analysis_reports_only_what_it_found(client):
    response = upload(client, build_resume(RESUME, "modern"), job_description=JD)
    assert response.status_code == 200
    result = response.json()
    match = result["match"]
    assert {item["name"]: item["strength"] for item in match["matched"]} == {"Python": "shown", "PostgreSQL": "shown", "Docker": "listed"}
    assert "claims API in Python" in match["matched"][0]["evidence"]
    assert match["missing"] == [{"name": "Kafka", "required": False}]
    assert match["years"]["required"] == 2 and match["years"]["found"] >= 3
    checks = {check["id"]: check for check in result["readability"]["checks"]}
    assert checks["contact"]["status"] == checks["layout"]["status"] == checks["numbers"]["status"] == "pass"
    assert checks["openings"]["status"] == "warn" and "Responsible for" in checks["openings"]["detail"]
    assert result["suggestions"] is None  # no AI key, so it says so instead of making some up

    report = client.post("/export-pdf", json={"result": result, "title": "Backend engineer"})
    assert "claims API in Python" in pdf_text(report.content)


def test_bad_files_get_a_useful_answer(client):
    assert upload(client, b"not a pdf", job_description=JD).status_code == 422
    blank = fitz.open()
    blank.new_page()
    scan = upload(client, blank.tobytes(), job_description=JD)
    assert scan.status_code == 422 and "scan" in scan.json()["error"]
    assert upload(client, build_resume(RESUME), job_description="dev").status_code == 400
    assert client.post("/export-pdf", json={"result": {}}).status_code == 400
    assert upload(client, b"x", name="resume.exe", path="/upload_resume").status_code == 422


def test_two_column_layouts_are_noticed():
    doc = fitz.open()
    page = doc.new_page()
    filler = "This column has several lines of text that run down the page beside the other one. " * 4
    page.insert_textbox(fitz.Rect(40, 60, 280, 500), filler)
    page.insert_textbox(fitz.Rect(310, 60, 550, 500), filler)
    assert analysis.read_pdf(doc.tobytes())[1]["columns"] is True
    assert analysis.read_pdf(build_resume(RESUME, "modern"))[1]["columns"] is False


def test_ai_suggestions_that_invent_facts_are_dropped():
    line = "Built the claims API in Python"
    raw = {
        "rewrites": [
            {"original": line, "suggestion": "Built the claims API in Python, serving [how many] requests a day", "why": "Shows scale"},
            {"original": line, "suggestion": "Built the claims API in Python, cutting costs 45%", "why": "Invented number"},
            {"original": "Led a team of ten", "suggestion": "Led ten engineers", "why": "Not on the resume"},
        ],
        "gaps": [{"skill": "Kafka", "step": "Add a queue to the claims project"}, {"skill": "COBOL", "step": "Learn it"}],
    }
    cleaned = analysis.clean_suggestions(raw, [line], ["Kafka"])
    assert [item["why"] for item in cleaned["rewrites"]] == ["Shows scale"]
    assert [item["skill"] for item in cleaned["gaps"]] == ["Kafka"]
    assert analysis.clean_suggestions("nonsense", [line], []) == {"rewrites": [], "gaps": []}


@pytest.mark.parametrize("url", ["http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://localhost:8000/", "file:///etc/passwd", "http://[::1]/", "http://10.0.0.8/", "ftp://example.com/"])
def test_links_cannot_reach_private_addresses(client, url):
    assert not job_link.is_public_http_url(url)
    assert client.post("/extract-job", json={"url": url}).status_code == 422


def test_job_pages_are_read_from_structured_data():
    posting = {"@graph": [{"@type": "JobPosting", "title": "Data Engineer", "description": "<p>We need:</p><ul><li>Python</li><li>SQL</li></ul>"}]}
    page = f'<html><body><nav>Menu</nav><script type="application/ld+json">{json.dumps(posting)}</script></body></html>'
    assert job_link.parse_job_page(page) == {"title": "Data Engineer", "description": "We need:\n- Python\n- SQL"}
    plain = job_link.parse_job_page("<body><nav>Menu</nav><main><h1>Chef</h1><p>Cook well.</p></main></body>")
    assert plain["title"] == "Chef" and "Menu" not in plain["description"] and "Cook well." in plain["description"]


def test_closed_sites_are_left_alone(client):
    response = client.post("/extract-job", json={"url": "https://www.linkedin.com/jobs/view/1"})
    assert response.status_code == 422 and "LinkedIn" in response.json()["error"]


def test_limits_and_origins(client):
    assert [client.post("/extract-job", json={"url": "file:///x"}).status_code for _ in range(11)][-1] == 429
    assert "access-control-allow-origin" not in client.get("/templates", headers={"Origin": "http://evil.example"}).headers
