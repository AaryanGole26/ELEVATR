"""Scores a resume against a job description, with the resume line behind every match.

Same algorithm as ai/screening/resumeAnalyzer.ts, which HR's screening uses, so a candidate sees
here what a recruiter will see there. tests/fixtures/screening.json is run against both.
"""
import json
import math
import os
import re
import unicodedata
from datetime import date

_HERE = os.path.dirname(os.path.abspath(__file__))
# A copy of shared/skills.json, kept in step by `npm run sync:shared`.
with open(os.path.join(_HERE, "skills.json"), encoding="utf-8") as handle:
    SKILLS = json.load(handle)

PREFERRED_WEIGHT = 0.4
LISTED_CREDIT = 0.75  # naming a skill in a list is weaker evidence than showing it in a role
YEARS_WEIGHT = 0.15
MIN_KNOWN_SKILLS = 3
MAX_KEYWORDS = 12
EVIDENCE_CHARS = 180

STOPWORDS = set((
    "a an and any are as at be been but by can could do does each etc for from good great has have help here high how if in into is it its "
    "job just like looking make many more most must need needs new nice not of on or other our out over own per plus re role seeking should skill "
    "skilled skills so some strong such team teams than that the their them then there these they this those through to up us use used using very "
    "want was we well were what when where which while who will with work working would year years you your ability able across applicant apply "
    "candidate candidates company description desired environment excellent experience experienced experiences hire hiring ideal include includes "
    "including join knowledge minimum opportunity preferred proven qualification qualifications required requirement requirements responsibilities "
    "responsibility responsible successful understanding vacancy build building also every day time full part"
).split())

PREFERRED_HEADING = re.compile(r"^(nice to have|good to have|preferred|bonus|desirable|desired|plus points|brownie points|extra credit)")
REQUIRED_HEADING = re.compile(r"^(required|requirements?|must have|must-have|qualifications?|minimum|what (you|we)|who you|skills|key skills|technical skills|responsibilities|about the role|the role|eligibility)")
PREFERRED_CUE = re.compile(r"\b(nice to have|good to have|preferred|preferably|a plus|bonus|desirable|an advantage|advantageous|would be (great|nice|helpful))\b")

SECTION_HEADINGS = [
    ("experience", re.compile(r"^(work |professional |relevant |industry )?(experience|employment|employment history|work history|career history|internships?)( and .+)?$")),
    ("projects", re.compile(r"^(key |personal |academic |selected |notable )?projects?( and .+| work)?$")),
    ("skills", re.compile(r"^(technical |key |core |professional |soft )?(skills|competencies|technologies|expertise|tech stack|tools)( and .+| & .+| summary)?$")),
    ("education", re.compile(r"^(education|academics?|academic (background|qualifications?)|qualifications?|educational qualifications?)( and .+)?$")),
    ("certifications", re.compile(r"^(certifications?|certificates?|licen[cs]es?|courses?|training|achievements?|awards?|publications?)( and .+| & .+)?$")),
    ("summary", re.compile(r"^((professional |career )?(summary|profile|objective)|about( me)?)$")),
]

_BEFORE = r"(?<![A-Za-z0-9+#.])"
_AFTER = r"(?![A-Za-z0-9+#])"


def _alternatives(values):
    return "|".join(re.escape(value) for value in values)


def _build_matcher(skill):
    # Short everyday words ("Go", "C", "Express") only count inside a list, such as "Python, Go, SQL".
    listed = skill.get("listed", [])
    plain = ([] if skill["name"] in listed else [skill["name"].lower()]) + skill.get("aliases", [])
    patterns = []
    if plain:
        patterns.append(re.compile(f"{_BEFORE}(?:{_alternatives(plain)}){_AFTER}", re.I))
    if skill.get("cased"):
        patterns.append(re.compile(f"{_BEFORE}(?:{_alternatives(skill['cased'])}){_AFTER}"))
    if listed:
        patterns.append(re.compile(rf"(?:^|[,/(|•:;]\s*|\b(?:and|or)\s)(?:{_alternatives(listed)})(?=\s*(?:$|[,/)|;.])|\s(?:and|or)\b)"))
    return patterns


MATCHERS = {skill["name"]: _build_matcher(skill) for skill in SKILLS}


def has_skill(name, text):
    return any(pattern.search(text) for pattern in MATCHERS[name])


def find_skills(text):
    return [name for name in MATCHERS if has_skill(name, text)]


def clean_lines(text):
    lines = (re.sub(r"\s+", " ", line).strip() for line in re.split(r"\r?\n", unicodedata.normalize("NFKC", text or "")))
    return [line for line in lines if line]


def heading_text(line):
    return re.sub(r"^[^A-Za-z]+|[^A-Za-z]+$", "", line).lower()


def section_of(text):
    heading = heading_text(text)
    return next((name for name, pattern in SECTION_HEADINGS if pattern.search(heading)), None)


def read_sections(text):
    """Splits a resume into (line, section) pairs. Heading lines are dropped."""
    section, lines = "other", []
    for raw in clean_lines(text):
        if len(raw) <= 45:
            found = section_of(raw)
            if found:
                section = found
                continue
        # "Skills: Python, SQL" keeps its content on the heading line.
        inline = re.match(r"^([A-Za-z &]{4,30}):\s+(.+)$", raw)
        inline_section = section_of(inline.group(1)) if inline else None
        if inline_section:
            lines.append((inline.group(2), inline_section))
        else:
            lines.append((raw, section))
    return lines


def _stem(word):
    return re.sub(r"(?<=[a-z]{3})(ing|ed|es|s)$", "", re.sub(r"(ies)$", "y", word))


def _keywords(text):
    words = (re.sub(r"-+$", "", word) for word in re.findall(r"[a-z][a-z+#-]{2,}", text.lower()))
    return [word for word in words if len(word) > 2 and word not in STOPWORDS]


def read_requirements(jd_text):
    """Returns ([{name, required, keyword}], years asked for or None)."""
    preferred_block, found = False, {}
    for line in clean_lines(jd_text):
        heading = heading_text(line)
        is_heading = len(line) <= 60 and not re.search(r"[,.]\s", line)
        if is_heading and PREFERRED_HEADING.search(heading):
            preferred_block = True
            if not re.search(r":\s*\S", line):
                continue
        elif is_heading and REQUIRED_HEADING.search(heading):
            preferred_block = False
        for sentence in re.split(r"(?<=[.;!?])\s+", line):
            required = not preferred_block and not PREFERRED_CUE.search(sentence.lower())
            for name in find_skills(sentence):
                found[name] = found.get(name, False) or required

    requirements = [{"name": name, "required": required, "keyword": False} for name, required in found.items()]

    # Roles outside the dictionary (a pastry chef, say) fall back to the description's own words.
    if len(requirements) < MIN_KNOWN_SKILLS:
        known = {_stem(word) for item in requirements for word in _keywords(item["name"])}
        seen = set()
        for word in _keywords(jd_text):
            key = _stem(word)
            if key in seen or key in known:
                continue
            seen.add(key)
            requirements.append({"name": word, "required": True, "keyword": True})
            if len(seen) >= MAX_KEYWORDS:
                break

    asked = [int(value) for value in re.findall(r"(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)\b", jd_text, re.I)]
    asked = [value for value in asked if 0 < value <= 25]
    return requirements, max(asked) if asked else None


MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
_RANGE = re.compile(
    r"(?:\b([A-Za-z]{3,9})\.?\s+)?((?:19|20)\d{2})\s*(?:-|–|—|to)\s*(?:(?:\b([A-Za-z]{3,9})\.?\s+)?((?:19|20)\d{2})|(present|current|now|ongoing|till date))",
    re.I,
)
_NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]


def _month_index(month, year):
    key = (month or "")[:3].lower()
    return int(year) * 12 + (MONTHS.index(key) if key in MONTHS else 0)


def _round(value):
    """Rounds halves up, as JavaScript does."""
    return math.floor(value + 0.5)


def read_years(lines, today=None):
    """Total years worked: overlapping jobs are merged, so two parallel roles aren't counted twice."""
    today = today or date.today()
    now = today.year * 12 + today.month - 1
    spans = []
    for text, section in lines:
        if section != "experience":
            continue
        text = re.sub(r"\b(0?[1-9]|1[0-2])[/.]((?:19|20)\d{2})\b", lambda m: f"{MONTHS[int(m.group(1)) - 1]} {m.group(2)}", text)
        for match in _RANGE.finditer(text):
            start = _month_index(match.group(1), match.group(2))
            end = now if match.group(5) else min(now, _month_index(match.group(3), match.group(4)))
            if end >= start:
                spans.append((start, end + (1 if match.group(3) or match.group(5) else 0)))
    if spans:
        spans.sort()
        total, (start, end) = 0, spans[0]
        for next_start, next_end in spans[1:]:
            if next_start <= end:
                end = max(end, next_end)
            else:
                total += end - start
                start, end = next_start, next_end
        return _round((total + end - start) / 12 * 10) / 10
    stated = re.search(r"(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\+?\s*(?:years?|yrs?)\b", "\n".join(text for text, _ in lines), re.I)
    if not stated:
        return None
    word = stated.group(1).lower()
    return _NUMBER_WORDS.index(word) + 1 if word in _NUMBER_WORDS else int(word)


def _clip(text):
    text = re.sub(r"^[•●▪◦‣∙·*\-–—➢➤]\s*", "", text)
    return text[: EVIDENCE_CHARS - 1].rstrip() + "…" if len(text) > EVIDENCE_CHARS else text


def _find_evidence(requirement, lines):
    if requirement["keyword"]:
        key = _stem(requirement["name"].lower())
        matches = [line for line in lines if key in (_stem(word) for word in _keywords(line[0]))]
    else:
        matches = [line for line in lines if has_skill(requirement["name"], line[0])]
    if not matches:
        return None
    # "Shown" means a sentence about doing the work, not a word in a list.
    shown = next((line for line in matches if line[1] in ("experience", "projects", "summary", "other") and len(line[0].split(" ")) >= 6), None)
    return (shown or matches[0])[0], requirement["keyword"] or shown is not None


def screen(resume_text, jd_text, today=None):
    lines = read_sections(resume_text)
    requirements, required_years = read_requirements(jd_text)
    matched, missing, earned, possible = [], [], 0.0, 0.0

    for requirement in requirements:
        weight = 1 if requirement["required"] else PREFERRED_WEIGHT
        possible += weight
        evidence = _find_evidence(requirement, lines)
        if not evidence:
            missing.append({"name": requirement["name"], "required": requirement["required"]})
            continue
        text, shown = evidence
        earned += weight * (1 if shown else LISTED_CREDIT)
        matched.append({
            "name": requirement["name"], "required": requirement["required"],
            "strength": "shown" if shown else "listed", "evidence": _clip(text),
        })

    skill_score = earned / possible if possible else 0
    found_years = read_years(lines, today) if required_years else None
    if required_years and found_years is not None:
        skill_score = skill_score * (1 - YEARS_WEIGHT) + min(1, found_years / required_years) * YEARS_WEIGHT

    return {
        "score": _round(100 * skill_score),
        "matched": matched,
        "missing": missing,
        "years": {"required": required_years, "found": found_years},
    }
