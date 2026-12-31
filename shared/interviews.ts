import { createInterviewReportPdf } from "@/ai/report/pdf";
import { evaluateInterview } from "@/ai/interviewer/evaluator";
import { APIError } from "@/shared/api-utils";
import { sql, transaction } from "@/shared/db";
import type { EvaluationStatus, InterviewEvaluationView, KpiData, ProctorEvent, TranscriptTurn } from "@/shared/types";

export function reportRoute(interviewId: string, audience: "hr" | "candidate") {
  return `/api/interviews/${interviewId}/report?audience=${audience}`;
}

/** Reads the score from any historical result shape. Returns null, never 0, when there is no score. */
export function readInterviewScore(resultJson: unknown): number | null {
  if (!resultJson || typeof resultJson !== "object") return null;
  const payload = resultJson as Record<string, unknown>;
  for (const value of [payload.overallScore, payload.overall_score, payload.score, payload.final_score]) {
    const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
    if (typeof parsed === "number" && Number.isFinite(parsed)) {
      return Math.max(0, Math.min(100, Math.round(parsed)));
    }
  }
  return null;
}

const CANDIDATE_LINE = /^(\*\*)?(you|candidate):/i;
const SPEAKER_PREFIX = /^(\*\*)?(you|candidate|interviewer|🤖\s*interviewer):(\*\*)?\s*/i;

/** The conversation as turns. Older rows stored it as text, sometimes under another key. */
export function readTurns(resultJson: unknown): TranscriptTurn[] {
  if (!resultJson || typeof resultJson !== "object") return [];
  const payload = resultJson as Record<string, unknown>;
  for (const value of [payload.transcript, payload.raw_transcript, payload.conversation]) {
    if (Array.isArray(value) && value.length) return value as TranscriptTurn[];
    if (typeof value === "string" && value.trim()) {
      return value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => ({
        role: CANDIDATE_LINE.test(line) ? "candidate" : "interviewer",
        text: line.replace(SPEAKER_PREFIX, "")
      }));
    }
  }
  return [];
}

type InterviewContext = {
  id: string;
  application_id: string;
  result_json: Record<string, unknown> | null;
  completed_at: string | null;
  candidate_id: string | null;
  candidate_email: string;
  resume_text: string;
  pipeline: { title: string; jd_text: string; hr_id: string };
  has_report: boolean;
};

export async function loadInterviewContext(interviewId: string): Promise<InterviewContext> {
  const [row] = await sql<InterviewContext>`
    select i.id, i.application_id, i.result_json, i.completed_at, a.candidate_id, coalesce(u.email, a.email, '') as candidate_email,
           r.content as resume_text, jsonb_build_object('title', p.title, 'jd_text', p.jd_text, 'hr_id', p.hr_id) as pipeline,
           exists (select from report_files f where f.interview_id = i.id) as has_report
    from interviews i
      join applications a on a.id = i.application_id
      join pipelines p on p.id = a.pipeline_id
      join resumes r on r.id = a.resume_id
      left join users u on u.id = a.candidate_id
    where i.id = ${interviewId}`;
  if (!row) throw new APIError(404, "Interview not found.");
  return row;
}

/** Moves an evaluation from one status to the next. Returns false if another request got there first. */
export async function markEvaluation(interviewId: string, from: EvaluationStatus, to: EvaluationStatus): Promise<boolean> {
  const rows = await sql`
    update interviews set result_json = result_json || ${{ evaluation_status: to }}::jsonb
    where id = ${interviewId} and result_json->>'evaluation_status' = ${from} returning id`;
  return rows.length > 0;
}

const NO_SCORE_SUMMARY: Partial<Record<EvaluationStatus, string>> = {
  failed: "The interview was saved, but the AI evaluation hasn't completed.",
  no_answers: "The candidate joined the interview but didn't answer any questions."
};

/**
 * Scores the saved transcript, writes both PDFs and records the outcome. Shared by the first
 * evaluation and HR's retry. If the AI is unavailable the interview keeps its transcript and gets
 * no score: a made-up number here could wrongly select or reject someone.
 */
export async function evaluateAndStore(context: InterviewContext) {
  const saved = context.result_json || {};
  const turns = readTurns(saved);
  const answered = turns.some((turn) => turn.role === "candidate" && turn.text.trim().length > 0);

  const evaluation = answered ? await evaluateInterview(turns, context.pipeline.jd_text, context.resume_text) : null;
  const status: EvaluationStatus = evaluation ? "complete" : answered ? "failed" : "no_answers";
  const score = evaluation?.overallScore ?? null;

  const result: Record<string, unknown> = {
    ...saved,
    transcript: turns,
    evaluation_status: status,
    // Every scored field is written each time, so a failed re-run can't leave a stale score behind.
    overallScore: score,
    overall_score: score,
    summary: evaluation?.summary ?? NO_SCORE_SUMMARY[status],
    strengths: evaluation?.strengths ?? [],
    weaknesses: evaluation?.weaknesses ?? [],
    kpis: evaluation?.kpis ?? {}
  };
  delete result.ai_recommendation;

  const report = (audience: "hr" | "candidate") => createInterviewReportPdf({
    pipelineTitle: context.pipeline.title,
    candidateEmail: context.candidate_email,
    completedAt: context.completed_at,
    resultJson: result,
    audience
  });
  const reports = { hr: await report("hr"), candidate: await report("candidate") };

  await transaction(async (tx) => {
    for (const audience of ["hr", "candidate"] as const) {
      await tx`
        insert into report_files (interview_id, audience, content) values (${context.id}, ${audience}, ${Buffer.from(reports[audience])})
        on conflict (interview_id, audience) do update set content = excluded.content`;
    }
    await tx`update interviews set result_json = ${result}, interview_status = 'completed' where id = ${context.id}`;
    await tx`update applications set latest_interview_score = ${score} where id = ${context.application_id}`;
  });

  return { score, evaluationStatus: status };
}

/** Normalises stored results for the HR evaluation view. */
export function toEvaluationView(params: {
  interviewId: string;
  applicationId: string;
  resultJson: unknown;
  hasReport: boolean;
  candidateEmail: string;
  pipelineTitle: string;
}): InterviewEvaluationView {
  const raw = (params.resultJson && typeof params.resultJson === "object" ? params.resultJson : {}) as Record<string, unknown>;
  const score = readInterviewScore(raw);
  const stored = raw.evaluation_status as EvaluationStatus | undefined;

  return {
    overall_score: score,
    // Rows from before evaluation_status existed are complete exactly when they have a score.
    evaluation_status: stored && stored !== "complete" ? stored : score === null ? "failed" : "complete",
    summary: typeof raw.summary === "string" ? raw.summary : "",
    strengths: Array.isArray(raw.strengths) ? (raw.strengths as string[]) : [],
    weaknesses: Array.isArray(raw.weaknesses) ? (raw.weaknesses as string[]) : [],
    kpis: raw.kpis && typeof raw.kpis === "object" ? (raw.kpis as Record<string, KpiData>) : {},
    transcript: readTurns(raw),
    questions_answered: Number(raw.questions_answered) || 0,
    max_questions: Number(raw.max_questions) || 0,
    active_seconds: Number(raw.active_interview_seconds) || 0,
    proctor_violations: Number(raw.proctor_violations) || 0,
    proctor_events: Array.isArray(raw.proctor_events) ? (raw.proctor_events as ProctorEvent[]) : [],
    completion_reason: typeof raw.completion_reason === "string" ? raw.completion_reason : "",
    submission_type: typeof raw.submission_type === "string" ? raw.submission_type : "video",
    report_url: params.hasReport ? reportRoute(params.interviewId, "hr") : null,
    interview_id: params.interviewId,
    application_id: params.applicationId,
    candidate_email: params.candidateEmail,
    pipeline_title: params.pipelineTitle
  };
}
