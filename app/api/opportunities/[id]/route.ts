import { NextRequest } from "next/server";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiResponse, apiError, assertUuid, rateLimit, getClientIp } from "@/shared/api-utils";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

/** GET /api/opportunities/[id]: what the apply page needs. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`opportunity:${getClientIp(request)}`, 60, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const guard = await requireRole("candidate");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const { id } = await context.params;
    assertUuid(id, "Position");

    const [opportunity] = await sql`
      select id, title, jd_text, tags, is_active,
             exists (select from applications where pipeline_id = p.id and candidate_id = ${guard.user.id}) as applied
      from pipelines p where id = ${id}`;
    if (!opportunity) throw new APIError(404, "This position no longer exists.");

    return apiResponse(true, { opportunity });
  } catch (error) {
    return apiError(error);
  }
}
