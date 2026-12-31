import { NextRequest } from "next/server";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiResponse, apiError, rateLimit, getClientIp } from "@/shared/api-utils";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    if (!rateLimit(`opportunities:${getClientIp(request)}`, 40, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const guard = await requireRole("candidate");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    // Closed positions stay visible only to candidates who already applied to them.
    const opportunities = await sql`
      select p.id, p.title, p.tags, p.is_active, p.created_at,
             a.id is not null as applied, a.id as application_id, a.status as application_status, a.created_at as applied_at
      from pipelines p left join applications a on a.pipeline_id = p.id and a.candidate_id = ${guard.user.id}
      where p.is_active or a.id is not null
      order by p.created_at desc`;

    return apiResponse(true, { opportunities }, `Loaded ${opportunities.length} opportunities`);
  } catch (error) {
    return apiError(error);
  }
}
