import { z } from "zod";
import { getCurrentUser } from "@/shared/auth";
import { isDuplicate, sql, transaction } from "@/shared/db";
import { apiResponse, apiError, rateLimit, parseRequestBody, APIError, getClientIp } from "@/shared/api-utils";
import { analyzeResumeAgainstJd } from "@/ai/screening/resumeAnalyzer";
import { MAX_RESUME_BYTES, MAX_RESUME_LABEL } from "@/shared/limits";
import { extractPdfText, looksLikePdf } from "@/shared/pdf";
import { interviewState, readInterviewConfig, roomOpensAt, type InterviewTiming } from "@/shared/interview-window";
import { readInterviewScore, reportRoute } from "@/shared/interviews";
import { screeningDetails } from "@/shared/screening-service";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

export const runtime = "nodejs";

const textApplicationSchema = z.object({
  pipeline_id: z.string().uuid("Invalid pipeline ID"),
  resume_text: z.string().min(20, "Resume must be at least 20 characters").max(50_000, "Resume is too large")
});

export async function GET(request: Request) {
  try {
    if (!rateLimit(`application:list:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const user = await getCurrentUser();
    if (!user) throw new APIError(401, "Authentication required.");

    type InterviewRow = InterviewTiming & { id: string; link: string; config: unknown; result_json: unknown; completed_at: string | null; has_report: boolean };
    const rows = await sql<{ id: string; pipeline_id: string; status: string; score: number; created_at: string; updated_at: string; title: string; interview: InterviewRow | null }>`
      select a.id, a.pipeline_id, a.status, a.score, a.created_at, a.updated_at, p.title, to_jsonb(i) as interview
      from applications a
        join pipelines p on p.id = a.pipeline_id
        left join lateral (
          select id, link, scheduled_at, expires_at, started_at, cancelled_at, is_used, config, result_json, completed_at,
                 exists (select from report_files f where f.interview_id = interviews.id) as has_report
          from interviews where application_id = a.id and (is_used or cancelled_at is null)
          order by created_at desc limit 1
        ) i on true
      where a.candidate_id = ${user.id}
      order by a.created_at desc`;

    const normalized = rows.map(({ interview, title, updated_at, ...app }) => {
      const config = readInterviewConfig(interview?.config);
      const state = interview ? interviewState(interview, app.status, config.durationMinutes) : null;
      const usable = state === "early" || state === "ready" || state === "in_progress";
      return {
        ...app,
        pipeline: { title },
        decided_at: app.status === "selected" || app.status === "rejected" ? updated_at : null,
        interview: interview && {
          id: interview.id,
          state,
          link: usable ? interview.link : null,
          scheduled_at: interview.scheduled_at,
          opens_at: roomOpensAt(interview.scheduled_at)?.toISOString() ?? null,
          expires_at: interview.expires_at,
          duration_minutes: config.durationMinutes,
          completed_at: interview.completed_at,
          score: readInterviewScore(interview.result_json),
          report_url: interview.is_used && interview.has_report ? reportRoute(interview.id, "candidate") : null
        }
      };
    });

    return apiResponse(true, { applications: normalized }, "Applications retrieved successfully");
  } catch (error) {
    return apiError(error);
  }
}

/**
 * POST /api/applications
 * Accepts a PDF upload (multipart: pipeline_id, resume) or pasted text (JSON: pipeline_id,
 * resume_text). The file comes through the server so it can be validated before storage, and the
 * identity, score and status are always determined here, never by the caller.
 */
export async function POST(request: Request) {
  try {
    if (!rateLimit(`application:${getClientIp(request)}`, 20, 60_000)) {
      throw new APIError(429, "Too many applications submitted. Please try again later.");
    }

    const user = await getCurrentUser();
    if (!user) throw new APIError(401, "Authentication required. Please log in to apply.");
    if (user.role !== "candidate") {
      throw new APIError(403, "Only candidate accounts can apply to positions.");
    }

    let pipelineId: string;
    let resumeText = "";
    let file: { buffer: Buffer; name: string } | null = null;

    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await request.formData();
      const upload = form.get("resume");
      const parsedId = z.string().uuid().safeParse(form.get("pipeline_id"));
      if (!parsedId.success) throw new APIError(400, "Invalid pipeline ID.");
      pipelineId = parsedId.data;

      if (!(upload instanceof File) || upload.size === 0) throw new APIError(400, "Please attach your resume as a PDF.");
      if (upload.size > MAX_RESUME_BYTES) throw new APIError(413, `That file is too large. The limit is ${MAX_RESUME_LABEL}.`);

      const buffer = Buffer.from(await upload.arrayBuffer());
      if (!looksLikePdf(buffer)) throw new APIError(400, "Please upload a valid PDF file.");

      try {
        resumeText = await extractPdfText(buffer);
      } catch (pdfError) {
        console.error("PDF parsing error:", pdfError);
        throw new APIError(400, "We couldn't read that PDF. Please try a different file.");
      }
      file = { buffer, name: upload.name };
    } else {
      const parsed = textApplicationSchema.safeParse(await parseRequestBody(request));
      if (!parsed.success) {
        throw new APIError(400, parsed.error.issues[0]?.message || "Invalid application data");
      }
      pipelineId = parsed.data.pipeline_id;
      resumeText = parsed.data.resume_text;
    }

    if (resumeText.length < 20) {
      throw new APIError(400, "We couldn't find enough text in that resume. Scanned PDFs aren't supported, so please try a text-based PDF.");
    }

    const [pipeline] = await sql`select title, is_active, jd_text, threshold from pipelines where id = ${pipelineId}`;
    if (!pipeline) throw new APIError(404, "This position no longer exists.");
    if (!pipeline.is_active) throw new APIError(403, "This position is no longer accepting applications.");

    const [existing] = await sql`select id from applications where pipeline_id = ${pipelineId} and candidate_id = ${user.id}`;
    if (existing) throw new APIError(409, "You have already applied to this position.");

    const screening = analyzeResumeAgainstJd(resumeText, pipeline.jd_text);
    let application;
    try {
      application = await transaction(async (tx) => {
        const [resume] = await tx`insert into resumes (user_id, content, file_name) values (${user.id}, ${resumeText}, ${file?.name}) returning id`;
        if (file) await tx`insert into resume_files (resume_id, content) values (${resume.id}, ${file.buffer})`;
        const [created] = await tx`
          insert into applications (pipeline_id, candidate_id, resume_id, email, score, screening, status)
          values (${pipelineId}, ${user.id}, ${resume.id}, ${user.email}, ${screening.score}, ${screeningDetails(screening)},
                  ${screening.score >= pipeline.threshold ? "shortlisted" : "screened"})
          returning id, status, created_at`;
        return created;
      });
    } catch (error) {
      if (isDuplicate(error)) throw new APIError(409, "You have already applied to this position.");
      throw error;
    }

    return apiResponse(
      true,
      { application_id: application.id, status: application.status, created_at: application.created_at },
      "Application submitted successfully",
      201
    );
  } catch (error) {
    return apiError(error);
  }
}
