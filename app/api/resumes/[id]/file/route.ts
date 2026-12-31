import { NextRequest } from "next/server";
import { requireRole } from "@/shared/auth";
import { APIError, apiError, assertUuid, getClientIp, pdfResponse, rateLimit } from "@/shared/api-utils";
import { sql } from "@/shared/db";
import { assertOwnsResume } from "@/shared/resumes";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

/** GET /api/resumes/[id]/file: the PDF itself. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`resume:file:${getClientIp(request)}`, 60, 60_000)) throw new APIError(429, "Too many requests. Please try again later.");
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);
    const { id } = await context.params;
    assertUuid(id, "Resume");
    await assertOwnsResume(id, guard.user.id);

    const [file] = await sql<{ content: Buffer; file_name: string | null }>`
      select f.content, r.file_name from resume_files f join resumes r on r.id = f.resume_id where f.resume_id = ${id}`;
    if (!file) throw new APIError(404, "Only the text was saved for this resume.");
    return pdfResponse(file.content, file.file_name || "resume.pdf");
  } catch (error) {
    return apiError(error);
  }
}
