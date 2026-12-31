import { NextRequest } from "next/server";
import { APIError, apiError, apiResponse, parseRequestBody } from "@/shared/api-utils";
import { assertRoomOpen, loadByToken } from "@/shared/interview-access";
import { hasValidServiceSecret } from "@/shared/interview-security";
import { sql } from "@/shared/db";

/**
 * POST /api/interviews/[id]/start
 * Called by the interview service just before the first question. Starting happens once, so from
 * here the candidate can rejoin the same interview but never begin a new one.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!hasValidServiceSecret(request)) throw new APIError(401, "Unauthorized");
    const { id } = await context.params;
    const body = await parseRequestBody(request);
    const { state } = await loadByToken(id, typeof body?.callback_token === "string" ? body.callback_token : "");
    if (state === "in_progress") throw new APIError(409, "This interview has already started.");
    assertRoomOpen(state);

    const [started] = await sql`
      update interviews set started_at = now(), interview_status = 'in_progress'
      where id = ${id} and not is_used and started_at is null and cancelled_at is null returning started_at`;
    if (!started) throw new APIError(409, "This interview has already started.");

    return apiResponse(true, started);
  } catch (error) {
    return apiError(error);
  }
}
