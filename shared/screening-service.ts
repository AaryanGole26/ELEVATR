import { analyzeResumeAgainstJd } from "@/ai/screening/resumeAnalyzer";
import { sql } from "@/shared/db";
import type { ScreeningDetails, ScreeningResult } from "@/shared/types";

/** The part of a screening worth storing with the application: why it got its score. */
export function screeningDetails(result: ScreeningResult): ScreeningDetails {
  const { feedback, matched, missing, years } = result;
  return { feedback, matched, missing, years };
}

/**
 * Scores every resume in a pipeline again, after its job description changes. Stages don't move:
 * people have already been told where they stand, so that decision stays with HR.
 */
export async function rescreenPipeline(pipelineId: string, jdText: string): Promise<number> {
  const rows = await sql<{ id: string; content: string }>`
    select a.id, r.content from applications a join resumes r on r.id = a.resume_id where a.pipeline_id = ${pipelineId}`;
  for (const { id, content } of rows) {
    const result = analyzeResumeAgainstJd(content, jdText);
    await sql`update applications set score = ${result.score}, screening = ${screeningDetails(result)} where id = ${id}`;
  }
  return rows.length;
}
