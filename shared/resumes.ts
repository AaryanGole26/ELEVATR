import { APIError } from "@/shared/api-utils";
import { sql } from "@/shared/db";

/** Lets through only the recruiter whose pipelines this resume was sent to. Everyone else sees "not found". */
export async function assertOwnsResume(resumeId: string, hrId: string) {
  const [row] = await sql<{ owned: boolean | null }>`
    select bool_and(p.hr_id = ${hrId}) as owned from applications a join pipelines p on p.id = a.pipeline_id where a.resume_id = ${resumeId}`;
  if (!row.owned) throw new APIError(404, "Resume not found.");
}
