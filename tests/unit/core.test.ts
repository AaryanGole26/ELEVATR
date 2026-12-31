import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseEvaluation } from "@/ai/interviewer/evaluator";
import { generateInterviewConfig } from "@/ai/interviewer/engine";
import { createInterviewReportPdf } from "@/ai/report/pdf";
import { analyzeResumeAgainstJd } from "@/ai/screening/resumeAnalyzer";
import { interviewIcs } from "@/shared/calendar";
import { checkSlot, interviewState, latestStart } from "@/shared/interview-window";

const NOW = new Date("2026-12-31T00:00:00Z");
const MIN = 60_000;

type Case = { name: string; jd: string; resume: string; score: number; matched: string[]; missing: string[]; years?: number };
for (const item of JSON.parse(readFileSync("tests/fixtures/screening.json", "utf8")) as Case[]) {
  test(`screening: ${item.name}`, () => {
    const result = analyzeResumeAgainstJd(item.resume, item.jd, NOW);
    assert.equal(result.score, item.score);
    assert.deepEqual(result.matchedSkills, item.matched);
    assert.deepEqual(result.missingSkills, item.missing);
    if (item.years !== undefined) assert.equal(result.years.found, item.years);
  });
}

const iso = (offsetMinutes: number) => new Date(NOW.getTime() + offsetMinutes * MIN).toISOString();
const open = { is_used: false, scheduled_at: null, expires_at: iso(60), started_at: null, cancelled_at: null };
const state = (patch: object, status = "interview") => interviewState({ ...open, ...patch }, status, 20, NOW.getTime());

test("room: a flexible link is ready until it expires", () => {
  assert.equal(state({}), "ready");
  assert.equal(state({ expires_at: iso(0) }), "expired");
});

test("room: a booked slot opens 10 minutes early and closes 15 minutes late", () => {
  const booked = (offset: number) => ({ scheduled_at: iso(offset), expires_at: latestStart(iso(offset)) });
  assert.equal(state(booked(11)), "early");
  assert.equal(state(booked(10)), "ready");
  assert.equal(state(booked(-14)), "ready");
  assert.equal(state(booked(-15)), "expired");
});

test("room: once started it can be rejoined until time is up, then never again", () => {
  assert.equal(state({ started_at: iso(-24), expires_at: iso(-20) }), "in_progress");
  assert.equal(state({ started_at: iso(-25) }), "completed");
});

test("room: finished, cancelled and decided interviews stay shut", () => {
  assert.equal(state({ is_used: true }), "completed");
  assert.equal(state({ is_used: true, cancelled_at: iso(-1) }), "completed");
  assert.equal(state({ cancelled_at: iso(-1) }), "cancelled");
  assert.equal(state({}, "rejected"), "closed");
  assert.equal(state({}, "selected"), "closed");
});

test("slots must be a real time in the next 90 days", () => {
  assert.equal(checkSlot(iso(30), NOW.getTime()), null);
  assert.equal(checkSlot(iso(-1), NOW.getTime()), "past");
  assert.equal(checkSlot(iso(91 * 24 * 60), NOW.getTime()), "too_far");
  assert.equal(checkSlot("tomorrow", NOW.getTime()), "invalid");
});

test("calendar file: escaped, folded, and stable across a move", () => {
  const ics = interviewIcs({ interviewId: "abc", title: "Engineer, Platform; Core", startsAt: "2027-01-05T09:30:00Z", minutes: 20, link: `https://app.test/${"x".repeat(120)}`, now: NOW });
  assert.match(ics, /UID:abc@elevatr\r\n/);
  assert.match(ics, /DTSTART:20270105T093000Z\r\nDTEND:20270105T095000Z/);
  assert.match(ics, /Engineer\\, Platform\\; Core/);
  assert.ok(ics.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
});

const kpi = (score: number, quote = "") => ({ score, feedback: "ok", quote });
const turns = [
  { role: "interviewer" as const, text: "What did you build?" },
  { role: "candidate" as const, text: "I built the billing service, and cut failures by half." }
];

test("evaluation: the overall score is computed from the areas, not taken from the model", () => {
  const result = parseEvaluation(JSON.stringify({ overallScore: 100, kpis: { technical: kpi(80), problem_solving: kpi(60), communication: kpi(70), role_fit: kpi(50) } }), turns);
  assert.equal(result?.overallScore, 67);
});

test("evaluation: invented quotes are dropped and real ones kept", () => {
  const result = parseEvaluation(JSON.stringify({ kpis: { technical: kpi(80, "I built the billing service and cut failures"), problem_solving: kpi(60, "I led a team of forty"), communication: kpi(70, "What did you build"), role_fit: kpi(50) } }), turns);
  assert.equal(result?.kpis.technical.quote, "I built the billing service and cut failures");
  assert.equal(result?.kpis.problem_solving.quote, undefined);
  assert.equal(result?.kpis.communication.quote, undefined);
});

test("evaluation: a missing area or broken JSON is refused rather than scored", () => {
  assert.equal(parseEvaluation(JSON.stringify({ kpis: { technical: kpi(80) } }), turns), null);
  assert.equal(parseEvaluation("Sure! Here is", turns), null);
});

test("written questions target the role, and stay sensible for non-technical ones", () => {
  const tech = generateInterviewConfig("Requirements:\nPython, SQL, Kafka", "Projects\nBuilt a Python and SQL reporting service for the ops team", 20, 8);
  assert.equal(tech.questions.length, 5);
  assert.ok(tech.questions.some((question) => question.includes("Python")));
  const chef = generateInterviewConfig("Seeking a pastry chef skilled in French baking.", "Pastry chef for ten years", 20, 8);
  assert.equal(chef.questions.length, 2);
});

test("report: survives emoji, long words and long transcripts", async () => {
  const pdf = await createInterviewReportPdf({
    pipelineTitle: "Engineer 🚀", candidateEmail: "a@b.test", completedAt: null, audience: "hr",
    resultJson: { overallScore: 70, summary: "Fine", kpis: { technical: { score: 70, feedback: "नमस्ते ok" } }, strengths: ["x".repeat(400)], transcript: Array.from({ length: 60 }, () => turns[1]) }
  });
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});
