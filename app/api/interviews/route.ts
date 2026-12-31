import { z } from "zod";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { openInterview, sendInvite } from "@/shared/interview-scheduler";
import { interviewState, readInterviewConfig, type InterviewTiming } from "@/shared/interview-window";
import { apiResponse, apiError, rateLimit, parseRequestBody, APIError, getClientIp } from "@/shared/api-utils";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

const scheduleSchema = z.object({
  application_id: z.string().uuid(),
  /** A booked slot, or null for a link the candidate can use any time in the next 72 hours. */
  scheduled_at: z.string().datetime({ offset: true }).nullable(),
  timezone: z.string().max(64).optional(),
  duration_minutes: z.number().int().min(5).max(180).default(20),
  max_questions: z.number().int().min(1).max(30).default(8),
  retake: z.boolean().default(false)
});

/** GET /api/interviews: the recruiter's open interviews, soonest first. */
export async function GET(request: Request) {
  try {
    if (!rateLimit(`interview:list:${getClientIp(request)}`, 60, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const rows = await sql<InterviewTiming & { id: string; config: unknown; application_id: string; status: string; email: string; pipeline_id: string; title: string }>`
      select i.id, i.scheduled_at, i.expires_at, i.started_at, i.cancelled_at, i.is_used, i.config, a.id as application_id, a.status,
             coalesce(u.email, a.email, '') as email, p.id as pipeline_id, p.title
      from interviews i
        join applications a on a.id = i.application_id
        join pipelines p on p.id = a.pipeline_id
        left join users u on u.id = a.candidate_id
      where p.hr_id = ${guard.user.id} and not i.is_used and i.cancelled_at is null
      order by coalesce(i.scheduled_at, i.expires_at) limit 500`;

    const interviews = rows
      .map((row) => {
        const { durationMinutes } = readInterviewConfig(row.config);
        return {
          id: row.id,
          state: interviewState(row, row.status, durationMinutes),
          scheduled_at: row.scheduled_at,
          expires_at: row.expires_at,
          duration_minutes: durationMinutes,
          application_id: row.application_id,
          candidate_email: row.email,
          pipeline_id: row.pipeline_id,
          pipeline_title: row.title
        };
      })
      .filter((row) => ["early", "ready", "in_progress"].includes(row.state));

    return apiResponse(true, { interviews });
  } catch (error) {
    return apiError(error);
  }
}

/** POST /api/interviews: books a candidate's interview, or moves it if they already have one. */
export async function POST(request: Request) {
  try {
    if (!rateLimit(`interview:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const parsed = scheduleSchema.safeParse(await parseRequestBody(request));
    if (!parsed.success) {
      throw new APIError(400, "Invalid request data", { errors: parsed.error.flatten().fieldErrors });
    }
    const body = parsed.data;

    const [row] = await sql`
      select a.id, a.status, coalesce(u.email, a.email) as email, p.title, p.jd_text, r.content as resume_text
      from applications a
        join pipelines p on p.id = a.pipeline_id
        join resumes r on r.id = a.resume_id
        left join users u on u.id = a.candidate_id
      where a.id = ${body.application_id} and p.hr_id = ${guard.user.id}`;
    if (!row) throw new APIError(404, "Application not found.");
    if (row.status === "selected" || row.status === "rejected") {
      throw new APIError(409, "This candidate already has a final decision. Change their stage before booking an interview.");
    }
    const { email } = row;
    if (!email) throw new APIError(400, "Add an email address for this candidate first.");

    const slot = { scheduledAt: body.scheduled_at, minutes: body.duration_minutes, questions: body.max_questions };
    const interview = await openInterview({
      applicationId: row.id,
      applicationStatus: row.status,
      jdText: row.jd_text,
      resumeText: row.resume_text,
      slot,
      retake: body.retake
    });

    let emailSent = false;
    try {
      emailSent = await sendInvite({ to: email, title: row.title, interview, slot, timezone: body.timezone });
    } catch (mailError) {
      // The booking stands. HR sees that the email failed and gets the link to share.
      console.error("[Interviews] Invite email failed:", mailError);
    }

    await sql`
      update applications set status = 'interview', email = ${email},
        last_notified_status = case when ${emailSent} then 'interview' else last_notified_status end,
        last_notified_at = case when ${emailSent} then now() else last_notified_at end
      where id = ${row.id}`;

    return apiResponse(
      true,
      { interview: { id: interview.id, interview_link: interview.link, scheduled_at: body.scheduled_at }, email_sent: emailSent },
      interview.moved ? "Interview moved" : "Interview booked",
      201
    );
  } catch (error) {
    return apiError(error);
  }
}
