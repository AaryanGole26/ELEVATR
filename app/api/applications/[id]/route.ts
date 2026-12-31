import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiResponse, apiError, assertUuid, rateLimit, parseRequestBody, getClientIp } from "@/shared/api-utils";
import { APPLICATION_STATUSES } from "@/shared/types";

const updateSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES).optional(),
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").optional()
  })
  .refine((value) => value.status || value.email, "Nothing to update.");

/** PATCH /api/applications/[id]: moves a candidate to another stage, or adds a missing email. Sends nothing. */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`updateApp:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const { id } = await context.params;
    assertUuid(id, "Application");
    const parsed = updateSchema.safeParse(await parseRequestBody(request));
    if (!parsed.success) throw new APIError(400, parsed.error.issues[0]?.message || "Invalid update");

    const [application] = await sql`
      select a.id, a.candidate_id from applications a join pipelines p on p.id = a.pipeline_id where a.id = ${id} and p.hr_id = ${guard.user.id}`;
    if (!application) throw new APIError(404, "Application not found.");
    // Someone with an account is reached at the address they signed up with.
    if (parsed.data.email && application.candidate_id) throw new APIError(409, "This candidate has an account, so their email can't be changed here.");

    const { status, email } = parsed.data;
    const [updated] = await sql`
      update applications set status = coalesce(${status}, status), email = coalesce(${email}, email) where id = ${id} returning id, status, email`;

    return apiResponse(true, updated, "Application updated");
  } catch (error) {
    return apiError(error);
  }
}
