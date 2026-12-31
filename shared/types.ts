export type UserRole = "candidate" | "hr";

export const APPLICATION_STATUSES = [
  "pending",
  "screened",
  "shortlisted",
  "interview",
  "interviewed",
  "rejected",
  "selected"
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export type Pipeline = {
  id: string;
  hr_id: string;
  title: string;
  jd_text: string;
  tags: string[];
  threshold: number;
  is_active: boolean;
  created_at: string;
};

export type MatchedRequirement = {
  name: string;
  required: boolean;
  /** "shown" in a role or project, or only "listed" as a skill. */
  strength: "shown" | "listed";
  /** The resume line that proves it. */
  evidence: string;
};

export type MissingRequirement = { name: string; required: boolean };

export type ScreeningResult = {
  score: number;
  feedback: string;
  matched: MatchedRequirement[];
  missing: MissingRequirement[];
  years: { required: number | null; found: number | null };
  matchedSkills: string[];
  missingSkills: string[];
};

export type ScreeningDetails = Pick<ScreeningResult, "feedback" | "matched" | "missing" | "years">;

export type InterviewConfig = {
  questions: string[];
  durationMinutes: number;
  maxQuestions?: number;
  focusAreas: string[];
};

/** Weights add up to 1. The overall score is always computed from these, never taken from the model. */
export const KPI_WEIGHTS = {
  technical: 0.35,
  problem_solving: 0.25,
  communication: 0.2,
  role_fit: 0.2
} as const;

export type InterviewKpi = keyof typeof KPI_WEIGHTS;

/** Includes the names used by interviews evaluated before the rubric changed. */
export const KPI_LABELS: Record<string, string> = {
  technical: "Technical depth",
  problem_solving: "Problem solving",
  communication: "Communication",
  role_fit: "Fit for this role",
  clarity: "Clarity",
  confidence: "Confidence",
  culture_fit: "Culture fit"
};

export type KpiData = {
  score: number;
  feedback: string;
  /** The candidate's own words, checked against the transcript. */
  quote?: string;
};

export type TranscriptTurn = { role: "interviewer" | "candidate"; text: string };

export type InterviewEvaluation = {
  overallScore: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  kpis: Record<InterviewKpi, KpiData>;
};

/**
 * queued: saved, waiting to be scored. running: being scored. complete: scored.
 * failed: the AI was unavailable, and HR can retry. no_answers: there was nothing to score.
 */
export type EvaluationStatus = "queued" | "running" | "complete" | "failed" | "no_answers";

/** Something the interview room noticed. Context for HR, never part of the score. */
export type ProctorEvent = { kind: string; at_seconds: number };

export type InterviewEvaluationView = {
  overall_score: number | null;
  evaluation_status: EvaluationStatus;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  kpis: Record<string, KpiData>;
  transcript: TranscriptTurn[];
  questions_answered: number;
  max_questions: number;
  active_seconds: number;
  proctor_violations: number;
  proctor_events: ProctorEvent[];
  completion_reason: string;
  submission_type: string;
  report_url: string | null;
  interview_id: string;
  application_id: string;
  candidate_email: string;
  pipeline_title: string;
};
