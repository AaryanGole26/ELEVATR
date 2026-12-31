import { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/shared/db";
import { APIError, apiError, apiResponse, getClientIp, parseRequestBody, rateLimit } from "@/shared/api-utils";
import { assertRoomOpen, loadByToken } from "@/shared/interview-access";
import { hasValidServiceSecret } from "@/shared/interview-security";
import type { TranscriptTurn } from "@/shared/types";

const MAX_TRANSCRIPT_CHARS = 100_000;

const serviceSchema = z.object({
  callback_token: z.string().min(1),
  turns: z.array(z.object({ role: z.enum(["interviewer", "candidate"]), text: z.string().max(20_000) })).max(200),
  questions_answered: z.number().int().min(0).max(100),
  max_questions: z.number().int().min(0).max(100),
  active_interview_seconds: z.number().int().min(0),
  proctor_violations: z.number().int().min(0),
  proctor_events: z.array(z.object({ kind: z.string().max(40), at_seconds: z.number().int().min(0) })).max(200),
  completion_reason: z.string().max(500)
});

const writtenSchema = z.object({
  callback_token: z.string().min(1),
  answers: z.array(z.string().trim().max(8000, "One of your answers is too long.")).min(1).max(10)
});

/**
 * POST /api/interviews/[id]/result
 * Saves a finished interview and locks it. Two callers are allowed:
 *  - the interview service, authenticated by the shared secret, with the transcript it recorded
 *  - a candidate using the written interview, authenticated by their link token
 * Scoring happens afterwards in /evaluate, so nobody waits on the AI to know they're done.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const fromService = hasValidServiceSecret(request);
    // Every video interview reports from the service's single address, so only browsers are limited.
    if (!fromService && !rateLimit(`interview:result:${getClientIp(request)}`, 10, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const { id } = await context.params;
    const body = await parseRequestBody(request);
    const { row, state, config } = await loadByToken(id, typeof body?.callback_token === "string" ? body.callback_token : "");
    if (row.is_used) throw new APIError(409, "This interview has already been submitted.");

    let base: Record<string, unknown>;
    let turns: TranscriptTurn[];

    if (fromService) {
      const parsed = serviceSchema.safeParse(body);
      if (!parsed.success) throw new APIError(400, "Invalid interview submission");
      // Once started, the result is accepted however late it arrives: the link's expiry limits
      // starting, and an outage must not cost the candidate their answers.
      if (!row.started_at) throw new APIError(409, "This interview hasn't started.");
      if (row.cancelled_at) throw new APIError(410, "This interview was cancelled.");
      const { callback_token: _token, turns: sent, ...details } = parsed.data;
      base = { submission_type: "video", ...details };
      turns = sent;
    } else {
      if (state === "in_progress") throw new APIError(409, "You've already started the video interview, so please finish it there.");
      assertRoomOpen(state);
      const parsed = writtenSchema.safeParse(body);
      if (!parsed.success) throw new APIError(400, parsed.error.issues[0]?.message || "Invalid interview submission");
      const { answers } = parsed.data;
      if (answers.join("").length < 40) throw new APIError(400, "Please write a little more before you submit.");
      // Questions come from the saved interview. Only the answers are the candidate's.
      const questions = config.questions.length ? config.questions : ["Tell us about your most relevant experience for this role."];
      turns = questions.flatMap((question, index): TranscriptTurn[] => [
        { role: "interviewer", text: question },
        ...(answers[index] ? [{ role: "candidate" as const, text: answers[index] }] : [])
      ]);
      base = {
        submission_type: "written",
        completion_reason: "Submitted through the written interview",
        questions_answered: questions.filter((_, index) => answers[index]).length,
        max_questions: questions.length
      };
    }
    if (JSON.stringify(turns).length > MAX_TRANSCRIPT_CHARS) throw new APIError(413, "This interview is too long to save.");

    // One atomic claim: a second submission loses the race, and from here the database locks the row.
    const [claimed] = await sql`
      update interviews set is_used = true, interview_status = 'completed', completed_at = now(), started_at = coalesce(started_at, now()),
        result_json = ${{ ...base, transcript: turns, evaluation_status: "queued" }}
      where id = ${id} and not is_used returning id`;
    if (!claimed) throw new APIError(409, "This interview has already been submitted.");

    // A candidate who already has a final decision keeps it.
    await sql`update applications set status = 'interviewed' where id = ${row.application_id} and status not in ('selected', 'rejected')`;

    return apiResponse(true, { evaluation_status: "queued" }, "Interview saved");
  } catch (error) {
    return apiError(error);
  }
}
