import { env } from "@/shared/env";

let lastWake = 0;

/**
 * Nudges the interview service, which a free host puts to sleep when nobody uses it. Besides
 * loading faster, a sleeping service can't hand in an interview whose candidate walked away.
 */
export async function wakeInterviewService() {
  if (Date.now() - lastWake < 60_000) return;
  lastWake = Date.now();
  await fetch(`${env.interviewServiceUrl}/health`, { signal: AbortSignal.timeout(90_000) }).catch(() => undefined);
}
