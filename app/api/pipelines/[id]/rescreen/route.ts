import { requireRole } from "@/shared/auth";
import { APIError, apiError, apiResponse, assertUuid, getClientIp, rateLimit } from "@/shared/api-utils";
import { rescreenPipeline } from "@/shared/screening-service";
import { sql } from "@/shared/db";

/** POST /api/pipelines/[id]/rescreen: scores every resume again with the current job description. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`pipeline:rescreen:${getClientIp(request)}`, 5, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again in a minute.");
    }
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const { id } = await context.params;
    assertUuid(id, "Pipeline");
    const [pipeline] = await sql`select jd_text from pipelines where id = ${id} and hr_id = ${guard.user.id}`;
    if (!pipeline) throw new APIError(404, "Pipeline not found.");

    return apiResponse(true, { updated: await rescreenPipeline(id, pipeline.jd_text) });
  } catch (error) {
    return apiError(error);
  }
}
