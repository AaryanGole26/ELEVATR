import { z } from "zod";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiResponse, apiError, rateLimit, parseRequestBody, getClientIp } from "@/shared/api-utils";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

const createPipelineSchema = z.object({
  job_title: z.string().min(3, "Job title must be at least 3 characters").max(100, "Job title must be less than 100 characters"),
  jd_text: z.string().min(20, "Job description must be at least 20 characters"),
  tags: z.array(z.string().min(1)).default([]),
  threshold: z.number().min(0, "Threshold must be >= 0").max(100, "Threshold must be <= 100").default(60)
});

export async function GET(request: Request) {
  try {
    // Rate limiting
    const ip = getClientIp(request);
    if (!rateLimit(`pipeline:list:${ip}`, 30, 60000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    // Authentication
    const guard = await requireRole("hr");
    if (!guard.ok) {
      throw new APIError(guard.status, guard.message);
    }

    const pipelines = await sql`
      select p.id, p.title, p.title as job_title, p.tags, p.threshold, p.is_active, p.created_at,
             jsonb_build_object(
               'candidates', count(a.id),
               'avg_score', coalesce(round(avg(a.score)), 0),
               'shortlisted', count(a.id) filter (where a.status in ('shortlisted', 'interview', 'interviewed', 'selected'))
             ) as _stats
      from pipelines p left join applications a on a.pipeline_id = p.id
      where p.hr_id = ${guard.user.id}
      group by p.id order by p.created_at desc`;

    return apiResponse(true, { pipelines });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    // Rate limiting
    const ip = getClientIp(request);
    if (!rateLimit(`pipeline:create:${ip}`, 10, 60000)) {
      throw new APIError(429, "Too many pipeline creations. Please try again later.");
    }

    // Authentication
    const guard = await requireRole("hr");
    if (!guard.ok) {
      throw new APIError(guard.status, guard.message);
    }

    // Parse and validate request body
    const body = await parseRequestBody(request);
    const parsed = createPipelineSchema.safeParse(body);

    if (!parsed.success) {
      throw new APIError(400, "Invalid pipeline data", {
        errors: parsed.error.flatten().fieldErrors
      });
    }

    const { job_title, jd_text, tags, threshold } = parsed.data;
    const [pipeline] = await sql`
      insert into pipelines (hr_id, title, jd_text, tags, threshold) values (${guard.user.id}, ${job_title}, ${jd_text}, ${tags}, ${Math.round(threshold)})
      returning id, title, title as job_title, jd_text, tags, threshold, is_active, created_at`;

    return apiResponse(
      true,
      { pipeline },
      `Pipeline "${job_title}" created successfully`,
      201
    );
  } catch (error) {
    return apiError(error);
  }
}