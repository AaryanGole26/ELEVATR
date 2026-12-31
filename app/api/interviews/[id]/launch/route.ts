import { NextRequest } from "next/server";
import { z } from "zod";
import { env } from "@/shared/env";
import { APIError, apiError, apiResponse, getClientIp, parseRequestBody, rateLimit } from "@/shared/api-utils";
import { assertRoomOpen, loadByToken } from "@/shared/interview-access";
import { loadInterviewContext } from "@/shared/interviews";

export const maxDuration = 120;

// A free host puts the service to sleep when idle, and waking it takes about a minute.
const LAUNCH_TIMEOUT_MS = 90_000;

const launchSchema = z.object({ token: z.string().min(1) });

/**
 * POST /api/interviews/[id]/launch
 * Hands the interview to the interview service server-to-server, so the resume, callback URL and
 * service secret never pass through the candidate's browser. Safe to repeat: the service returns
 * the same room for the same interview, so relaunching resumes instead of starting again.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!rateLimit(`interview:launch:${getClientIp(request)}`, 20, 60_000)) {
      throw new APIError(429, "Too many requests. Please try again later.");
    }
    const { id } = await context.params;
    const parsed = launchSchema.safeParse(await parseRequestBody(request));
    if (!parsed.success) throw new APIError(400, "Missing interview token.");

    const { state, config } = await loadByToken(id, parsed.data.token);
    assertRoomOpen(state);

    if (!env.interviewServiceSecret) {
      throw new APIError(503, "The video interview service is not configured. Please use the written interview.");
    }

    const interview = await loadInterviewContext(id);
    let launchPath: unknown;
    try {
      const response = await fetch(`${env.interviewServiceUrl}/handoff-context`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Elevatr-Service-Secret": env.interviewServiceSecret },
        body: JSON.stringify({
          interview_id: id,
          job_title: interview.pipeline.title,
          job_desc: interview.pipeline.jd_text,
          resume_text: interview.resume_text,
          topics: config.focusAreas,
          max_questions: config.maxQuestions,
          time_limit_minutes: config.durationMinutes,
          callback_url: `${env.internalAppUrl}/api/interviews/${id}`,
          callback_token: parsed.data.token
        }),
        signal: AbortSignal.timeout(LAUNCH_TIMEOUT_MS)
      });
      if (!response.ok) throw new Error(`Interview service responded with ${response.status}`);
      launchPath = (await response.json()).launch_url;
      if (typeof launchPath !== "string" || !launchPath.startsWith("/")) throw new Error("Interview service returned no launch URL");
    } catch (serviceError) {
      console.error("[Launch] Interview service unavailable:", serviceError);
      throw new APIError(503, "The video interview service is unavailable right now. You can try again shortly or use the written interview.");
    }

    return apiResponse(true, { launch_url: `${env.interviewServicePublicUrl}${launchPath}` });
  } catch (error) {
    return apiError(error);
  }
}
