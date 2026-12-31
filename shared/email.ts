import { createTransport, type Transporter } from "nodemailer";
import { env } from "@/shared/env";

let transporter: Transporter | null = null;

function getTransporter() {
  transporter ??= createTransport({
    service: "gmail",
    auth: { user: env.gmailUser, pass: env.gmailAppPassword }
  });
  return transporter;
}

export function isEmailConfigured() {
  return !!env.gmailUser && !!env.gmailAppPassword;
}

export async function sendEmail(params: { to: string; subject: string; html: string; ics?: string }) {
  if (!isEmailConfigured()) {
    return { skipped: true as const, reason: "GMAIL_USER / GMAIL_APP_PASSWORD are not configured" };
  }

  try {
    const response = await getTransporter().sendMail({
      from: `Elevatr <${env.gmailUser}>`,
      to: params.to,
      subject: params.subject.replace(/[\r\n]+/g, " "),
      html: params.html,
      ...(params.ics ? { attachments: [{ filename: "interview.ics", content: params.ics, contentType: "text/calendar; charset=utf-8" }] } : {})
    });
    return { skipped: false as const, messageId: response.messageId as string };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown email transport error";
    if (/535|badcredentials|username and password not accepted/i.test(message)) {
      throw new Error("Email authentication failed. Check GMAIL_APP_PASSWORD.");
    }
    throw new Error(`Email send failed: ${message}`);
  }
}
