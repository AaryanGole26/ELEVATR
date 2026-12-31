import { NextRequest } from "next/server";
import { requireRole } from "@/shared/auth";
import { APIError, apiError, apiResponse, assertUuid, getClientIp, rateLimit } from "@/shared/api-utils";
import { sql } from "@/shared/db";
import { assertOwnsResume } from "@/shared/resumes";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

/** GET /api/resumes/[id]: a candidate's resume, for the recruiter they applied to. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`resume:view:${getClientIp(request)}`, 60, 60_000)) throw new APIError(429, "Too many requests. Please try again later.");
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);
    const { id } = await context.params;
    assertUuid(id, "Resume");
    await assertOwnsResume(id, guard.user.id);

    const [resume] = await sql`
      select id, file_name, content, created_at,
             case when exists (select from resume_files where resume_id = r.id) then '/api/resumes/' || id || '/file' end as view_url
      from resumes r where id = ${id}`;
    return apiResponse(true, { resume });
  } catch (error) {
    return apiError(error);
  }
}

/** DELETE /api/resumes/[id]: removes the resume and, with it, the application, interviews and every file. */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`resume:delete:${getClientIp(request)}`, 30, 60_000)) throw new APIError(429, "Too many requests. Please try again later.");
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);
    const { id } = await context.params;
    assertUuid(id, "Resume");
    await assertOwnsResume(id, guard.user.id);

    await sql`delete from resumes where id = ${id}`;
    return apiResponse(true, { resume_id: id }, "Resume deleted");
  } catch (error) {
    return apiError(error);
  }
}
