import { after, NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiResponse, apiError, assertUuid, rateLimit, parseRequestBody, getClientIp } from "@/shared/api-utils";
import { wakeInterviewService } from "@/shared/interview-service";
import { interviewState, readInterviewConfig, type InterviewTiming } from "@/shared/interview-window";
import { readInterviewScore, reportRoute } from "@/shared/interviews";
import { rescreenPipeline } from "@/shared/screening-service";
import type { ApplicationStatus, EvaluationStatus, ScreeningDetails } from "@/shared/types";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

const updatePipelineSchema = z.object({
  job_title: z.string().min(3, "Job title must be at least 3 characters").max(100, "Job title must be less than 100 characters"),
  jd_text: z.string().min(20, "Job description must be at least 20 characters"),
  tags: z.array(z.string().min(1)).default([]),
  threshold: z.number().min(0, "Threshold must be >= 0").max(100, "Threshold must be <= 100"),
  is_active: z.boolean().optional()
});

type InterviewRow = InterviewTiming & { id: string; link: string; config: unknown; result_json: { evaluation_status?: EvaluationStatus } | null; has_report: boolean };

type ApplicationRow = {
  id: string;
  candidate_id: string | null;
  resume_id: string;
  status: ApplicationStatus;
  score: number;
  screening: ScreeningDetails | null;
  email: string;
  file_name: string | null;
  last_notified_status: string | null;
  last_notified_at: string | null;
  created_at: string;
  interview: InterviewRow | null;
};

function summarize(interview: InterviewRow, applicationStatus: string) {
  const config = readInterviewConfig(interview.config);
  const state = interviewState(interview, applicationStatus, config.durationMinutes);
  return {
    id: interview.id,
    state,
    scheduled_at: interview.scheduled_at,
    expires_at: interview.expires_at,
    duration_minutes: config.durationMinutes,
    max_questions: config.maxQuestions,
    link: state === "early" || state === "ready" ? interview.link : null,
    // The room was entered, but the candidate never finished.
    unfinished: state === "completed" && !interview.is_used,
    score: readInterviewScore(interview.result_json),
    evaluation_status: interview.is_used ? interview.result_json?.evaluation_status ?? "complete" : null,
    report_url: interview.has_report ? reportRoute(interview.id, "hr") : null
  };
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ip = getClientIp(request);
    if (!rateLimit(`pipeline:detail:${ip}`, 50, 60000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const guard = await requireRole("hr");
    if (!guard.ok) {
      throw new APIError(guard.status, guard.message);
    }

    const { id: pipelineId } = await context.params;
    assertUuid(pipelineId, "Pipeline");

    const [pipeline] = await sql`
      select id, hr_id, title, title as job_title, jd_text, tags, threshold, is_active, created_at
      from pipelines where id = ${pipelineId} and hr_id = ${guard.user.id}`;
    if (!pipeline) throw new APIError(404, "Pipeline not found.");

    // Each candidate with their latest interview. A cancelled one doesn't count, so an earlier one can show.
    const applications = await sql<ApplicationRow>`
      select a.id, a.candidate_id, a.resume_id, a.status, a.score, a.last_notified_status, a.last_notified_at, a.created_at, a.screening,
             coalesce(u.email, a.email, '') as email, r.file_name, to_jsonb(i) as interview
      from applications a
        join resumes r on r.id = a.resume_id
        left join users u on u.id = a.candidate_id
        left join lateral (
          select id, link, scheduled_at, expires_at, started_at, cancelled_at, is_used, config, result_json,
                 exists (select from report_files f where f.interview_id = interviews.id) as has_report
          from interviews where application_id = a.id and (is_used or cancelled_at is null)
          order by created_at desc limit 1
        ) i on true
      where a.pipeline_id = ${pipelineId}
      order by a.created_at desc`;

    const rows = applications.map(({ interview, ...app }) => ({ ...app, interview: interview && summarize(interview, app.status) }));
    // Someone started and never handed in. The service still holds their answers, so make sure it's awake to send them.
    if (rows.some((app) => app.interview?.unfinished)) after(wakeInterviewService);

    const avgScore = rows.length > 0 ? Math.round((rows.reduce((sum, app) => sum + app.score, 0) / rows.length) * 100) / 100 : 0;

    const shortlisted = rows.filter((app) => ["shortlisted", "interview", "interviewed", "selected"].includes(app.status)).length;

    return apiResponse(
      true,
      {
        pipeline,
        applications: rows,
        stats: {
          candidates: rows.length,
          avg_score: avgScore,
          shortlisted
        }
      },
      "Pipeline details retrieved",
      200
    );
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ip = getClientIp(request);
    if (!rateLimit(`pipeline:update:${ip}`, 20, 60000)) {
      throw new APIError(429, "Too many update requests. Please try again later.");
    }

    const guard = await requireRole("hr");
    if (!guard.ok) {
      throw new APIError(guard.status, guard.message);
    }

    const { id: pipelineId } = await context.params;
    assertUuid(pipelineId, "Pipeline");
    const body = await parseRequestBody(request);
    const parsed = updatePipelineSchema.safeParse(body);

    if (!parsed.success) {
      throw new APIError(400, "Invalid pipeline update data", {
        errors: parsed.error.flatten().fieldErrors
      });
    }

    const { job_title, jd_text, tags, threshold, is_active } = parsed.data;
    const [before] = await sql`select jd_text from pipelines where id = ${pipelineId} and hr_id = ${guard.user.id}`;
    if (!before) throw new APIError(404, "Pipeline not found.");

    const [pipeline] = await sql`
      update pipelines
      set title = ${job_title}, jd_text = ${jd_text}, tags = ${tags}, threshold = ${Math.round(threshold)}, is_active = coalesce(${is_active}, is_active)
      where id = ${pipelineId}
      returning id, title, title as job_title, jd_text, tags, threshold, is_active, created_at`;

    // Old scores would describe a job that no longer exists.
    const rescreened = before.jd_text !== jd_text ? await rescreenPipeline(pipelineId, jd_text) : 0;

    return apiResponse(
      true,
      {
        pipeline,
        rescreened
      },
      "Pipeline updated successfully",
      200
    );
  } catch (error) {
    return apiError(error);
  }
}
