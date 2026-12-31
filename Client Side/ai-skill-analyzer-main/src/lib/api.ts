/** Client for the resume API. The types mirror "Client Side/backend/analysis.py" and "parser.py". */

export type Matched = { name: string; required: boolean; strength: "shown" | "listed"; evidence: string };
export type Missing = { name: string; required: boolean };
export type Check = { id: string; title: string; status: "pass" | "warn" | "fail"; detail: string };

export type Analysis = {
  match: { score: number; matched: Matched[]; missing: Missing[]; years: { required: number | null; found: number | null } };
  readability: { score: number; checks: Check[] };
  /** null when the AI wasn't available, so the page can say so. */
  suggestions: {
    rewrites: Array<{ original: string; suggestion: string; why: string }>;
    gaps: Array<{ skill: string; step: string }>;
  } | null;
};

export type AgentStep = { agent: string; tool: string; ms: number; summary: string };

/** Mirrors result() in "Client Side/backend/agents.py". */
export type AgentRun = {
  score: number;
  explanation: string;
  fairness: { fair: boolean; score: number; score_without_personal_details: number; removed: string[] };
  gaps: Array<{ name: string; required: boolean; listed_only: boolean; points: number }>;
  courses: Array<{ skill: string; links: Array<{ label: string; url: string }> }>;
  interview: { questions: Array<{ topic: string; question: string; reason: string }>; written_by: string };
  review: { approved: boolean; problems: string[] };
  trace: AgentStep[];
};

export type Resume = {
  personalInfo: { name: string; email: string; phone: string; location: string; linkedin: string; github: string; website: string };
  summary: string;
  workExperience: Array<{ title: string; company: string; location: string; startDate: string; endDate: string; description: string }>;
  projects: Array<{ name: string; technologies: string; url: string; endDate: string; description: string }>;
  education: Array<{ degree: string; institution: string; startDate: string; endDate: string; gpa: string; description: string }>;
  skills: Array<{ name: string }>;
  certifications: Array<{ name: string; issuer: string; issueDate: string }>;
};

export type Template = { id: string; label: string };

// Set VITE_BACKEND_URL when deploying. The local default only applies in development.
const BASE = (import.meta.env.VITE_BACKEND_URL || (import.meta.env.DEV ? "http://127.0.0.1:8000" : "")).replace(/\/$/, "");
// Once deployed, the tools are part of the main site, so its pages are simply "/".
export const MAIN_APP = (import.meta.env.VITE_MAIN_APP_URL || (import.meta.env.DEV ? "http://localhost:3000" : "")).replace(/\/$/, "");

/** A free host puts the API to sleep when idle. Asking for it as the page opens hides most of the wait. */
export const wakeApi = () => fetch(`${BASE}/`).catch(() => undefined);

async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, init);
  } catch {
    throw new Error("We couldn't reach the resume service. Check your connection and try again.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.error === "string" ? body.error : "Something went wrong. Please try again.");
  }
  return response;
}

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function fileForm(file: File, fields: Record<string, string> = {}) {
  const form = new FormData();
  form.append("file", file);
  Object.entries(fields).forEach(([key, value]) => form.append(key, value));
  return { method: "POST", body: form };
}

export const analyzeResume = async (file: File, jobDescription: string): Promise<Analysis> =>
  (await request("/analyze-resume", fileForm(file, { job_description: jobDescription }))).json();

/** The server sends one line of JSON as each agent finishes, then the result. */
export async function runAgents(file: File, jobDescription: string, onStep: (step: AgentStep) => void): Promise<AgentRun> {
  const response = await request("/agents/run", fileForm(file, { job_description: jobDescription }));
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    const lines = (rest + (value ?? "")).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.step) onStep(event.step);
      if (event.result) return event.result;
      if (event.error) throw new Error(event.error);
    }
    if (done) throw new Error("The connection dropped before the agents finished. Please try again.");
  }
}

export const readJobLink = async (url: string): Promise<{ title: string; description: string }> =>
  (await request("/extract-job", json({ url }))).json();

export const exportReport = async (result: Analysis, title: string) => (await request("/export-pdf", json({ result, title }))).blob();

export const listTemplates = async (): Promise<Template[]> => (await (await request("/templates")).json()).templates;

export const parseResume = async (file: File): Promise<Resume> => (await (await request("/upload_resume", fileForm(file))).json()).parsed;

export const renderResume = async (template: string, data: Resume, signal?: AbortSignal) =>
  (await request("/generate_resume", { ...json({ template, data }), signal })).blob();

export const askAssistant = async (messages: Array<{ role: string; content: string }>): Promise<string> =>
  (await (await request("/chat", json({ messages }))).json()).reply;

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

/** Session storage can be blocked. Everything kept there is a convenience, so failures are ignored. */
export const session = {
  read<T>(key: string): T | null {
    try {
      return JSON.parse(window.sessionStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  },
  write(key: string, value: unknown) {
    try {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Carry on without it.
    }
  }
};
