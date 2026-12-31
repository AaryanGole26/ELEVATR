import { createAuthClient } from 'better-auth/react';
import { inferAdditionalFields } from 'better-auth/client/plugins';

/** The browser's side of sign-in. It talks to /api/auth on this site. */
export const authClient = createAuthClient({
  plugins: [inferAdditionalFields({ user: { role: { type: ['candidate', 'hr'], required: true } } })]
});

type AuthError = { message?: string; status?: number; code?: string };

export function authErrorText(error: AuthError): string {
  if (error.status === 429) return 'Too many attempts. Please wait a minute and try again.';
  switch (error.code) {
    case 'INVALID_EMAIL_OR_PASSWORD': return 'Invalid email or password.';
    case 'EMAIL_NOT_VERIFIED': return 'Please confirm your email address first. We just sent you a new link.';
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL': return 'An account with this email already exists. Try signing in instead.';
    case 'INVALID_EMAIL': return 'Enter a valid email address.';
    case 'INVALID_TOKEN': return 'This link has expired. Request a new one.';
  }
  return 'We could not reach the sign-in service. Check your connection and try again.';
}
