import { z } from "zod";
import { getCurrentUser } from "@/shared/auth";
import { env } from "@/shared/env";
import { sql } from "@/shared/db";
import { APIError, apiError, apiResponse, getClientIp, parseRequestBody, rateLimit } from "@/shared/api-utils";

const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(30)
});

const PLATFORM_GUIDE = `Elevatr is a hiring platform.
- HR creates a pipeline (job title, description, tags, minimum score) from "New pipeline" on the HR dashboard.
- Candidates apply with a PDF resume. It is screened against the job description and given a score from 0 to 100. A score at or above the pipeline minimum is shortlisted.
- On a pipeline page, "Send updates" books an interview for shortlisted candidates, at a set time or any time within 72 hours, and sends everyone else a status update. HR can open a candidate to move or cancel their slot.
- A booked room opens 10 minutes early and closes to new arrivals 15 minutes after the start time. Each interview can be taken once: when it ends the room locks, and only HR can offer a retake.
- After the interview, an AI evaluation and a PDF report are generated. HR opens them from the candidate and records decisions with "Decide".
- Application stages: screened, shortlisted, interview, interviewed, then selected or rejected.
- Resume Tools offers a resume analyzer and a resume builder.`;

const STYLE = "Give direct, concise answers using the exact names of buttons and pages. Only state facts given here; if something is unknown, say so.";

async function candidateContext(userId: string) {
  const rows = await sql`
    select p.title, a.status, a.score, a.latest_interview_score from applications a join pipelines p on p.id = a.pipeline_id
    where a.candidate_id = ${userId} order by a.created_at desc limit 20`;
  if (!rows.length) return "This candidate has no applications yet.";
  return "This candidate's applications:\n" + rows.map((app) => {
    const interview = app.latest_interview_score === null ? "" : `, interview score ${app.latest_interview_score}`;
    return `- ${app.title}: status ${app.status}, screening score ${app.score}${interview}`;
  }).join("\n");
}

async function hrContext(userId: string) {
  const rows = await sql`
    select p.title, p.threshold, p.is_active, count(a.id)::int as applications from pipelines p left join applications a on a.pipeline_id = p.id
    where p.hr_id = ${userId} group by p.id order by p.created_at desc limit 20`;
  if (!rows.length) return "This HR user has no pipelines yet.";
  return "This HR user's pipelines:\n" + rows.map((pipeline) =>
    `- ${pipeline.title}: ${pipeline.is_active ? "open" : "closed"}, minimum score ${pipeline.threshold}, ${pipeline.applications} applications`
  ).join("\n");
}

/**
 * POST /api/chat: the Neuro assistant. Runs on the server so the provider key stays private
 * and the context comes from the signed-in user's own records, never from the browser.
 */
export async function POST(request: Request) {
  try {
    if (!rateLimit(`chat:${getClientIp(request)}`, 20, 60_000)) {
      throw new APIError(429, "You're sending messages quickly. Please wait a moment.");
    }

    const user = await getCurrentUser();
    if (!user) throw new APIError(401, "Please sign in to use the assistant.");

    const parsed = chatSchema.safeParse(await parseRequestBody(request));
    if (!parsed.success) throw new APIError(400, "Invalid message.");

    if (!env.groqApiKey) throw new APIError(503, "The assistant isn't configured yet.");

    const { role } = user;
    const personal = role === "hr" ? await hrContext(user.id) : await candidateContext(user.id);
    const systemPrompt = `You are Neuro, the assistant inside Elevatr, helping a ${role === "hr" ? "recruiter" : "candidate"}.\n\n${PLATFORM_GUIDE}\n\n${personal}\n\n${STYLE}`;

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.groqApiKey}` },
      body: JSON.stringify({
        model: env.groqModel,
        messages: [{ role: "system", content: systemPrompt }, ...parsed.data.messages],
        max_tokens: 700
      }),
      signal: AbortSignal.timeout(30_000)
    });

    if (!response.ok) {
      console.error("[Chat] Provider error:", response.status, (await response.text()).slice(0, 300));
      throw new APIError(503, "The assistant is unavailable right now. Please try again shortly.");
    }

    const payload = await response.json();
    const reply = payload?.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) {
      throw new APIError(503, "The assistant is unavailable right now. Please try again shortly.");
    }

    return apiResponse(true, { reply });
  } catch (error) {
    return apiError(error);
  }
}
