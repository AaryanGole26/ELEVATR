import { requireRole } from "@/shared/auth";
import { sql, transaction } from "@/shared/db";
import { analyzeResumeAgainstJd } from "@/ai/screening/resumeAnalyzer";
import { screeningDetails } from "@/shared/screening-service";
import { MAX_RESUME_BYTES, MAX_RESUME_LABEL } from "@/shared/limits";
import { extractPdfText, looksLikePdf } from "@/shared/pdf";
import { APIError, apiResponse, apiError, assertUuid, rateLimit, getClientIp } from "@/shared/api-utils";

export const runtime = "nodejs";

const MAX_FILES = 100;

/** A problem with the file itself, worded for the recruiter. */
class BadFile extends Error {}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const ip = getClientIp(request);
    if (!rateLimit(`pipeline:batch:${ip}`, 60, 60000)) {
      throw new APIError(429, "Too many batch requests. Please try again in a minute.");
    }

    const guard = await requireRole("hr");
    if (!guard.ok) {
      throw new APIError(guard.status, guard.message);
    }

    const { id: pipelineId } = await context.params;
    assertUuid(pipelineId, "Pipeline");

    const [pipeline] = await sql`select id, title, jd_text, threshold from pipelines where id = ${pipelineId} and hr_id = ${guard.user.id}`;
    if (!pipeline) throw new APIError(404, "Pipeline not found.");

    const formData = await request.formData();
    const files = formData.getAll("files").filter((item): item is File => item instanceof File);

    if (files.length === 0) {
      throw new APIError(400, "No PDF files uploaded. Please select at least one PDF resume.");
    }

    if (files.length > MAX_FILES) {
      throw new APIError(400, `Too many files. Maximum allowed is ${MAX_FILES} PDFs per batch.`);
    }

    const existing = await sql<{ email: string }>`select lower(email) as email from applications where pipeline_id = ${pipelineId} and email is not null`;
    const knownEmails = new Set(existing.map((app) => app.email));

    let created = 0;
    let shortlisted = 0;
    let screened = 0;
    const failed: Array<{ index: number; file_name: string; reason: string }> = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      try {
        if (file.size > MAX_RESUME_BYTES) {
          throw new BadFile(`Too large (${(file.size / 1024 / 1024).toFixed(1)} MB). The limit is ${MAX_RESUME_LABEL}.`);
        }

        const pdfBuffer = Buffer.from(await file.arrayBuffer());
        if (!looksLikePdf(pdfBuffer)) {
          throw new BadFile("This file is not a valid PDF.");
        }
        const resumeText = await extractPdfText(pdfBuffer);

        // Simple email extraction
        const emailMatch = resumeText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        const extractedEmail = emailMatch ? emailMatch[0].toLowerCase() : null;

        if (resumeText.length < 20) {
          throw new BadFile("No readable text. Scanned PDFs aren't supported.");
        }
        if (extractedEmail && knownEmails.has(extractedEmail)) {
          throw new BadFile(`${extractedEmail} is already in this pipeline.`);
        }

        const result = analyzeResumeAgainstJd(resumeText, pipeline.jd_text);
        const status = result.score >= pipeline.threshold ? "shortlisted" : "screened";

        await transaction(async (tx) => {
          const [resume] = await tx`insert into resumes (content, file_name) values (${resumeText}, ${file.name}) returning id`;
          await tx`insert into resume_files (resume_id, content) values (${resume.id}, ${pdfBuffer})`;
          await tx`
            insert into applications (pipeline_id, resume_id, email, score, screening, status)
            values (${pipelineId}, ${resume.id}, ${extractedEmail}, ${result.score}, ${screeningDetails(result)}, ${status})`;
        });

        if (extractedEmail) knownEmails.add(extractedEmail);
        created += 1;
        if (status === "shortlisted") {
          shortlisted += 1;
        } else {
          screened += 1;
        }
      } catch (err) {
        if (!(err instanceof BadFile)) console.error(`[Batch] ${file.name} failed:`, err);
        failed.push({ index: i + 1, file_name: file.name, reason: err instanceof BadFile ? err.message : "Could not read or save this file." });
      }
    }

    return apiResponse(
      true,
      {
        pipeline_id: pipeline.id,
        pipeline_title: pipeline.title,
        threshold: pipeline.threshold,
        total_received: files.length,
        created,
        shortlisted,
        screened,
        failed
      },
      `Processed ${created}/${files.length} resumes`,
      200
    );
  } catch (error) {
    return apiError(error);
  }
}
