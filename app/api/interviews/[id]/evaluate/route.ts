import { NextRequest } from "next/server";
import { APIError, apiError, apiResponse, parseRequestBody } from "@/shared/api-utils";
import { loadByToken } from "@/shared/interview-access";
import { evaluateAndStore, loadInterviewContext, markEvaluation } from "@/shared/interviews";

export const maxDuration = 300;

/**
 * POST /api/interviews/[id]/evaluate
 * Scores a saved interview. Called right after /result, with the same token. It returns nothing
 * about the outcome, and runs once: the "queued" to "running" step can only be won by one caller.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await parseRequestBody(request);
    const { row } = await loadByToken(id, typeof body?.callback_token === "string" ? body.callback_token : "");
    if (!row.is_used) throw new APIError(409, "This interview isn't finished.");
    if (!(await markEvaluation(id, "queued", "running"))) return apiResponse(true, undefined, "Nothing to evaluate");

    try {
      await evaluateAndStore(await loadInterviewContext(id));
    } catch (evaluationError) {
      console.error("[Evaluate] Failed:", evaluationError);
      await markEvaluation(id, "running", "failed");
    }
    return apiResponse(true, undefined, "Evaluated");
  } catch (error) {
    return apiError(error);
  }
}
