import { NextRequest } from "next/server";
import { getCurrentUser } from "@/shared/auth";
import { sql } from "@/shared/db";
import { APIError, apiError, assertUuid, getClientIp, pdfResponse, rateLimit } from "@/shared/api-utils";
import { loadInterviewContext } from "@/shared/interviews";

// Per-user data: never pre-render or cache this route.
export const dynamic = "force-dynamic";

/**
 * GET /api/interviews/[id]/report?audience=hr|candidate
 * HR can open either version for their own pipelines. Candidates can only open the candidate
 * version of their own interview.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`interview:report:${getClientIp(request)}`, 30, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }

    const user = await getCurrentUser();
    if (!user) throw new APIError(401, "Please sign in to view this report.");

    const { id: interviewId } = await context.params;
    assertUuid(interviewId, "Report");

    const audience = request.nextUrl.searchParams.get("audience") === "hr" ? "hr" : "candidate";
    const interview = await loadInterviewContext(interviewId);
    const isOwningHr = user.role === "hr" && interview.pipeline.hr_id === user.id;
    const isCandidate = interview.candidate_id === user.id;
    if (!(isOwningHr || (isCandidate && audience === "candidate"))) {
      // The same response as a missing report, so report ids can't be probed.
      throw new APIError(404, "Report not found.");
    }

    const [file] = await sql<{ content: Buffer }>`select content from report_files where interview_id = ${interviewId} and audience = ${audience}`;
    if (!file) throw new APIError(404, "This report is not available yet.");
    return pdfResponse(file.content, "interview-report.pdf");
  } catch (error) {
    return apiError(error);
  }
}
