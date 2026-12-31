import type { InterviewState } from "@/shared/interview-window";
import type { EvaluationStatus, ScreeningDetails } from "@/shared/types";

/** The shape of GET /api/pipelines/[id], shared by the page and its dialogs. */

export type PipelineDetail = {
  id: string;
  job_title: string;
  jd_text: string;
  threshold: number;
  tags: string[] | null;
  created_at: string;
  is_active: boolean;
};

export type CandidateInterview = {
  id: string;
  state: InterviewState;
  scheduled_at: string | null;
  expires_at: string | null;
  duration_minutes: number;
  max_questions: number;
  link: string | null;
  unfinished: boolean;
  score: number | null;
  evaluation_status: EvaluationStatus | null;
  report_url: string | null;
};

export type Candidate = {
  id: string;
  candidate_id: string | null;
  resume_id: string;
  email: string;
  file_name: string | null;
  status: string;
  score: number;
  created_at: string;
  last_notified_status: string | null;
  screening: ScreeningDetails | null;
  interview: CandidateInterview | null;
};

/** The person's email, or the file they came in with if nobody has added one yet. */
export function candidateName(candidate: Candidate) {
  return candidate.email || candidate.file_name || "Unnamed candidate";
}

/** What "Send updates" would do for this candidate. Mirrors POST /api/pipelines/[id]/notify. */
export function nextUpdate(candidate: Candidate, threshold: number): "invite" | "decline" | "none" | "told" | "no_email" {
  if (candidate.status === "interviewed" || candidate.status === "selected") return "none";
  if (candidate.interview?.state === "in_progress" || (candidate.interview?.state === "completed" && candidate.status === "interview")) return "none";
  const target = ["screened", "pending"].includes(candidate.status)
    ? candidate.score >= threshold ? "interview" : "rejected"
    : candidate.status === "shortlisted" ? "interview" : candidate.status;
  if (!candidate.email) return "no_email";
  if (candidate.last_notified_status === target) return "told";
  return target === "interview" ? "invite" : "decline";
}
