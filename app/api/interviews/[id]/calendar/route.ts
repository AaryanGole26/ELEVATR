import { NextRequest } from "next/server";
import { APIError, apiError, getClientIp, rateLimit } from "@/shared/api-utils";
import { interviewIcs } from "@/shared/calendar";
import { env } from "@/shared/env";
import { loadByToken } from "@/shared/interview-access";

export const dynamic = "force-dynamic";

/** GET /api/interviews/[id]/calendar?token=...: the booked slot as a calendar file. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`interview:calendar:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const { id } = await context.params;
    const { row, state, config, title } = await loadByToken(id, request.nextUrl.searchParams.get("token"));
    if (!row.scheduled_at || !["early", "ready"].includes(state)) throw new APIError(404, "This interview has no upcoming slot.");

    return new Response(
      interviewIcs({ interviewId: id, title, startsAt: row.scheduled_at, minutes: config.durationMinutes, link: row.link || env.appUrl }),
      { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="interview.ics"' } }
    );
  } catch (error) {
    return apiError(error);
  }
}
