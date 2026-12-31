import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiError, apiResponse, assertUuid, getClientIp, rateLimit } from "@/shared/api-utils";
import { cancelInterview } from "@/shared/interview-scheduler";
import { interviewState, readInterviewConfig, type InterviewTiming } from "@/shared/interview-window";

/** DELETE /api/interviews/[id]: cancels an interview that hasn't started, and tells the candidate. */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`interview:cancel:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const { id } = await context.params;
    assertUuid(id, "Interview");
    const timezone = new URL(request.url).searchParams.get("timezone") || undefined;

    const [interview] = await sql`
      select i.link, i.scheduled_at, i.expires_at, i.started_at, i.cancelled_at, i.is_used, i.config, a.id as application_id, a.status,
             coalesce(u.email, a.email) as email, p.title
      from interviews i
        join applications a on a.id = i.application_id
        join pipelines p on p.id = a.pipeline_id
        left join users u on u.id = a.candidate_id
      where i.id = ${id} and p.hr_id = ${guard.user.id}`;
    if (!interview) throw new APIError(404, "Interview not found.");

    const { durationMinutes } = readInterviewConfig(interview.config);
    const state = interviewState(interview as InterviewTiming, interview.status, durationMinutes);
    if (state === "completed") throw new APIError(409, "This interview is already finished.");
    if (state === "in_progress") throw new APIError(409, "This interview is happening right now, so it can't be cancelled.");
    if (state === "cancelled") return apiResponse(true, { email_sent: false }, "Interview already cancelled");

    const { emailSent } = await cancelInterview(
      { id, link: interview.link, scheduledAt: interview.scheduled_at, minutes: durationMinutes },
      // A link that already lapsed needs no cancellation email.
      state === "expired" ? null : interview.email,
      interview.title,
      timezone
    );

    await sql`update applications set status = 'shortlisted', last_notified_status = null where id = ${interview.application_id} and status = 'interview'`;
    return apiResponse(true, { email_sent: emailSent }, "Interview cancelled");
  } catch (error) {
    return apiError(error);
  }
}
