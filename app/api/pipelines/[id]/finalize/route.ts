import { z } from "zod";
import { requireRole } from "@/shared/auth";
import { sql } from "@/shared/db";
import { sendEmail } from "@/shared/email";
import { finalDecisionEmail } from "@/shared/email-templates";
import { readInterviewScore } from "@/shared/interviews";
import { APIError, apiError, apiResponse, assertUuid, parseRequestBody, rateLimit, getClientIp } from "@/shared/api-utils";

const finalizeSchema = z.object({
  mode: z.enum(["manual", "ai"]),
  selected_application_ids: z.array(z.string().uuid()).default([]),
  ai_cutoff_score: z.number().min(0).max(100).default(70),
  action: z.enum(["pass", "reject"]).default("pass")
});

/**
 * POST /api/pipelines/[id]/finalize
 * Manual mode applies the action to the chosen candidates. AI mode only considers candidates with
 * a real interview score: "pass" takes those at or above the cutoff, "reject" those below it.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`pipeline:finalize:${getClientIp(request)}`, 10, 60_000)) {
      throw new APIError(429, "Too many finalization requests. Please try again later.");
    }

    const guard = await requireRole("hr");
    if (!guard.ok) throw new APIError(guard.status, guard.message);

    const parsed = finalizeSchema.safeParse(await parseRequestBody(request));
    if (!parsed.success) {
      throw new APIError(400, "Invalid finalization payload", { errors: parsed.error.flatten().fieldErrors });
    }

    const { id: pipelineId } = await context.params;
    assertUuid(pipelineId, "Pipeline");
    const { mode, selected_application_ids: chosenIds, ai_cutoff_score: cutoff, action } = parsed.data;
    const decision = action === "pass" ? "selected" : "rejected";

    const [pipeline] = await sql`select title from pipelines where id = ${pipelineId} and hr_id = ${guard.user.id}`;
    if (!pipeline) throw new APIError(404, "Pipeline not found");

    const rows = await sql<{ id: string; status: string; email: string | null; result_json: unknown }>`
      select a.id, a.status, coalesce(u.email, a.email) as email, i.result_json
      from applications a
        left join users u on u.id = a.candidate_id
        left join lateral (
          select result_json from interviews where application_id = a.id and is_used order by created_at desc limit 1
        ) i on true
      where a.pipeline_id = ${pipelineId}`;

    const chosen = new Set(chosenIds);
    const targets = rows.filter((app) => {
      // A decision that has already been sent is not repeated.
      if (app.status === decision) return false;
      if (mode === "manual") return chosen.has(app.id);
      const score = readInterviewScore(app.result_json);
      if (score === null) return false;
      return action === "pass" ? score >= cutoff : score < cutoff;
    });

    const selectedIds = targets.map((app) => app.id);
    await sql`update applications set status = ${decision} where id = any(${selectedIds}::uuid[])`;

    let emailsSent = 0;
    let skipped = 0;
    const failures: Array<{ application_id: string; reason: string }> = [];

    for (const app of targets) {
      try {
        const { email } = app;
        if (!email) {
          skipped += 1;
          continue;
        }

        const result = await sendEmail({ to: email, ...finalDecisionEmail(pipeline.title, decision) });
        if (result.skipped) {
          skipped += 1;
          continue;
        }

        emailsSent += 1;
        await sql`update applications set last_notified_status = ${decision}, last_notified_at = now() where id = ${app.id}`;
      } catch (error) {
        console.error(`[Finalize] Email for ${app.id} failed:`, error);
        failures.push({ application_id: app.id, reason: "The decision was saved, but the email could not be sent." });
      }
    }

    return apiResponse(
      true,
      {
        mode,
        decision,
        selected_count: selectedIds.length,
        selected_ids: selectedIds,
        emails_sent: emailsSent,
        skipped,
        ai_cutoff_score: mode === "ai" ? cutoff : undefined,
        failures
      },
      "Candidate finalization completed"
    );
  } catch (error) {
    return apiError(error);
  }
}
