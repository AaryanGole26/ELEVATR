import { requireRole } from "@/shared/auth";
import { accountForCandidate } from "@/shared/auth-config";
import { sql } from "@/shared/db";
import { sendEmail } from "@/shared/email";
import { screeningRejectionEmail, statusUpdateEmail } from "@/shared/email-templates";
import { assertSlot, openInterview, sendInvite, type Slot } from "@/shared/interview-scheduler";
import { interviewState, readInterviewConfig, type InterviewTiming } from "@/shared/interview-window";
import { APIError, apiResponse, apiError, assertUuid, rateLimit, parseRequestBody, getClientIp } from "@/shared/api-utils";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Past these stages there is nothing to notify about here: results go out through finalization.
const AFTER_INTERVIEW = new Set(["interviewed", "selected"]);

function parseManualEmails(text: unknown): string[] {
  if (typeof text !== "string") return [];
  return text
    .split(/[\n,;]/)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => EMAIL_PATTERN.test(item));
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed))) : fallback;
}

/** The interview this candidate can already take, if any. Its slot is kept: HR may have moved it for them. */
async function currentInterview(applicationId: string, status: string) {
  const [open] = await sql`
    select id, link, scheduled_at, expires_at, started_at, cancelled_at, is_used, config
    from interviews where application_id = ${applicationId} and not is_used and cancelled_at is null`;
  if (!open) return null;
  const config = readInterviewConfig(open.config);
  if (!["early", "ready"].includes(interviewState(open as InterviewTiming, status, config.durationMinutes))) return null;
  const slot: Slot = { scheduledAt: open.scheduled_at, minutes: config.durationMinutes, questions: config.maxQuestions };
  return { id: open.id as string, link: open.link as string, slot };
}

/**
 * POST /api/pipelines/[id]/notify
 * Moves each candidate to their next stage and emails them. Safe to press repeatedly: a candidate
 * already told about their current status is skipped unless `resend` is true.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`pipeline:notify:${getClientIp(request)}`, 5, 60_000)) {
      throw new APIError(429, "Too many notification requests. Please try again later.");
    }

    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const { id: pipelineId } = await context.params;
    assertUuid(pipelineId, "Pipeline");

    const body = await parseRequestBody(request).catch(() => ({}));
    const manualEmails = parseManualEmails(body?.manual_emails_text);
    const inlineEmails: Record<string, unknown> = body?.inline_emails && typeof body.inline_emails === "object" ? body.inline_emails : {};
    const questions = clampNumber(body?.interview_questions, 8, 1, 30);
    const minutes = clampNumber(body?.interview_minutes, 20, 5, 180);
    const resend = body?.resend === true;
    const timezone = typeof body?.timezone === "string" ? body.timezone.slice(0, 64) : undefined;
    const scheduledAt = typeof body?.scheduled_at === "string" && body.scheduled_at ? body.scheduled_at : null;
    // Checked once up front, so a bad date fails the request instead of failing every candidate.
    assertSlot(scheduledAt);
    const only = Array.isArray(body?.application_ids) ? new Set(body.application_ids.map(String)) : null;

    const [pipeline] = await sql`select id, title, jd_text, threshold from pipelines where id = ${pipelineId} and hr_id = ${guard.user.id}`;
    if (!pipeline) throw new APIError(404, "Pipeline not found.");

    const applications = await sql<{
      id: string; candidate_id: string | null; resume_id: string; status: string; score: number; email: string | null; last_notified_status: string | null; resume_text: string;
    }>`
      select a.id, a.candidate_id, a.resume_id, a.status, a.score, lower(coalesce(u.email, a.email)) as email, a.last_notified_status, r.content as resume_text
      from applications a join resumes r on r.id = a.resume_id left join users u on u.id = a.candidate_id
      where a.pipeline_id = ${pipelineId} order by a.created_at`;

    let notified = 0;
    let attempted = 0;
    let interviewLinksSent = 0;
    let accountsCreated = 0;
    let skipped = 0;
    let alreadyNotified = 0;
    let unsentNoEmailService = 0;
    let manualIndex = 0;
    const failures: Array<{ application_id: string; reason: string }> = [];
    const sentTo: Array<{ application_id: string; email: string; status: string; interview_link?: string; email_sent: boolean }> = [];
    const missingEmail: string[] = [];

    for (const app of applications) {
      if (only && !only.has(app.id)) continue;
      try {
        const { status, score } = app;
        if (AFTER_INTERVIEW.has(status)) {
          skipped += 1;
          continue;
        }

        const inlineOverride = typeof inlineEmails[app.id] === "string" ? (inlineEmails[app.id] as string).trim().toLowerCase() : "";

        let email = (EMAIL_PATTERN.test(inlineOverride) ? inlineOverride : null) || app.email;

        if (!email && manualIndex < manualEmails.length) {
          email = manualEmails[manualIndex];
          manualIndex += 1;
        }

        if (!email) {
          skipped += 1;
          missingEmail.push(app.id);
          continue;
        }

        // Work out where this candidate goes next from their stage and screening score.
        let nextStatus = status;
        if (status === "screened" || status === "pending") {
          nextStatus = score >= pipeline.threshold ? "shortlisted" : "rejected";
        }
        const invite = nextStatus === "shortlisted" || nextStatus === "interview";
        const targetStatus = invite ? "interview" : nextStatus;

        if (!resend && app.last_notified_status === targetStatus) {
          alreadyNotified += 1;
          continue;
        }

        attempted += 1;

        let setPasswordLink: string | null = null;
        if (!app.candidate_id) {
          const account = await accountForCandidate(email);
          setPasswordLink = account.setPasswordLink;
          if (account.created) accountsCreated += 1;
          await sql`update applications set candidate_id = ${account.userId} where id = ${app.id}`;
          await sql`update resumes set user_id = ${account.userId} where id = ${app.resume_id} and user_id is null`;
        }

        let link: string | undefined;
        let delivered: boolean;
        if (invite) {
          const existing = await currentInterview(app.id, status);
          const slot = existing?.slot ?? { scheduledAt, minutes, questions };
          const interview = existing ?? await openInterview({
            applicationId: app.id,
            applicationStatus: targetStatus,
            jdText: pipeline.jd_text,
            resumeText: app.resume_text,
            slot
          });
          link = interview.link;
          delivered = await sendInvite({ to: email, title: pipeline.title, interview: { id: interview.id, link }, slot, timezone, setPasswordLink });
        } else {
          const message = nextStatus === "rejected" ? screeningRejectionEmail(pipeline.title) : statusUpdateEmail(pipeline.title, nextStatus);
          delivered = !(await sendEmail({ to: email, ...message })).skipped;
        }

        // Without an email service the stage still advances, and HR gets the link to share by hand.
        await sql`
          update applications set status = ${targetStatus}, email = ${email},
            last_notified_status = case when ${delivered} then ${targetStatus} else last_notified_status end,
            last_notified_at = case when ${delivered} then now() else last_notified_at end
          where id = ${app.id}`;

        if (delivered) notified += 1;
        else unsentNoEmailService += 1;
        if (delivered && invite) interviewLinksSent += 1;

        sentTo.push({ application_id: app.id, email, status: targetStatus, interview_link: link, email_sent: delivered });
      } catch (err) {
        console.error(`[Notify] Application ${app.id} failed:`, err);
        failures.push({ application_id: app.id, reason: err instanceof APIError ? err.message : "Could not process this candidate. Please try again." });
      }
    }

    return apiResponse(
      true,
      {
        pipeline_id: pipeline.id,
        total_applications: applications.length,
        attempted,
        notified,
        interview_links_sent: interviewLinksSent,
        dashboard_accounts_created: accountsCreated,
        skipped,
        already_notified: alreadyNotified,
        unsent_no_email_service: unsentNoEmailService,
        missing_email: missingEmail,
        sent_to: sentTo,
        interview_defaults: { questions, duration_minutes: minutes },
        failures
      },
      "Candidate notifications processed"
    );
  } catch (error) {
    return apiError(error);
  }
}
