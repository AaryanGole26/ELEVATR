/**
 * The rules for when an interview room is open. Pure functions with no server imports, so the
 * routes, the dashboards and the tests all share one definition.
 */

export const LINK_TTL_HOURS = 72;
/** A booked room opens this long before its slot, for the camera and microphone check. */
export const EARLY_ENTRY_MINUTES = 10;
/** A candidate who hasn't started this long after the slot has missed it. */
export const LATE_ENTRY_MINUTES = 15;
/** Extra time after the limit for the last answer to arrive and be saved. */
export const FINISH_GRACE_MINUTES = 5;

const MINUTE = 60_000;

export type InterviewState =
  | "early" // booked, room not open yet
  | "ready"
  | "in_progress"
  | "completed"
  | "expired" // never started in time
  | "cancelled"
  | "closed"; // the application has moved on

export type InterviewTiming = {
  is_used: boolean | null;
  scheduled_at: string | null;
  expires_at: string | null;
  started_at: string | null;
  cancelled_at: string | null;
};

export function roomOpensAt(scheduledAt: string | null): Date | null {
  return scheduledAt ? new Date(new Date(scheduledAt).getTime() - EARLY_ENTRY_MINUTES * MINUTE) : null;
}

/** The latest start time for a new link: shortly after a booked slot, or 72 hours from now. */
export function latestStart(scheduledAt: string | null, now = Date.now()): string {
  return new Date(
    scheduledAt ? new Date(scheduledAt).getTime() + LATE_ENTRY_MINUTES * MINUTE : now + LINK_TTL_HOURS * 60 * MINUTE
  ).toISOString();
}

export function interviewState(
  interview: InterviewTiming,
  applicationStatus: string | null | undefined,
  durationMinutes: number,
  now = Date.now()
): InterviewState {
  if (interview.is_used) return "completed";
  if (interview.cancelled_at) return "cancelled";
  if (applicationStatus === "rejected" || applicationStatus === "selected") return "closed";

  if (interview.started_at) {
    const deadline = new Date(interview.started_at).getTime() + (durationMinutes + FINISH_GRACE_MINUTES) * MINUTE;
    // Past the deadline the interview service submits whatever was answered. Never let it reopen.
    return now < deadline ? "in_progress" : "completed";
  }

  if (interview.expires_at && new Date(interview.expires_at).getTime() <= now) return "expired";
  const opens = roomOpensAt(interview.scheduled_at);
  return opens && now < opens.getTime() ? "early" : "ready";
}

export type SlotProblem = "invalid" | "past" | "too_far";

export function checkSlot(value: string, now = Date.now()): SlotProblem | null {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "invalid";
  if (time < now + MINUTE) return "past";
  if (time > now + 90 * 24 * 60 * MINUTE) return "too_far";
  return null;
}

export function readInterviewConfig(config: unknown) {
  const value = (config && typeof config === "object" ? config : {}) as {
    durationMinutes?: number;
    maxQuestions?: number;
    questions?: string[];
    focusAreas?: string[];
  };
  return {
    durationMinutes: value.durationMinutes ?? 20,
    maxQuestions: value.maxQuestions ?? 8,
    questions: Array.isArray(value.questions) ? value.questions : [],
    focusAreas: Array.isArray(value.focusAreas) ? value.focusAreas : []
  };
}
