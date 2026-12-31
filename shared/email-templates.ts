import { escapeHtml } from "@/shared/api-utils";
import { EARLY_ENTRY_MINUTES, LATE_ENTRY_MINUTES, LINK_TTL_HOURS } from "@/shared/interview-window";

/** Formats a slot in the recruiter's time zone and names the zone, since the candidate's may differ. */
export function formatSlot(scheduledAt: string, timezone?: string) {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
  };
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: timezone || "UTC" }).format(new Date(scheduledAt));
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(scheduledAt));
  }
}

/** Every candidate email goes through this layout, so user content is always escaped. */
function layout(params: { heading: string; paragraphs: string[]; cta?: { label: string; href: string }; footnote?: string }) {
  const body = params.paragraphs.map((text) => `<p style="margin:0 0 14px;line-height:1.6;color:#33463e">${text}</p>`).join("");
  const cta = params.cta
    ? `<p style="margin:22px 0"><a href="${escapeHtml(params.cta.href)}" style="display:inline-block;padding:12px 22px;background:#0b3d2e;color:#ffffff;text-decoration:none;border-radius:4px;font-weight:600">${escapeHtml(params.cta.label)}</a></p>`
    : "";
  const footnote = params.footnote
    ? `<p style="margin:18px 0 0;font-size:13px;color:#5b6d65;line-height:1.5">${params.footnote}</p>`
    : "";
  return `<div style="font-family:Segoe UI,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #cdd6d1">
  <p style="margin:0;padding:16px 28px;background:#0b3d2e;color:#ffffff;font-weight:700;font-size:15px">Elevatr</p>
  <div style="padding:28px">
  <h2 style="margin:0 0 16px;color:#10231c;font-size:22px">${escapeHtml(params.heading)}</h2>
  ${body}${cta}${footnote}
  </div>
</div>`;
}

export function interviewInviteEmail(params: {
  pipelineTitle: string;
  questions: number;
  minutes: number;
  link: string;
  scheduledAt: string | null;
  timezone?: string;
  moved?: boolean;
  setPasswordLink?: string | null;
}) {
  const title = escapeHtml(params.pipelineTitle);
  const when = params.scheduledAt ? formatSlot(params.scheduledAt, params.timezone) : null;
  const account = params.setPasswordLink
    ? `A candidate account was created for you, so you can follow your application. <a href="${escapeHtml(params.setPasswordLink)}">Set your password</a> to sign in.`
    : undefined;
  return {
    subject: params.moved && when ? `New interview time for ${params.pipelineTitle}` : `Your interview for ${params.pipelineTitle}`,
    html: layout({
      heading: params.moved && when ? "Your interview has a new time" : "You've been shortlisted",
      paragraphs: [
        params.moved && when
          ? `Your interview for <strong>${title}</strong> has moved to <strong>${escapeHtml(when)}</strong>. The link is the same as before.`
          : when
            ? `Your application for <strong>${title}</strong> has been shortlisted. Your video interview is on <strong>${escapeHtml(when)}</strong>.`
            : `Your application for <strong>${title}</strong> has been shortlisted. The next step is a video interview, which you can take whenever suits you in the next ${LINK_TTL_HOURS} hours.`,
        `An AI interviewer asks up to ${params.questions} questions, and it takes about ${params.minutes} minutes. You'll need a camera, a microphone and a quiet room. If you can't use a camera, you can answer in writing from the same link.`,
        when
          ? `The room opens ${EARLY_ENTRY_MINUTES} minutes early so you can check your camera and microphone. It closes to new arrivals ${LATE_ENTRY_MINUTES} minutes after the start time.`
          : "",
        "The link is personal to you and works for one interview. Once you finish, the room locks."
      ].filter(Boolean),
      cta: { label: when ? "Open your interview page" : "Start your interview", href: params.link },
      footnote: account
    })
  };
}

export function interviewCancelledEmail(params: { pipelineTitle: string; scheduledAt: string | null; timezone?: string }) {
  const when = params.scheduledAt ? ` on ${escapeHtml(formatSlot(params.scheduledAt, params.timezone))}` : "";
  return {
    subject: `Interview cancelled for ${params.pipelineTitle}`,
    html: layout({
      heading: "Your interview was cancelled",
      paragraphs: [
        `Your interview for <strong>${escapeHtml(params.pipelineTitle)}</strong>${when} has been cancelled, and the link no longer works.`,
        "Your application is still open. The hiring team will be in touch if they set a new time."
      ]
    })
  };
}

export function screeningRejectionEmail(pipelineTitle: string) {
  return {
    subject: `Update on your application for ${pipelineTitle}`,
    html: layout({
      heading: "Thank you for applying",
      paragraphs: [
        `We appreciate the time you put into your application for <strong>${escapeHtml(pipelineTitle)}</strong>.`,
        "After reviewing your profile against the current requirements, we won't be moving forward with your application at this time. We wish you the best in your search."
      ]
    })
  };
}

export function statusUpdateEmail(pipelineTitle: string, status: string) {
  return {
    subject: `Application update for ${pipelineTitle}`,
    html: layout({
      heading: "Your application update",
      paragraphs: [
        `Thank you for applying to <strong>${escapeHtml(pipelineTitle)}</strong>.`,
        `Your application status is currently <strong>${escapeHtml(status)}</strong>. We'll keep you informed as things progress.`
      ]
    })
  };
}

export function finalDecisionEmail(pipelineTitle: string, decision: "selected" | "rejected") {
  if (decision === "selected") {
    return {
      subject: `You've been selected for ${pipelineTitle}`,
      html: layout({
        heading: "You've been selected",
        paragraphs: [
          `Congratulations. The hiring team has selected you for <strong>${escapeHtml(pipelineTitle)}</strong>.`,
          "They will contact you soon with the next steps."
        ]
      })
    };
  }
  return {
    subject: `Update on your application for ${pipelineTitle}`,
    html: layout({
      heading: "Thank you for interviewing",
      paragraphs: [
        `Thank you for taking the time to interview for <strong>${escapeHtml(pipelineTitle)}</strong>.`,
        "Unfortunately, we won't be moving forward with your application at this time. We wish you the best in your search."
      ]
    })
  };
}

export function resetPasswordEmail(link: string) {
  return {
    subject: "Reset your Elevatr password",
    html: layout({
      heading: "Reset your password",
      paragraphs: ["Use this link to choose a new password. It works once, for the next hour."],
      cta: { label: "Choose a new password", href: link },
      footnote: "If you didn't ask for this, you can ignore this email. Your password hasn't changed."
    })
  };
}

export function confirmEmailEmail(link: string) {
  return {
    subject: "Confirm your email for Elevatr",
    html: layout({
      heading: "Confirm your email",
      paragraphs: ["Confirm this address to finish creating your Elevatr account."],
      cta: { label: "Confirm my email", href: link },
      footnote: "If you didn't create an account, you can ignore this email."
    })
  };
}
