"""Reads an existing resume into the builder's fields. Best effort: the person checks it before using it."""
import io
import re

import fitz
from docx import Document

from screening import SKILLS, clean_lines, find_skills, read_sections

EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE = re.compile(r"(?<!\d)(?:\+?\d[\s().-]?){9,14}\d(?!\d)")
URL = re.compile(r"(?:https?://|www\.)[^\s|,;<>()]+|\b[a-z0-9-]+\.(?:com|io|dev|app|me|net|org|in|tech|ai)(?:/[^\s|,;<>()]*)?", re.I)
BULLET = re.compile(r"^[•●▪◦‣∙·*\-–—➢➤]\s*")
MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
POINT = rf"(?:{MONTH}\s+|\d{{1,2}}[/.])?(?:19|20)\d{{2}}"
DATES = re.compile(rf"\(?({POINT})\s*(?:-|–|—|to)\s*({POINT}|present|current|now|ongoing)\)?", re.I)
ONE_DATE = re.compile(rf"\(?({MONTH}\s+(?:19|20)\d{{2}}|(?:19|20)\d{{2}})\)?", re.I)
DEGREE = re.compile(r"\b(b\.?\s?e|b\.?\s?tech|m\.?\s?tech|b\.?\s?sc|m\.?\s?sc|b\.?\s?com|m\.?\s?com|bca|mca|bba|mba|b\.?\s?a|m\.?\s?a|ph\.?\s?d|bachelor|master|diploma|hsc|ssc|higher secondary|associate)\b", re.I)
SCHOOL = re.compile(r"\b(university|college|institute|school|academy|polytechnic|iit|nit|vcet)\b", re.I)
GRADE = re.compile(r"\b(?:c?gpa|percentage|score)\b\s*[:\-]?\s*([\d.]+\s*(?:/\s*\d+(?:\.\d+)?|%)?)", re.I)
SEPARATOR = re.compile(r"\s+(?:\||–|—|-|@|at)\s+|\s*,\s+|\s*\|\s*")


class UnreadableFile(ValueError):
    pass


def extract_text(content, filename):
    name = filename.lower()
    try:
        if name.endswith(".pdf"):
            with fitz.open(stream=content, filetype="pdf") as doc:
                text = "\n".join(page.get_text("text", sort=True) for page in doc)
        elif name.endswith(".docx"):
            doc = Document(io.BytesIO(content))
            rows = [" | ".join(dict.fromkeys(cell.text.strip() for cell in row.cells if cell.text.strip())) for table in doc.tables for row in table.rows]
            text = "\n".join([paragraph.text for paragraph in doc.paragraphs] + rows)
        else:
            raise UnreadableFile("Please upload a PDF or a .docx file.")
    except UnreadableFile:
        raise
    except Exception as exc:
        raise UnreadableFile("We couldn't open that file. Please try a different one.") from exc
    if len(text.strip()) < 50:
        raise UnreadableFile("There's almost no text in that file. It may be a scan or an image.")
    return text


def _name(lines):
    """The first line near the top that reads like a person's name."""
    for line in lines[:8]:
        words = re.sub(r"[^\w\s.'-]", " ", line).split()
        if 2 <= len(words) <= 4 and all(re.fullmatch(r"[^\W\d_][\w.'-]*", word) and word[0].isupper() for word in words) and not find_skills(line):
            return " ".join(word.capitalize() if word.isupper() and len(word) > 2 else word for word in words)
    return ""


def _links(text):
    links = {"linkedin": "", "github": "", "website": ""}
    for match in URL.finditer(EMAIL.sub(" ", text)):
        url = match.group(0).rstrip("./")
        url = url if re.match(r"https?://", url, re.I) else f"https://{url}"
        lowered = url.lower()
        key = "linkedin" if "linkedin.com/" in lowered else "github" if "github.com/" in lowered else "website"
        # A bare "Node.js" or "Next.io" style token isn't a personal site.
        if key == "website" and ("linkedin.com" in lowered or "github.com" in lowered or find_skills(match.group(0))):
            continue
        links[key] = links[key] or url
    return links


def _section(lines, name):
    return [text for text, section in lines if section == name]


def _take_dates(text):
    match = DATES.search(text)
    if match:
        start, end = match.group(1), match.group(2)
        return DATES.sub(" ", text), start, "Present" if re.match(r"present|current|now|ongoing", end, re.I) else end
    match = ONE_DATE.search(text)
    if match and len(text) - len(match.group(0)) < 80:
        return ONE_DATE.sub(" ", text), "", match.group(1)
    return text, "", ""


def _tidy(text):
    return re.sub(r"\s+", " ", text).strip(" |,–—-•·")


def _entries(lines):
    """Groups lines into entries. Headings are the lines before the bullets; a new one follows bullets or carries dates."""
    entries, current = [], None
    for line in lines:
        if BULLET.match(line):
            if current is None:
                current = {"head": [], "body": []}
                entries.append(current)
            current["body"].append(BULLET.sub("", line).strip())
            continue
        # A wrapped bullet carries on in lower case, or without the shape of a heading.
        continues = current and current["body"] and (line[0].islower() or (not DATES.search(line) and len(line) > 70))
        if continues:
            current["body"][-1] += f" {line}"
        elif current is None or current["body"] or (DATES.search(line) and any(DATES.search(head) for head in current["head"])):
            current = {"head": [line], "body": []}
            entries.append(current)
        elif len(line) > 90 or len(current["head"]) >= 3:
            current["body"].append(line)
        else:
            current["head"].append(line)
    return entries


def _heading(entry):
    text, start, end = _take_dates(" | ".join(entry["head"]))
    return [part for part in (_tidy(part) for part in SEPARATOR.split(text)) if part], start, end


def _experience(lines):
    jobs = []
    for entry in _entries(lines):
        parts, start, end = _heading(entry)
        if parts or entry["body"]:
            jobs.append({"title": parts[0] if parts else "", "company": parts[1] if len(parts) > 1 else "", "location": ", ".join(parts[2:4]),
                         "startDate": start, "endDate": end, "description": "\n".join(entry["body"])})
    return jobs


def _projects(lines):
    projects = []
    for entry in _entries(lines):
        head = " | ".join(entry["head"])
        url = next((match.group(0) for match in URL.finditer(head + " " + " ".join(entry["body"])) if "/" in match.group(0)), "")
        text, _, end = _take_dates(head.replace(url, " ") if url else head)
        parts = [part for part in (_tidy(part) for part in re.split(r"\s+[|–—-]\s+|\s*\|\s*|:\s", text)) if part]
        if parts or entry["body"]:
            projects.append({"name": parts[0] if parts else "", "technologies": ", ".join(parts[1:]), "url": url, "endDate": end, "description": "\n".join(entry["body"])})
    return projects


def _education(lines):
    schools = []
    for entry in _entries(lines):
        everything = " | ".join(entry["head"] + entry["body"])
        grade = GRADE.search(everything)
        text, start, end = _take_dates(GRADE.sub(" ", everything))
        parts = [part for part in (_tidy(part) for part in re.split(r"\s*\|\s*|\s+[–—-]\s+|,\s+", text)) if part]
        school = next((part for part in parts if SCHOOL.search(part)), "")
        degree = next((part for part in parts if DEGREE.search(part) and part != school), "") or next((part for part in parts if part != school), "")
        if school or degree:
            schools.append({"degree": degree, "institution": school, "startDate": start, "endDate": end, "gpa": grade.group(1).strip() if grade else "", "description": ""})
    return schools


def _certifications(lines):
    items = []
    for line in lines:
        text, _, issued = _take_dates(BULLET.sub("", line))
        parts = [part for part in (_tidy(part) for part in re.split(r"\s+[–—|-]\s+|\s+by\s+|,\s+", text, maxsplit=1)) if part]
        if parts:
            items.append({"name": parts[0], "issuer": parts[1] if len(parts) > 1 else "", "issueDate": issued})
    return items


def _skills(text, lines):
    names = find_skills(text)
    known = {alias.lower() for skill in SKILLS if skill["name"] in names for alias in [skill["name"], *skill.get("aliases", [])]}
    # Skills the person listed that the dictionary doesn't know are kept as they wrote them.
    for line in lines:
        listed = line.split(":", 1)[-1]
        for item in re.split(r"[,|•·;/]", listed):
            item = _tidy(item)
            if 1 < len(item) <= 30 and len(item.split()) <= 3 and item.lower() not in known:
                known.add(item.lower())
                names.append(item)
    return [{"name": name} for name in names[:40]]


def parse_resume(content, filename):
    text = extract_text(content, filename)
    lines = read_sections(text)
    top = clean_lines(text)
    email, phone = EMAIL.search(text), PHONE.search(text)
    location = re.search(r"\b([A-Z][a-z]+(?: [A-Z][a-z]+)?, (?:[A-Z][a-z]+(?: [A-Z][a-z]+)?|[A-Z]{2}))\b", "\n".join(top[:6]))
    return {
        "personalInfo": {"name": _name(top), "email": email.group(0) if email else "", "phone": phone.group(0).strip() if phone else "",
                         "location": location.group(1) if location else "", **_links(text)},
        "summary": " ".join(_section(lines, "summary"))[:800],
        "workExperience": _experience(_section(lines, "experience")),
        "education": _education(_section(lines, "education")),
        "projects": _projects(_section(lines, "projects")),
        "skills": _skills(text, _section(lines, "skills")),
        "certifications": _certifications(_section(lines, "certifications")),
    }
