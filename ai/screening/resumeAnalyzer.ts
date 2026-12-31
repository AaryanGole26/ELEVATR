import SKILLS from "@/shared/skills.json";
import type { MatchedRequirement, MissingRequirement, ScreeningResult } from "@/shared/types";

/**
 * Scores a resume against a job description, with the resume line behind every match.
 * Deterministic on purpose: the same resume always gets the same score, and HR can see why.
 *
 * "Client Side/backend/screening.py" is the same algorithm for the candidate's own analyzer.
 * tests/fixtures/screening.json is run against both, so they can't drift apart.
 */

type Skill = { name: string; aliases?: string[]; cased?: string[]; listed?: string[] };
type Section = "summary" | "experience" | "projects" | "skills" | "education" | "certifications" | "other";
type Line = { text: string; section: Section };

const PREFERRED_WEIGHT = 0.4;
/** Naming a skill in a list is weaker evidence than showing it in a role or project. */
const LISTED_CREDIT = 0.75;
const YEARS_WEIGHT = 0.15;
const MIN_KNOWN_SKILLS = 3;
const MAX_KEYWORDS = 12;
const EVIDENCE_CHARS = 180;

const STOPWORDS = new Set(
  ("a an and any are as at be been but by can could do does each etc for from good great has have help here high how if in into is it its " +
    "job just like looking make many more most must need needs new nice not of on or other our out over own per plus re role seeking should skill " +
    "skilled skills so some strong such team teams than that the their them then there these they this those through to up us use used using very " +
    "want was we well were what when where which while who will with work working would year years you your ability able across applicant apply " +
    "candidate candidates company description desired environment excellent experience experienced experiences hire hiring ideal include includes " +
    "including join knowledge minimum opportunity preferred proven qualification qualifications required requirement requirements responsibilities " +
    "responsibility responsible successful understanding vacancy build building also every day time full part").split(" ")
);

const PREFERRED_HEADING = /^(nice to have|good to have|preferred|bonus|desirable|desired|plus points|brownie points|extra credit)/;
const REQUIRED_HEADING = /^(required|requirements?|must have|must-have|qualifications?|minimum|what (you|we)|who you|skills|key skills|technical skills|responsibilities|about the role|the role|eligibility)/;
const PREFERRED_CUE = /\b(nice to have|good to have|preferred|preferably|a plus|bonus|desirable|an advantage|advantageous|would be (great|nice|helpful))\b/;

const SECTION_HEADINGS: Array<[Section, RegExp]> = [
  ["experience", /^(work |professional |relevant |industry )?(experience|employment|employment history|work history|career history|internships?)( and .+)?$/],
  ["projects", /^(key |personal |academic |selected |notable )?projects?( and .+| work)?$/],
  ["skills", /^(technical |key |core |professional |soft )?(skills|competencies|technologies|expertise|tech stack|tools)( and .+| & .+| summary)?$/],
  ["education", /^(education|academics?|academic (background|qualifications?)|qualifications?|educational qualifications?)( and .+)?$/],
  ["certifications", /^(certifications?|certificates?|licen[cs]es?|courses?|training|achievements?|awards?|publications?)( and .+| & .+)?$/],
  ["summary", /^((professional |career )?(summary|profile|objective)|about( me)?)$/]
];

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BEFORE = "(?<![A-Za-z0-9+#.])";
const AFTER = "(?![A-Za-z0-9+#])";

const MATCHERS = (SKILLS as Skill[]).map((skill) => {
  // Short everyday words ("Go", "C", "Express") only count inside a list, such as "Python, Go, SQL".
  const plain = [...(skill.listed?.includes(skill.name) ? [] : [skill.name.toLowerCase()]), ...(skill.aliases || [])];
  const patterns: RegExp[] = [];
  if (plain.length) patterns.push(new RegExp(`${BEFORE}(?:${plain.map(escapeRegExp).join("|")})${AFTER}`, "i"));
  if (skill.cased?.length) patterns.push(new RegExp(`${BEFORE}(?:${skill.cased.map(escapeRegExp).join("|")})${AFTER}`));
  if (skill.listed?.length) {
    patterns.push(
      new RegExp(`(?:^|[,/(|•:;]\\s*|\\b(?:and|or)\\s)(?:${skill.listed.map(escapeRegExp).join("|")})(?=\\s*(?:$|[,/)|;.])|\\s(?:and|or)\\b)`)
    );
  }
  return { name: skill.name, test: (text: string) => patterns.some((pattern) => pattern.test(text)) };
});

export function findSkills(text: string): string[] {
  return MATCHERS.filter((matcher) => matcher.test(text)).map((matcher) => matcher.name);
}

function cleanLines(text: string): string[] {
  return (text || "")
    .normalize("NFKC")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function headingText(line: string) {
  return line.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "").toLowerCase();
}

/** Splits a resume into lines labelled with the section they belong to. */
export function readSections(text: string): Line[] {
  let section: Section = "other";
  const lines: Line[] = [];
  for (const raw of cleanLines(text)) {
    if (raw.length <= 45) {
      const heading = headingText(raw);
      const found = SECTION_HEADINGS.find(([, pattern]) => pattern.test(heading));
      if (found) {
        section = found[0];
        continue;
      }
    }
    // "Skills: Python, SQL" keeps its content on the heading line.
    const inline = raw.match(/^([A-Za-z &]{4,30}):\s+(.+)$/);
    const inlineSection = inline && SECTION_HEADINGS.find(([, pattern]) => pattern.test(headingText(inline[1])));
    if (inline && inlineSection) lines.push({ text: inline[2], section: inlineSection[0] });
    else lines.push({ text: raw, section });
  }
  return lines;
}

function stem(word: string) {
  return word.replace(/(ies)$/, "y").replace(/(?<=[a-z]{3})(ing|ed|es|s)$/, "");
}

function keywords(text: string): string[] {
  const words = (text.toLowerCase().match(/[a-z][a-z+#-]{2,}/g) || []).map((word) => word.replace(/-+$/, ""));
  return words.filter((word) => word.length > 2 && !STOPWORDS.has(word));
}

type Requirement = { name: string; required: boolean; keyword: boolean };

export function readRequirements(jdText: string): { requirements: Requirement[]; years: number | null } {
  let preferredBlock = false;
  const found = new Map<string, boolean>();

  for (const line of cleanLines(jdText)) {
    const heading = headingText(line);
    if (line.length <= 60 && PREFERRED_HEADING.test(heading) && !/[,.]\s/.test(line)) {
      preferredBlock = true;
      if (!/:\s*\S/.test(line)) continue;
    } else if (line.length <= 60 && REQUIRED_HEADING.test(heading) && !/[,.]\s/.test(line)) {
      preferredBlock = false;
    }
    for (const sentence of line.split(/(?<=[.;!?])\s+/)) {
      const required = !preferredBlock && !PREFERRED_CUE.test(sentence.toLowerCase());
      for (const name of findSkills(sentence)) found.set(name, (found.get(name) || false) || required);
    }
  }

  const requirements: Requirement[] = Array.from(found, ([name, required]) => ({ name, required, keyword: false }));

  // Roles outside the dictionary (a pastry chef, say) fall back to the description's own words.
  if (requirements.length < MIN_KNOWN_SKILLS) {
    const known = new Set(requirements.flatMap((item) => keywords(item.name).map(stem)));
    const seen = new Set<string>();
    for (const word of keywords(jdText)) {
      const key = stem(word);
      if (seen.has(key) || known.has(key)) continue;
      seen.add(key);
      requirements.push({ name: word, required: true, keyword: true });
      if (seen.size >= MAX_KEYWORDS) break;
    }
  }

  const asked = Array.from(jdText.matchAll(/(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)\b/gi), (match) => Number(match[1]))
    .filter((value) => value > 0 && value <= 25);
  return { requirements, years: asked.length ? Math.max(...asked) : null };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthIndex(month: string | undefined, year: string, fallback: number) {
  const index = month ? MONTHS.indexOf(month.slice(0, 3).toLowerCase()) : -1;
  return Number(year) * 12 + (index >= 0 ? index : fallback);
}

/** Total years worked: overlapping jobs are merged, so two parallel roles aren't counted twice. */
export function readYears(lines: Line[], now = new Date()): number | null {
  const range = /(?:\b([A-Za-z]{3,9})\.?\s+)?((?:19|20)\d{2})\s*(?:-|–|—|to)\s*(?:(?:\b([A-Za-z]{3,9})\.?\s+)?((?:19|20)\d{2})|(present|current|now|ongoing|till date))/gi;
  const today = now.getFullYear() * 12 + now.getMonth();
  const spans: Array<[number, number]> = [];
  for (const line of lines.filter((item) => item.section === "experience")) {
    // "05/2021" reads as "May 2021".
    const text = line.text.replace(/\b(0?[1-9]|1[0-2])[/.]((?:19|20)\d{2})\b/g, (_, month, year) => `${MONTHS[Number(month) - 1]} ${year}`);
    for (const match of Array.from(text.matchAll(range))) {
      const start = monthIndex(match[1], match[2], 0);
      const end = match[5] ? today : Math.min(today, monthIndex(match[3], match[4], 0));
      if (end >= start) spans.push([start, end + (match[3] || match[5] ? 1 : 0)]);
    }
  }
  if (spans.length) {
    spans.sort((a, b) => a[0] - b[0]);
    let total = 0;
    let [start, end] = spans[0];
    for (const [nextStart, nextEnd] of spans.slice(1)) {
      if (nextStart <= end) end = Math.max(end, nextEnd);
      else {
        total += end - start;
        [start, end] = [nextStart, nextEnd];
      }
    }
    return Math.round(((total + end - start) / 12) * 10) / 10;
  }
  const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const stated = lines.map((line) => line.text).join("\n").match(/(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\+?\s*(?:years?|yrs?)\b/i);
  if (!stated) return null;
  const word = words.indexOf(stated[1].toLowerCase());
  return word >= 0 ? word + 1 : Number(stated[1]);
}

function clip(line: string) {
  const text = line.replace(/^[•●▪◦‣∙·*\-–—➢➤]\s*/, "");
  return text.length > EVIDENCE_CHARS ? `${text.slice(0, EVIDENCE_CHARS - 1).trimEnd()}…` : text;
}

function findEvidence(requirement: Requirement, lines: Line[]): { line: Line; shown: boolean } | null {
  const key = stem(requirement.name.toLowerCase());
  const matcher = MATCHERS.find((item) => item.name === requirement.name);
  const matches = lines.filter((line) =>
    requirement.keyword ? keywords(line.text).some((word) => stem(word) === key) : matcher!.test(line.text)
  );
  if (!matches.length) return null;
  // "Shown" means a sentence about doing the work, not a word in a list.
  const shown = matches.find(
    (line) => ["experience", "projects", "summary", "other"].includes(line.section) && line.text.split(" ").length >= 6
  );
  return { line: shown || matches[0], shown: requirement.keyword || !!shown };
}

export function analyzeResumeAgainstJd(resumeText: string, jdText: string, now = new Date()): ScreeningResult {
  const lines = readSections(resumeText);
  const { requirements, years: requiredYears } = readRequirements(jdText);

  const matched: MatchedRequirement[] = [];
  const missing: MissingRequirement[] = [];
  let earned = 0;
  let possible = 0;

  for (const requirement of requirements) {
    const weight = requirement.required ? 1 : PREFERRED_WEIGHT;
    possible += weight;
    const evidence = findEvidence(requirement, lines);
    if (!evidence) {
      missing.push({ name: requirement.name, required: requirement.required });
      continue;
    }
    earned += weight * (evidence.shown ? 1 : LISTED_CREDIT);
    matched.push({
      name: requirement.name,
      required: requirement.required,
      strength: evidence.shown ? "shown" : "listed",
      evidence: clip(evidence.line.text)
    });
  }

  const skillScore = possible ? earned / possible : 0;
  const foundYears = requiredYears ? readYears(lines, now) : null;
  const score = Math.round(
    100 * (requiredYears && foundYears !== null
      ? skillScore * (1 - YEARS_WEIGHT) + Math.min(1, foundYears / requiredYears) * YEARS_WEIGHT
      : skillScore)
  );

  const missingRequired = missing.filter((item) => item.required).map((item) => item.name);
  const listedOnly = matched.filter((item) => item.strength === "listed" && item.required).map((item) => item.name);
  const feedback = [
    `Covers ${matched.length} of ${requirements.length} things the role asks for.`,
    missingRequired.length ? `Not found: ${missingRequired.slice(0, 6).join(", ")}.` : "",
    listedOnly.length ? `Listed but not backed up by a role or project: ${listedOnly.slice(0, 4).join(", ")}.` : "",
    requiredYears ? (foundYears === null ? `The role asks for ${requiredYears} years; the resume's dates couldn't be read.` : `The role asks for ${requiredYears} years; the resume shows about ${foundYears}.`) : ""
  ].filter(Boolean).join(" ");

  return {
    score,
    feedback,
    matched,
    missing,
    years: { required: requiredYears, found: foundYears },
    matchedSkills: matched.map((item) => item.name),
    missingSkills: missing.map((item) => item.name)
  };
}
