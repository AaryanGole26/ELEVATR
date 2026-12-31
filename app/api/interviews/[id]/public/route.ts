import { after, NextRequest } from "next/server";
import { APIError, apiError, apiResponse, getClientIp, rateLimit } from "@/shared/api-utils";
import { loadByToken } from "@/shared/interview-access";
import { wakeInterviewService } from "@/shared/interview-service";
import { roomOpensAt } from "@/shared/interview-window";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

/** GET /api/interviews/[id]/public?token=...: what the candidate's interview page shows, and nothing more. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`interview:public:${getClientIp(request)}`, 90, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const { id } = await context.params;
    const { row, state, config, title } = await loadByToken(id, request.nextUrl.searchParams.get("token"));

    // The candidate is about to go in, so the room gets a head start on waking up.
    const opensAt = roomOpensAt(row.scheduled_at);
    if (state === "ready" || (state === "early" && opensAt && opensAt.getTime() - Date.now() < 15 * 60_000)) after(wakeInterviewService);

    return apiResponse(true, {
      state,
      interview_id: row.id,
      pipeline_title: title,
      scheduled_at: row.scheduled_at,
      opens_at: opensAt?.toISOString() ?? null,
      expires_at: row.expires_at,
      max_questions: config.maxQuestions,
      duration_minutes: config.durationMinutes,
      // Only once the room is open, so a booked candidate can't read them in advance.
      written_questions: state === "ready" ? config.questions : [],
      server_time: new Date().toISOString()
    });
  } catch (error) {
    return apiError(error);
  }
}
