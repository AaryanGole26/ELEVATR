import { generateInterviewConfig } from "@/ai/interviewer/engine";
import { APIError } from "@/shared/api-utils";
import { interviewIcs } from "@/shared/calendar";
import { isDuplicate, sql } from "@/shared/db";
import { sendEmail } from "@/shared/email";
import { interviewCancelledEmail, interviewInviteEmail } from "@/shared/email-templates";
import { env } from "@/shared/env";
import { generateInterviewToken } from "@/shared/interview-security";
import { checkSlot, interviewState, latestStart, readInterviewConfig, type InterviewTiming } from "@/shared/interview-window";

/** Server-only. Every way of creating, moving or cancelling an interview goes through here. */

export type Slot = { scheduledAt: string | null; minutes: number; questions: number };

export function interviewLink(id: string, token: string) {
  return `${env.appUrl}/video-interview/${id}?token=${token}`;
}

export function assertSlot(scheduledAt: string | null) {
  if (!scheduledAt) return;
  const problem = checkSlot(scheduledAt);
  if (problem === "past") throw new APIError(400, "Choose a time in the future.");
  if (problem === "too_far") throw new APIError(400, "Choose a time within the next 90 days.");
  if (problem) throw new APIError(400, "Choose a valid date and time.");
}

/**
 * Gives an application one open interview at the requested slot, moving the existing one if there
 * is one. The link stays the same when a slot moves, so an earlier email keeps working.
 *
 * A finished interview is never reopened. `retake` creates a separate interview, and is only
 * passed when HR has explicitly chosen to offer one.
 */
export async function openInterview(params: {
  applicationId: string;
  applicationStatus: string;
  jdText: string;
  resumeText: string;
  slot: Slot;
  retake?: boolean;
}) {
  const { slot } = params;
  assertSlot(slot.scheduledAt);

  const rows = await sql<InterviewTiming & { id: string; token: string; link: string; config: unknown }>`
    select id, token, link, scheduled_at, expires_at, started_at, cancelled_at, is_used, config
    from interviews where application_id = ${params.applicationId} order by created_at desc`;
  const finished = rows.find((row) => row.is_used);
  const open = rows.find((row) => !row.is_used && !row.cancelled_at);
  const state = open && interviewState(open, params.applicationStatus, readInterviewConfig(open.config).durationMinutes);

  if (finished && !params.retake) {
    throw new APIError(409, "This candidate has already finished their interview. Offer a retake if they need another one.");
  }
  if (state === "in_progress") {
    throw new APIError(409, "This interview is happening right now, so it can't be changed.");
  }

  const config = generateInterviewConfig(params.jdText, params.resumeText, slot.minutes, slot.questions);
  const expiresAt = latestStart(slot.scheduledAt);

  // A started interview that never finished can't be restarted. It is closed and replaced.
  if (open?.started_at) {
    if (!params.retake) throw new APIError(409, "This candidate started their interview but didn't finish. Offer a retake to give them another one.");
    await closeRow(open.id);
  } else if (open) {
    const [moved] = await sql`
      update interviews set scheduled_at = ${slot.scheduledAt}, expires_at = ${expiresAt}, config = ${config}
      where id = ${open.id} and started_at is null and not is_used returning id`;
    if (!moved) throw new APIError(409, "This interview has just started, so it can't be changed.");
    return { id: open.id, link: open.link, moved: time(open.scheduled_at) !== time(slot.scheduledAt) };
  }

  const id = crypto.randomUUID();
  const token = generateInterviewToken();
  const link = interviewLink(id, token);
  try {
    await sql`
      insert into interviews (id, application_id, token, link, scheduled_at, expires_at, config)
      values (${id}, ${params.applicationId}, ${token}, ${link}, ${slot.scheduledAt}, ${expiresAt}, ${config})`;
  } catch (error) {
    if (isDuplicate(error)) throw new APIError(409, "This candidate already has an open interview. Refresh and try again.");
    throw error;
  }
  return { id, link, moved: false };
}

/** The same moment can be written in more than one way, so slots are compared as times. */
const time = (value: string | null) => (value ? new Date(value).getTime() : null);

async function closeRow(id: string) {
  const [closed] = await sql`
    update interviews set cancelled_at = now(), interview_status = 'cancelled' where id = ${id} and not is_used returning id`;
  if (!closed) throw new APIError(409, "This interview is already finished.");
}

export async function cancelInterview(interview: { id: string; link: string | null; scheduledAt: string | null; minutes: number }, to: string | null, title: string, timezone?: string) {
  await closeRow(interview.id);
  if (!to) return { emailSent: false };
  try {
    const result = await sendEmail({
      to,
      ...interviewCancelledEmail({ pipelineTitle: title, scheduledAt: interview.scheduledAt, timezone }),
      ics: interview.scheduledAt
        ? interviewIcs({ interviewId: interview.id, title, startsAt: interview.scheduledAt, minutes: interview.minutes, link: interview.link || env.appUrl, cancelled: true })
        : undefined
    });
    return { emailSent: !result.skipped };
  } catch (error) {
    console.error("[Interviews] Cancellation email failed:", error);
    return { emailSent: false };
  }
}

export async function sendInvite(params: {
  to: string;
  title: string;
  interview: { id: string; link: string; moved?: boolean };
  slot: Slot;
  timezone?: string;
  setPasswordLink?: string | null;
}) {
  const { slot, interview } = params;
  const result = await sendEmail({
    to: params.to,
    ...interviewInviteEmail({
      pipelineTitle: params.title,
      questions: slot.questions,
      minutes: slot.minutes,
      link: interview.link,
      scheduledAt: slot.scheduledAt,
      timezone: params.timezone,
      moved: interview.moved,
      setPasswordLink: params.setPasswordLink
    }),
    ics: slot.scheduledAt
      ? interviewIcs({ interviewId: interview.id, title: params.title, startsAt: slot.scheduledAt, minutes: slot.minutes, link: interview.link })
      : undefined
  });
  return !result.skipped;
}
