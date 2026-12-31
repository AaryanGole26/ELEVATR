import { APIError, assertUuid } from "@/shared/api-utils";
import { tokensMatch } from "@/shared/interview-security";
import { interviewState, readInterviewConfig, type InterviewState, type InterviewTiming } from "@/shared/interview-window";
import { sql } from "@/shared/db";

type TokenRow = InterviewTiming & {
  id: string;
  application_id: string;
  token: string;
  link: string;
  config: unknown;
  application_status: string;
  pipeline_title: string;
};

/**
 * Loads an interview for whoever holds its link. A wrong token gets the same 404 as an unknown
 * id, so ids can't be probed.
 */
export async function loadByToken(interviewId: string, token: string | null | undefined) {
  assertUuid(interviewId, "Interview");
  const [row] = await sql<TokenRow>`
    select i.id, i.application_id, i.token, i.link, i.scheduled_at, i.expires_at, i.started_at, i.cancelled_at, i.is_used, i.config,
           a.status as application_status, p.title as pipeline_title
    from interviews i join applications a on a.id = i.application_id join pipelines p on p.id = a.pipeline_id
    where i.id = ${interviewId}`;
  if (!row || !tokensMatch(token?.trim(), row.token)) {
    throw new APIError(404, "This interview link is not valid. Please use the link from your email.");
  }

  const config = readInterviewConfig(row.config);
  return { row, config, title: row.pipeline_title, state: interviewState(row, row.application_status, config.durationMinutes) };
}

const REFUSALS: Partial<Record<InterviewState, [number, string]>> = {
  completed: [410, "This interview is finished, and the room is locked."],
  cancelled: [410, "This interview was cancelled. Please contact the hiring team."],
  expired: [410, "The time to start this interview has passed. Please contact the hiring team for a new one."],
  closed: [403, "This interview link is no longer active."],
  early: [403, "The room isn't open yet."]
};

export function assertRoomOpen(state: InterviewState) {
  const refusal = REFUSALS[state];
  if (refusal) throw new APIError(refusal[0], refusal[1], { state });
}
