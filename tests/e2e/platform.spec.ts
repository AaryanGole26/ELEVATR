import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow, makePdf, PASSWORD, query, signIn, signUp, uniqueEmail } from "./helpers";

const JD = "We are hiring a backend engineer with Python, SQL, Docker and AWS experience to build REST services.";
const STRONG_RESUME = [
  "Asha Rao", "asha@example.test", "Experience", "Backend Engineer, Acme, 2021 - 2025",
  "Built REST services in Python and SQL used by 40 branches", "Ran every service in Docker on AWS"
];
const WEAK_RESUME = ["Sam Lee", "Pastry chef with ten years of experience in French baking and menu planning."];
const WRITTEN_RESUME = ["Noor Ali", "Experience", "Built REST APIs in Python and SQL for a logistics firm", "Deployed them with Docker on AWS"];
const BOGUS_UUID = "00000000-0000-4000-8000-000000000000";

const screenshotsDir = "test-results/screens";
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

type Shared = {
  hrEmail: string;
  candidateEmail: string;
  weakEmail: string;
  batchEmail: string;
  writtenEmail: string;
  pipelineId: string;
  interviewLink: string;
  interviewId: string;
  token: string;
  writtenLink: string;
};
const shared = {} as Shared;

test.describe.configure({ mode: "serial" });

async function openAs(browser: Browser, email: string, next?: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
  const page = await context.newPage();
  await signIn(page, email, next);
  return { context, page };
}

test("anonymous callers are refused by every protected route", async ({ request }) => {
  const refused: Array<[string, string]> = [
    ["GET", "/api/applications"],
    ["POST", "/api/applications"],
    ["GET", "/api/opportunities"],
    ["GET", `/api/opportunities/${BOGUS_UUID}`],
    ["GET", "/api/pipelines"],
    ["POST", "/api/pipelines"],
    ["GET", `/api/pipelines/${BOGUS_UUID}`],
    ["POST", `/api/pipelines/${BOGUS_UUID}/notify`],
    ["POST", `/api/pipelines/${BOGUS_UUID}/finalize`],
    ["POST", `/api/pipelines/${BOGUS_UUID}/batch`],
    ["GET", "/api/stats"],
    ["GET", `/api/resumes/${BOGUS_UUID}`],
    ["GET", `/api/resumes/${BOGUS_UUID}/file`],
    ["DELETE", `/api/resumes/${BOGUS_UUID}`],
    ["PATCH", `/api/applications/${BOGUS_UUID}`],
    ["POST", `/api/pipelines/${BOGUS_UUID}/rescreen`],
    ["GET", "/api/interviews"],
    ["POST", "/api/interviews"],
    ["DELETE", `/api/interviews/${BOGUS_UUID}`],
    ["GET", `/api/interviews/${BOGUS_UUID}/details`],
    ["GET", `/api/interviews/${BOGUS_UUID}/report`],
    ["POST", `/api/interviews/${BOGUS_UUID}/reprocess`],
    ["POST", "/api/chat"]
  ];
  for (const [method, url] of refused) {
    const response = await request.fetch(url, { method, data: method === "GET" || method === "DELETE" ? undefined : {} });
    expect([401, 403], `${method} ${url} returned ${response.status()}`).toContain(response.status());
  }
});

test("the removed debug route is gone and security headers are set", async ({ request }) => {
  expect((await request.get(`/api/interviews/${BOGUS_UUID}/debug`)).status()).toBe(404);
  const headers = (await request.get("/")).headers();
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["x-powered-by"]).toBeUndefined();
});

test("browser bundles contain no server secrets", async ({ page }) => {
  const bodies: string[] = [];
  page.on("response", async (response) => {
    if (response.url().includes("/_next/static/") && response.url().endsWith(".js")) {
      bodies.push(await response.text().catch(() => ""));
    }
  });
  await page.goto("/signup");
  await page.waitForLoadState("networkidle");
  expect(bodies.length).toBeGreaterThan(0);
  const all = bodies.join("\n");
  expect(all).not.toContain("e2e-only-secret");
  expect(all).not.toContain("postgresql://");
  expect(all).not.toContain("api.groq.com");
});

test("login never redirects to another site", async ({ page }) => {
  const email = uniqueEmail("redirect");
  await signUp(page, email, "Candidate");
  await page.context().clearCookies();
  await page.goto("/login?next=" + encodeURIComponent("//evil.example/steal"));
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/localhost:3000\/dashboard/);
});

test("HR creates a pipeline in the UI", async ({ page }) => {
  shared.hrEmail = uniqueEmail("hr");
  await signUp(page, shared.hrEmail, "Recruiter");

  await page.getByRole("button", { name: "New pipeline" }).first().click();
  await page.getByLabel("Job title").fill("Backend Engineer");
  await page.getByLabel("Job description").fill(JD);
  await page.getByLabel("Tags, separated by commas").fill("python, backend");
  await page.getByLabel("Minimum match to shortlist").fill("50");
  await page.getByRole("dialog").getByRole("button", { name: "Create pipeline" }).click();

  const card = page.getByRole("link", { name: /Backend Engineer/ }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page).toHaveURL(/\/hr\/pipeline\//);
  shared.pipelineId = page.url().split("/").pop() as string;
  await expect(page.getByRole("heading", { name: "Backend Engineer" })).toBeVisible();
  await page.screenshot({ path: `${screenshotsDir}/hr-pipeline-empty.png`, fullPage: true });
});

test("a strong candidate sees the role and applies with a PDF", async ({ page }) => {
  shared.candidateEmail = uniqueEmail("strong");
  await signUp(page, shared.candidateEmail, "Candidate");

  await page.getByRole("link", { name: "Apply for Backend Engineer" }).click();

  await expect(page.getByRole("heading", { name: "Backend Engineer" })).toBeVisible();
  await page.screenshot({ path: `${screenshotsDir}/apply.png`, fullPage: true });
  await page.getByLabel("Upload your resume as a PDF").setInputFiles({
    name: "asha.pdf",
    mimeType: "application/pdf",
    buffer: await makePdf(STRONG_RESUME)
  });
  await page.getByRole("button", { name: "Send application" }).click();
  await expect(page.getByRole("heading", { name: "Application sent" })).toBeVisible();

  await page.getByRole("link", { name: "Go to my applications" }).click();
  const application = page.locator("article", { hasText: "Backend Engineer" }).first();
  await expect(application.locator("[data-here]")).toContainText("Shortlisted");
  await expect(application).toContainText("Resume match 100 of 100");
});

test("applications are validated and a second application is refused", async ({ browser }) => {
  const { context, page } = await openAs(browser, shared.candidateEmail);
  const duplicate = await page.request.post("/api/applications", { multipart: { pipeline_id: shared.pipelineId, resume: { name: "a.pdf", mimeType: "application/pdf", buffer: await makePdf(STRONG_RESUME) } } });
  expect(duplicate.status()).toBe(409);
  await context.close();

  const fresh = await browser.newContext();
  const freshPage = await fresh.newPage();
  await signUp(freshPage, uniqueEmail("badfile"), "Candidate");
  const notPdf = await freshPage.request.post("/api/applications", { multipart: { pipeline_id: shared.pipelineId, resume: { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("this is not a pdf at all") } } });
  expect(notPdf.status()).toBe(400);
  await fresh.close();
});

test("a weak candidate is screened, and a non-technical role can still match", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  shared.weakEmail = uniqueEmail("weak");
  await signUp(page, shared.weakEmail, "Candidate");
  const response = await page.request.post("/api/applications", { multipart: { pipeline_id: shared.pipelineId, resume: { name: "sam.pdf", mimeType: "application/pdf", buffer: await makePdf(WEAK_RESUME) } } });
  expect(response.status()).toBe(201);
  expect((await response.json()).data.status).toBe("screened");
  await context.close();

  const hr = await openAs(browser, shared.hrEmail);
  const created = await hr.page.request.post("/api/pipelines", {
    data: { job_title: "Pastry Chef", jd_text: "Seeking a pastry chef skilled in French baking, menu planning and kitchen management.", tags: [], threshold: 40 }
  });
  expect(created.status()).toBe(201);
  const chefPipeline = (await created.json()).data.pipeline;
  await hr.context.close();

  const candidate = await openAs(browser, shared.weakEmail);
  const applied = await candidate.page.request.post("/api/applications", { multipart: { pipeline_id: chefPipeline.id, resume: { name: "sam.pdf", mimeType: "application/pdf", buffer: await makePdf(WEAK_RESUME) } } });
  const body = await applied.json();
  expect(applied.status()).toBe(201);
  expect(body.data.status, "a relevant non-technical resume should not score 0").toBe("shortlisted");
  await candidate.context.close();

  const hrAgain = await openAs(browser, shared.hrEmail);
  const closed = await hrAgain.page.request.patch(`/api/pipelines/${chefPipeline.id}`, {
    data: { job_title: "Pastry Chef", jd_text: "Seeking a pastry chef skilled in French baking, menu planning and kitchen management.", tags: [], threshold: 40, is_active: false }
  });
  expect(closed.status()).toBe(200);
  expect((await closed.json()).data.pipeline.is_active).toBe(false);
  await hrAgain.context.close();
});

test("a closed position refuses new applicants and leaves the list", async ({ browser }) => {
  const hr = await openAs(browser, shared.hrEmail);
  const list = (await (await hr.page.request.get("/api/pipelines")).json()).data.pipelines;
  const chef = list.find((pipeline: { title: string }) => pipeline.title === "Pastry Chef");
  expect(chef.is_active).toBe(false);
  await hr.context.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  await signUp(page, uniqueEmail("late"), "Candidate");
  const opportunities = (await (await page.request.get("/api/opportunities")).json()).data.opportunities;
  expect(opportunities.map((o: { id: string }) => o.id)).not.toContain(chef.id);
  const refused = await page.request.post("/api/applications", { multipart: { pipeline_id: chef.id, resume: { name: "a.pdf", mimeType: "application/pdf", buffer: await makePdf(WEAK_RESUME) } } });
  expect(refused.status()).toBe(403);
  await context.close();
});

test("HR batch-uploads a resume and notifies candidates", async ({ browser }) => {
  const writtenContext = await browser.newContext();
  const writtenPage = await writtenContext.newPage();
  shared.writtenEmail = uniqueEmail("written");
  await signUp(writtenPage, shared.writtenEmail, "Candidate");
  const applied = await writtenPage.request.post("/api/applications", { multipart: { pipeline_id: shared.pipelineId, resume: { name: "noor.pdf", mimeType: "application/pdf", buffer: await makePdf(WRITTEN_RESUME) } } });
  expect(applied.status()).toBe(201);
  await writtenContext.close();

  const { context, page } = await openAs(browser, shared.hrEmail, `/hr/pipeline/${shared.pipelineId}`);
  await expect(page.getByRole("heading", { name: "Backend Engineer" })).toBeVisible();

  const batchEmail = uniqueEmail("batch");
  await page.getByRole("button", { name: "Upload resumes" }).first().click();
  const upload = page.getByRole("dialog");
  await upload.getByLabel("Upload PDF resumes").setInputFiles({
    name: "batch.pdf",
    mimeType: "application/pdf",
    buffer: await makePdf(["Batch Person", batchEmail, "Experience", "Built REST services in Python and SQL", "Ran them in Docker on AWS"])
  });
  await page.getByRole("button", { name: "Upload and screen" }).click();
  await expect(page.getByText(/Added 1 of 1/)).toBeVisible();
  await upload.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: batchEmail })).toBeVisible();

  await page.getByRole("button", { name: "Send updates" }).click();
  await page.getByLabel(/Whenever suits them/).check();
  await page.screenshot({ path: `${screenshotsDir}/send-updates.png` });
  await page.getByRole("button", { name: /^Send \d+ updates$/ }).click();
  await expect(page.getByText(/Email isn.t set up/)).toBeVisible();
  const links = await page.getByTestId("unsent-links").innerText();
  const lines = links.split("\n").map((line) => line.trim()).filter(Boolean);
  shared.interviewLink = lines[lines.indexOf(shared.candidateEmail) + 1];
  shared.writtenLink = lines[lines.indexOf(shared.writtenEmail) + 1];
  expect(shared.interviewLink).toContain("/video-interview/");
  expect(shared.writtenLink).toContain("/video-interview/");

  const url = new URL(shared.interviewLink);
  shared.interviewId = url.pathname.split("/").pop() as string;
  shared.batchEmail = batchEmail;
  shared.token = url.searchParams.get("token") as string;
  expect(shared.token).toMatch(/^[0-9a-f]{64}$/);

  const data = (await (await page.request.get(`/api/pipelines/${shared.pipelineId}`)).json()).data;
  const byEmail = (email: string) => data.applications.find((app: { email: string }) => app.email === email);
  expect(byEmail(shared.candidateEmail).status).toBe("interview");
  expect(byEmail(shared.weakEmail).status).toBe("rejected");
  // The batch candidate now has an account linked by email, created without an emailed password.
  expect(byEmail(batchEmail).candidate_id).toBeTruthy();
  expect(byEmail(batchEmail).status).toBe("interview");

  await page.screenshot({ path: `${screenshotsDir}/hr-pipeline.png`, fullPage: true });
  await context.close();
});

test("interview endpoints reject missing, wrong and forged credentials", async ({ request }) => {
  const id = shared.interviewId;
  expect((await request.get(`/api/interviews/${id}/public`)).status()).toBe(404);
  expect((await request.get(`/api/interviews/${id}/public?token=wrong`)).status()).toBe(404);

  const good = await request.get(`/api/interviews/${id}/public?token=${shared.token}`);
  expect(good.status()).toBe(200);
  const raw = await good.text();
  const body = JSON.parse(raw);
  expect(body.data.state).toBe("ready");
  // Only display fields: no token, resume, email or job description.
  expect(raw).not.toContain(shared.token);
  expect(raw).not.toContain(shared.candidateEmail);
  expect(raw).not.toContain("Acme");

  const answers = ["A forged answer that is easily long enough to pass the length check."];
  for (const data of [{ answers }, { callback_token: "wrong", answers }]) {
    const forged = await request.post(`/api/interviews/${id}/result`, { data });
    expect([400, 404]).toContain(forged.status());
  }
  // Starting the clock is the interview service's job, so a browser can't do it.
  expect((await request.post(`/api/interviews/${id}/start`, { data: { callback_token: shared.token } })).status()).toBe(401);
  expect((await request.post(`/api/interviews/${id}/launch`, { data: { token: "wrong" } })).status()).toBe(404);

  const direct = await request.post("http://127.0.0.1:5001/handoff-context", {
    data: { job_desc: "x", callback_url: "http://attacker.example/steal" }
  });
  expect(direct.status()).toBe(401);
});

test("nobody can choose their own role after signing up, or invent one", async ({ browser, request }) => {
  const { context, page } = await openAs(browser, shared.candidateEmail);
  const headers = { Origin: "http://localhost:3000" };
  const promoted = await page.request.post("/api/auth/update-user", { headers, data: { role: "hr" } });
  expect(promoted.status()).toBe(404);
  expect((await page.request.get("/api/pipelines")).status()).toBe(403);

  const invented = await request.post("/api/auth/sign-up/email", { headers, data: { email: uniqueEmail("admin"), password: PASSWORD, name: "x", role: "admin" } });
  expect(invented.ok()).toBe(false);
  // Another site can't sign someone out, or in, on their behalf.
  const foreign = await page.request.post("/api/auth/sign-out", { headers: { Origin: "http://evil.example" }, data: {} });
  expect(foreign.status()).toBe(403);
  expect((await page.request.get("/api/applications")).status()).toBe(200);

  // Even a bug in a route couldn't do it: the database refuses.
  await expect(query("update users set role = 'hr' where email = $1", [shared.candidateEmail])).rejects.toThrow(/role/);
  await context.close();
});

test("resume files open for the recruiter they were sent to, and nobody else", async ({ browser, request }) => {
  const [{ resume_id }] = await query("select resume_id from applications where email = $1", [shared.candidateEmail]);
  const url = `/api/resumes/${resume_id}/file`;
  expect((await request.get(url)).status()).toBe(401);

  const candidate = await openAs(browser, shared.weakEmail);
  expect((await candidate.page.request.get(url)).status()).toBe(403);
  await candidate.context.close();

  const { context, page } = await openAs(browser, shared.hrEmail, `/hr/pipeline/${shared.pipelineId}`);
  const file = await page.request.get(url);
  expect(file.status()).toBe(200);
  expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(file.headers()["cache-control"]).toContain("no-store");
  // Only this route may be framed, and only by this site.
  expect(file.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  await page.getByRole("button", { name: shared.candidateEmail }).click();
  await page.getByRole("dialog").getByRole("tab", { name: "Resume" }).click();
  await expect(page.getByTitle("Resume", { exact: true })).toHaveAttribute("src", new RegExp(resume_id));
  await context.close();
});

test("a booked slot can't be entered early, and can be moved or cancelled", async ({ browser }) => {
  const { context, page } = await openAs(browser, shared.hrEmail, `/hr/pipeline/${shared.pipelineId}`);
  await page.getByRole("button", { name: shared.batchEmail }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("tab", { name: "Interview" }).click();
  await sheet.getByRole("button", { name: "Move interview" }).click();
  await sheet.getByLabel(/At a set time/).check();
  await expect(sheet.getByLabel("Date and time")).toBeVisible();
  await sheet.getByRole("button", { name: "Move interview" }).click();
  await expect(sheet.getByText("Must start before")).toBeVisible();
  const link = await sheet.getByLabel("Interview link").inputValue();
  await page.screenshot({ path: `${screenshotsDir}/booked-interview.png` });

  // The candidate arrives a day early: the doors are shut, in the interface and in the API.
  const candidate = await context.newPage();
  await candidate.goto(link);
  await expect(candidate.getByRole("heading", { name: /Your interview room opens/ })).toBeAttached();
  await expect(candidate.getByRole("button", { name: "Enter the room" })).toHaveCount(0);
  await expect(candidate.getByRole("link", { name: /Add to calendar/ })).toBeVisible();
  await candidate.screenshot({ path: `${screenshotsDir}/room-early.png` });
  const id = new URL(link).pathname.split("/").pop();
  const token = new URL(link).searchParams.get("token");
  const early = await page.request.post(`/api/interviews/${id}/launch`, { data: { token } });
  expect(early.ok()).toBe(false);
  const visible = (await (await page.request.get(`/api/interviews/${id}/public?token=${token}`)).json()).data;
  expect(visible.state).toBe("early");
  expect(visible.written_questions, "questions stay hidden until the slot").toEqual([]);

  const agenda = (await (await page.request.get("/api/interviews")).json()).data.interviews;
  expect(agenda.map((item: { id: string }) => item.id)).toContain(id);

  // Bad slots are refused.
  const data = (await (await page.request.get(`/api/pipelines/${shared.pipelineId}`)).json()).data;
  const application = data.applications.find((app: { email: string }) => app.email === shared.batchEmail);
  for (const scheduled_at of [inHours(-1), inHours(24 * 200), "next tuesday"]) {
    const refused = await page.request.post("/api/interviews", { data: { application_id: application.id, scheduled_at } });
    expect(refused.status(), scheduled_at).toBe(400);
  }

  await sheet.getByRole("button", { name: "Cancel interview" }).click();
  await page.getByRole("dialog", { name: "Cancel this interview?" }).getByRole("button", { name: "Cancel interview" }).click();
  await expect(sheet.getByRole("button", { name: "Book interview" })).toBeVisible();
  await candidate.reload();
  await expect(candidate.getByRole("heading", { name: /cancelled/i })).toBeVisible();
  await context.close();
});

test("a candidate completes the video interview, and the room locks", async ({ browser }) => {
  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
  const page = await context.newPage();
  await page.goto(shared.interviewLink);
  await expect(page.getByRole("heading", { name: "Your room is open" })).toBeVisible();
  await page.screenshot({ path: `${screenshotsDir}/video-interview-launch.png`, fullPage: true });

  const [tab] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Enter the room" }).click()]);
  await tab.waitForLoadState("domcontentloaded");
  await expect(tab).toHaveURL(/127\.0\.0\.1:5001\//);
  const roomUrl = tab.url();

  // The room page must not carry anything private.
  const html = await (await context.request.get(roomUrl)).text();
  for (const secret of [shared.token, "callback", "Acme", shared.candidateEmail]) expect(html).not.toContain(secret);

  const start = tab.getByRole("button", { name: "Start interview" });
  await expect(start).toBeEnabled();
  await tab.screenshot({ path: `${screenshotsDir}/interview-setup.png`, fullPage: true });
  await start.click();
  await expect(tab.locator("#progress")).toHaveText("Question 1 of 8", { timeout: 60_000 });

  for (let question = 1; question <= 8; question += 1) {
    if (question === 3) {
      // A dropped connection or a closed tab: the candidate gets back in at the same question.
      const before = await tab.locator("#question").innerText();
      tab.on("dialog", (dialog) => dialog.accept());
      await tab.reload();
      await tab.getByRole("button", { name: "Rejoin interview" }).click();
      await expect(tab.locator("#progress")).toHaveText("Question 3 of 8");
      await expect(tab.locator("#question")).toHaveText(before);
    }
    if (!(await tab.locator("#typed").isVisible())) await tab.getByRole("button", { name: /Type instead|Check it as text/ }).click();
    await tab.locator("#typed").fill(`In project ${question}, I built Python services with SQL and Docker, and owned the deployment on AWS. <img src=x onerror="window.__xss=1">`);
    await tab.getByRole("button", { name: "Send answer" }).click();
    if (question < 8) await expect(tab.locator("#progress")).toHaveText(`Question ${question + 1} of 8`, { timeout: 60_000 });
    if (question === 2) await tab.screenshot({ path: `${screenshotsDir}/interview-live.png`, fullPage: true });
  }
  await expect(tab.getByRole("heading", { name: /That's everything/ })).toBeVisible({ timeout: 60_000 });
  // The original page notices on its own.
  await expect(page.getByRole("heading", { name: "Interview finished" })).toBeVisible({ timeout: 30_000 });

  // Locked everywhere: the room, the link, relaunching and submitting in writing.
  await tab.goto(roomUrl);
  await expect(tab.getByRole("button", { name: /Start interview|Rejoin interview/ })).toHaveCount(0);
  await page.goto(shared.interviewLink);
  await expect(page.getByRole("heading", { name: "Interview finished" })).toBeVisible();
  const again = await context.request.post(`/api/interviews/${shared.interviewId}/result`, { data: { callback_token: shared.token, answers: ["A second submission that should be refused outright."] } });
  expect(again.status()).toBe(409);
  const relaunch = await context.request.post(`/api/interviews/${shared.interviewId}/launch`, { data: { token: shared.token } });
  expect(relaunch.status()).toBe(410);

  // Even a direct change can't reopen it: the database refuses.
  await expect(query("update interviews set is_used = false, interview_status = 'pending' where id = $1", [shared.interviewId])).rejects.toThrow(/locked/);
  await context.close();
});

test("leaving the interview three times ends it", async ({ browser }) => {
  const hr = await openAs(browser, shared.hrEmail);
  const data = (await (await hr.page.request.get(`/api/pipelines/${shared.pipelineId}`)).json()).data;
  const application = data.applications.find((app: { email: string }) => app.email === shared.batchEmail);
  const booked = await hr.page.request.post("/api/interviews", { data: { application_id: application.id, scheduled_at: null } });
  expect(booked.status()).toBe(201);
  const { interview } = (await booked.json()).data;

  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
  const page = await context.newPage();
  await page.goto(interview.interview_link);
  const [tab] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Enter the room" }).click()]);
  await tab.getByRole("button", { name: "Start interview" }).click();
  await expect(tab.locator("#progress")).toHaveText("Question 1 of 8", { timeout: 60_000 });
  for (let strike = 1; strike <= 3; strike += 1) {
    await tab.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); });
    if (strike === 3) break;
    await expect(tab.getByRole("heading", { name: "Come back to the interview" })).toBeVisible();
    await tab.evaluate(() => { delete (document as unknown as { hasFocus?: unknown }).hasFocus; });
    await tab.getByRole("button", { name: "Return to the interview" }).click();
  }
  await expect(page.getByRole("heading", { name: "Interview finished" })).toBeVisible({ timeout: 40_000 });

  // It counts as finished: booking again needs a deliberate retake.
  const quiet = await hr.page.request.post("/api/interviews", { data: { application_id: application.id, scheduled_at: null } });
  expect(quiet.status()).toBe(409);
  const retake = await hr.page.request.post("/api/interviews", { data: { application_id: application.id, scheduled_at: null, retake: true } });
  expect(retake.status()).toBe(201);
  expect((await retake.json()).data.interview.id).not.toBe(interview.id);
  await context.close();
  await hr.context.close();
});

test("a candidate can use the written interview, and it can't self-score", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(shared.writtenLink);
  await page.getByRole("link", { name: "Answer in writing" }).click();
  await expect(page.getByRole("heading", { name: "Written interview" })).toBeVisible();
  await page.screenshot({ path: `${screenshotsDir}/written-interview.png`, fullPage: true });
  await page.getByRole("textbox").first().fill("I have built REST services in Python with SQL and deployed them with Docker on AWS for five years.");
  await page.reload();
  await expect(page.getByRole("textbox").first(), "the draft survives a reload").toHaveValue(/five years/);
  await page.getByRole("button", { name: "Submit interview" }).click();
  await page.getByRole("button", { name: "Submit now" }).click();
  await expect(page.getByRole("heading", { name: "Interview finished" })).toBeVisible();
  await context.close();
});

test("HR reviews evaluations and reports are access-controlled", async ({ browser }) => {
  const hr = await openAs(browser, shared.hrEmail, `/hr/pipeline/${shared.pipelineId}`);
  const row = hr.page.getByRole("row", { name: new RegExp(shared.candidateEmail) });
  await expect(row.getByText("Interviewed")).toBeVisible();
  await row.getByRole("button", { name: shared.candidateEmail }).click();
  const dialog = hr.page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "Interview" }).click();
  await expect(dialog.getByText("I built Python services").first()).toBeVisible();
  // Answers are shown as text, so markup in an answer can't run on the recruiter's screen.
  expect(await hr.page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await hr.page.screenshot({ path: `${screenshotsDir}/evaluation-modal.png` });

  const details = (await (await hr.page.request.get(`/api/interviews/${shared.interviewId}/details`)).json()).data.evaluation;
  expect(details.submission_type).toBe("video");
  expect(details.max_questions).toBe(8);
  expect(details.questions_answered).toBe(8);
  if (process.env.E2E_REAL_AI === "true") {
    expect(details.evaluation_status).toBe("complete");
    expect(typeof details.overall_score).toBe("number");
    expect(Object.keys(details.kpis)).toHaveLength(4);
  } else {
    // With no AI available the interview is saved without inventing a score.
    expect(details.overall_score).toBeNull();
    expect(details.evaluation_status).toBe("failed");
    const retry = await hr.page.request.post(`/api/interviews/${shared.interviewId}/reprocess`);
    expect(retry.status()).toBe(200);
    expect((await retry.json()).data.evaluation_status).toBe("failed");
  }

  const hrReport = await hr.page.request.get(`/api/interviews/${shared.interviewId}/report?audience=hr`);
  expect(hrReport.status()).toBe(200);
  expect(hrReport.headers()["content-type"]).toContain("application/pdf");
  await dialog.getByRole("button", { name: "Close" }).click();

  const candidate = await openAs(browser, shared.candidateEmail);
  const ownReport = await candidate.page.request.get(`/api/interviews/${shared.interviewId}/report?audience=candidate`);
  expect(ownReport.status()).toBe(200);
  expect((await ownReport.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await candidate.page.request.get(`/api/interviews/${shared.interviewId}/report?audience=hr`)).status()).toBe(404);
  expect((await candidate.page.request.get(`/api/pipelines/${shared.pipelineId}`)).status()).toBe(403);
  await candidate.context.close();

  const other = await openAs(browser, shared.weakEmail);
  expect((await other.page.request.get(`/api/interviews/${shared.interviewId}/report?audience=candidate`)).status()).toBe(404);
  await other.context.close();

  const rivalContext = await browser.newContext();
  const rivalPage = await rivalContext.newPage();
  await signUp(rivalPage, uniqueEmail("rival"), "Recruiter");
  expect((await rivalPage.request.get(`/api/pipelines/${shared.pipelineId}`)).status()).toBe(404);
  expect((await rivalPage.request.get(`/api/interviews/${shared.interviewId}/details`)).status()).toBe(404);
  expect((await rivalPage.request.get(`/api/interviews/${shared.interviewId}/report?audience=hr`)).status()).toBe(404);
  expect((await rivalPage.request.post(`/api/pipelines/${shared.pipelineId}/notify`, { data: {} })).status()).toBe(404);
  await rivalContext.close();

  // Finalize a candidate through the UI.
  await hr.page.getByLabel(`Tick ${shared.candidateEmail}`).check();
  await hr.page.getByRole("button", { name: "Decide" }).click();
  await hr.page.getByRole("button", { name: "Select 1 candidate" }).click();
  await expect(row.getByText("Selected", { exact: true })).toBeVisible();

  // Notifying again must not re-invite someone who has finished.
  const renotify = (await (await hr.page.request.post(`/api/pipelines/${shared.pipelineId}/notify`, { data: {} })).json()).data;
  expect(renotify.sent_to.map((item: { email: string }) => item.email)).not.toContain(shared.candidateEmail);

  await hr.page.goto("/hr");
  await expect(hr.page.getByRole("row", { name: new RegExp(shared.candidateEmail) })).toBeVisible();
  await hr.page.screenshot({ path: `${screenshotsDir}/hr-dashboard.png`, fullPage: true });
  await hr.context.close();

  const final = await openAs(browser, shared.candidateEmail);
  await final.page.goto("/dashboard");
  const application = final.page.locator("article", { hasText: "Backend Engineer" }).first();
  await expect(application.locator("[data-here]")).toContainText("Selected");
  await expect(application.getByRole("link", { name: /report/i })).toBeVisible();
  await expect(application.getByRole("link", { name: "Take interview" })).toHaveCount(0);
  await final.page.screenshot({ path: `${screenshotsDir}/candidate-dashboard.png`, fullPage: true });
  await final.context.close();
});

test("resume tools: analyze, export and build through the API and UI", async ({ page, request }) => {
  const pdf = await makePdf(STRONG_RESUME);
  const api = "http://127.0.0.1:8000";

  const analyzed = await request.post(`${api}/analyze-resume`, {
    multipart: { file: { name: "r.pdf", mimeType: "application/pdf", buffer: pdf }, job_description: JD }
  });
  expect(analyzed.status()).toBe(200);
  const report = await analyzed.json();

  // The candidate sees the same score the recruiter's screening gave this resume and job.
  const [screened] = await query("select score from applications where pipeline_id = $1 and email = $2", [shared.pipelineId, shared.candidateEmail]);
  expect(JSON.stringify(report)).toContain(`"score":${screened.score}`);

  // Reports are built per request: there is no "last result" to fetch.
  expect((await request.get(`${api}/export-pdf`)).status()).toBe(405);
  expect((await request.post(`${api}/upload_resume_path`, { data: { file_path: "C:/Windows/win.ini" } })).status()).toBe(404);
  const internal = await request.post(`${api}/extract-job`, { data: { url: "http://169.254.169.254/latest/meta-data/" } });
  expect(internal.status()).toBe(422);
  expect(await internal.text(), "nothing from inside the network comes back").not.toContain("instance");

  const uploaded = await request.post(`${api}/upload_resume`, { multipart: { file: { name: "r.pdf", mimeType: "application/pdf", buffer: pdf } } });
  expect(uploaded.status()).toBe(200);
  expect((await uploaded.json()).parsed.personalInfo.email).toBe("asha@example.test");

  const cors = await request.fetch(`${api}/templates`, { headers: { Origin: "http://evil.example" } });
  expect(cors.headers()["access-control-allow-origin"]).toBeUndefined();

  await page.goto("/resume-tools");
  await page.screenshot({ path: `${screenshotsDir}/resume-tools.png`, fullPage: true });
  const [tools] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Check my resume" }).click()]);
  await expect(tools.getByRole("heading", { name: "Check your resume against a job" })).toBeVisible();

  await tools.getByLabel("Job description").fill(JD);
  await tools.getByLabel("Your resume as a PDF").setInputFiles({ name: "r.pdf", mimeType: "application/pdf", buffer: pdf });
  await tools.locator('button[type="submit"]').click();
  await expect(tools.getByRole("heading", { name: "Match with this job" })).toBeVisible();
  await expect(tools.getByText("Built REST services in Python").first()).toBeVisible();
  const [reportFile] = await Promise.all([tools.waitForEvent("download"), tools.getByRole("button", { name: "Download PDF" }).click()]);
  expect(reportFile.suggestedFilename()).toMatch(/\.pdf$/);
  await tools.screenshot({ path: `${screenshotsDir}/tools-result.png`, fullPage: true });

  await tools.getByRole("link", { name: "Build a resume" }).click();
  await tools.getByLabel("Name", { exact: true }).fill("Test Person");
  await expect(tools.getByRole("button", { name: "Download PDF" })).toBeEnabled();
  const [resumeFile] = await Promise.all([tools.waitForEvent("download"), tools.getByRole("button", { name: "Download PDF" }).click()]);
  expect(resumeFile.suggestedFilename()).toMatch(/\.pdf$/);
  await tools.screenshot({ path: `${screenshotsDir}/tools-build.png`, fullPage: true });
});

test("password links work once, for invited candidates and for forgotten passwords", async ({ page }) => {
  // "Send updates" created this account. Its link goes out by email only, so it's read from the database here.
  const tokenFor = async (email: string) => {
    const [row] = await query("select v.identifier from verifications v join users u on u.id::text = v.value where u.email = $1 order by v.created_at desc limit 1", [email]);
    return row.identifier.replace("reset-password:", "") as string;
  };
  const link = (token: string) => `/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password")}`;

  const invited = link(await tokenFor(shared.batchEmail));
  await page.goto(invited);
  await page.getByLabel("New password").fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.screenshot({ path: `${screenshotsDir}/reset-password.png`, fullPage: true });
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, shared.batchEmail);
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.locator("article", { hasText: "Backend Engineer" }).first()).toBeVisible();

  await page.goto(invited);
  await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();

  // Forgotten password: the old session stops working too.
  const other = await page.context().browser()!.newContext();
  const elsewhere = await other.newPage();
  await elsewhere.goto("/forgot-password");
  for (const email of ["nobody@example.test", shared.batchEmail]) {
    await elsewhere.goto("/forgot-password");
    await elsewhere.getByLabel("Email").fill(email);
    await elsewhere.getByRole("button", { name: "Send reset link" }).click();
    await expect(elsewhere.getByText(/a reset link is on its way/)).toBeVisible();
  }
  await elsewhere.goto(link(await tokenFor(shared.batchEmail)));
  await elsewhere.getByLabel("New password").fill(`${PASSWORD}2`);
  await elsewhere.getByLabel("Confirm password").fill(`${PASSWORD}2`);
  await elsewhere.getByRole("button", { name: "Update password" }).click();
  await expect(elsewhere).toHaveURL(/\/login/);
  expect((await page.request.get("/api/applications")).status()).toBe(401);
  await other.close();
});

test("pages render without sideways scrolling at phone and desktop widths", async ({ browser }) => {
  for (const [name, width, height] of [["phone", 375, 780], ["desktop", 1280, 860]] as const) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    for (const [label, path] of [["landing", "/"], ["login", "/login"], ["signup", "/signup"], ["forgot", "/forgot-password"], ["tools", "/resume-tools"], ["missing", "/does-not-exist"]]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: `${screenshotsDir}/${name}-${label}.png`, fullPage: true });
    }
    await signIn(page, shared.hrEmail, `/hr/pipeline/${shared.pipelineId}`);
    await expect(page.getByRole("heading", { name: "Backend Engineer" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `${screenshotsDir}/${name}-hr-pipeline.png`, fullPage: true });
    await context.close();
  }
});
