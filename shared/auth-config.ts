import { betterAuth } from "better-auth";
import { sendEmail, isEmailConfigured } from "@/shared/email";
import { confirmEmailEmail, resetPasswordEmail } from "@/shared/email-templates";
import { getPool, sql } from "@/shared/db";
import { env } from "@/shared/env";

/** Server-only. Accounts live in our own database: users, sessions, accounts and verifications. */

export const PASSWORD_LINK_SECONDS = 60 * 60;

const created = { createdAt: "created_at", updatedAt: "updated_at" };

async function sendOrExplain(to: string, message: { subject: string; html: string }, link: string) {
  const { skipped } = await sendEmail({ to, ...message });
  if (!skipped) return;
  if (process.env.NODE_ENV === "production") console.warn("[Auth] Email isn't set up, so a link couldn't be sent.");
  else console.warn(`[Auth] Email isn't set up. The link for ${to} is ${link}`);
}

function createAuth() {
  if (!env.authSecret) throw new Error("BETTER_AUTH_SECRET is missing. Add any long random string to .env.local.");
  return betterAuth({
    baseURL: env.appUrl,
    secret: env.authSecret,
    database: getPool(),
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      // Without this, anyone could register someone else's address and see their interviews.
      requireEmailVerification: isEmailConfigured(),
      resetPasswordTokenExpiresIn: PASSWORD_LINK_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => sendOrExplain(user.email, resetPasswordEmail(url), url),
      // Opening the link proves the address is theirs.
      onPasswordReset: async ({ user }) => {
        await sql`update users set email_verified = true where id = ${user.id}`;
      }
    },
    emailVerification: {
      sendOnSignUp: isEmailConfigured(),
      sendOnSignIn: isEmailConfigured(),
      autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) => sendOrExplain(user.email, confirmEmailEmail(url), url)
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", ...created },
      additionalFields: { role: { type: ["candidate", "hr"], required: true, defaultValue: "candidate", input: true } }
    },
    session: {
      modelName: "sessions",
      fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", ...created }
    },
    account: {
      modelName: "accounts",
      fields: {
        userId: "user_id", accountId: "account_id", providerId: "provider_id", accessToken: "access_token", refreshToken: "refresh_token",
        idToken: "id_token", accessTokenExpiresAt: "access_token_expires_at", refreshTokenExpiresAt: "refresh_token_expires_at", ...created
      }
    },
    verification: { modelName: "verifications", fields: { expiresAt: "expires_at", ...created } },
    // Profiles aren't editable, and this route would otherwise accept a new role.
    disabledPaths: ["/update-user", "/delete-user", "/change-email"],
    rateLimit: {
      customRules: {
        "/sign-in/email": { window: 60, max: 20 },
        "/sign-up/email": { window: 60, max: 10 },
        "/request-password-reset": { window: 60, max: 5 }
      }
    },
    advanced: { database: { generateId: "uuid" }, cookiePrefix: "elevatr" }
  });
}

let instance: ReturnType<typeof createAuth> | null = null;

/** Created on first use, so building the app doesn't need a database or a secret. */
export function getAuth() {
  return (instance ??= createAuth());
}

/**
 * Finds or creates the account behind a resume that a recruiter uploaded. If nobody has proved the
 * address is theirs yet, it also returns a one-time link to set a password, to be sent only to that address.
 */
export async function accountForCandidate(email: string) {
  const { internalAdapter, password } = await getAuth().$context;
  const existing = await internalAdapter.findUserByEmail(email);
  if (existing?.user.emailVerified) return { userId: existing.user.id, setPasswordLink: null, created: false };

  let userId = existing?.user.id;
  if (!userId) {
    const user = await internalAdapter.createUser({ email, name: email.split("@")[0], emailVerified: true, role: "candidate" }, { method: "admin" });
    userId = user.id;
    // Nobody knows this password. It only exists until they set their own.
    await internalAdapter.linkAccount({ userId, providerId: "credential", accountId: userId, password: await password.hash(crypto.randomUUID() + crypto.randomUUID()) });
  }

  const token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  await internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  });
  return {
    userId,
    setPasswordLink: `${env.appUrl}/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password")}`,
    created: !existing
  };
}
