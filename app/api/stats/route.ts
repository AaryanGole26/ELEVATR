import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiResponse, apiError, rateLimit, getClientIp } from "@/shared/api-utils";
import { readInterviewScore } from "@/shared/interviews";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

/** GET /api/stats: the most recently active candidates across all of the recruiter's pipelines. */
export async function GET(request: Request) {
  try {
    if (!rateLimit(`stats:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const rows = await sql`
      select a.id as application_id, p.id as pipeline_id, p.title as pipeline_title, coalesce(u.email, a.email, '') as email,
             a.status, a.score, a.updated_at, i.id as interview_id, i.result_json
      from applications a
        join pipelines p on p.id = a.pipeline_id
        left join users u on u.id = a.candidate_id
        left join lateral (
          select id, result_json from interviews where application_id = a.id and is_used order by created_at desc limit 1
        ) i on true
      where p.hr_id = ${guard.user.id}
      order by a.updated_at desc limit 100`;
    const records = rows.map(({ result_json, ...row }) => ({ ...row, interview_score: readInterviewScore(result_json) }));
    return apiResponse(true, { records });
  } catch (error) {
    return apiError(error);
  }
}
