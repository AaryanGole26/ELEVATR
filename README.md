# Elevatr

A hiring platform that screens resumes against the job, books and runs the first interview with an AI interviewer, and gives the recruiter the evidence behind every score. Candidates get free tools to check and build their resume.

**[Open the live site](https://elevatr-iota.vercel.app)**. It runs on free hosting, so the first interview or resume check of the day can take about a minute to wake up. Please use a sample resume.

![The Elevatr home page, showing the five stages from applied to selected](docs/screenshots/home.webp)

| Every match shows the line behind it | Every interview score has its evidence |
|---|---|
| ![A candidate's match score of 83, with the resume line that proves each skill](docs/screenshots/resume-match.webp) | ![An interview score of 78, broken into four areas with quotes](docs/screenshots/interview-score.webp) |

The people in these screenshots are made up.

Built at VCET by Ayush Mayekar, Aaryan Gole, Dnyanesh Panchal, Vaibhav Narute, Tejashree Karekar and Charmi Jani.

## How it fits together

| Service | Folder | Port | Stack |
|---|---|---|---|
| Main app and API | `app/`, `shared/`, `ai/` | 3000 | Next.js 16, React 19, Postgres, Better Auth |
| Interview room | `ai-video-interviewer/` | 5001 | Flask |
| Resume API | `Client Side/backend/` | 8000 | FastAPI, PyMuPDF, ReportLab |
| Resume tools | `Client Side/ai-skill-analyzer-main/` | 8080 | Vite, React |

Everything is kept in one Postgres database: accounts, applications, interviews and files. The tables are in `db/schema.sql`.

`Client Side/mcp-server/` is optional. It lets an MCP client use the resume tools.

**Screening** is plain code, not a language model, so the same resume always gets the same score. It lives in `ai/screening/resumeAnalyzer.ts` and `Client Side/backend/screening.py`, and both are tested against `tests/fixtures/screening.json`. Change them together.

**Interviews** follow the rules in `shared/interview-window.ts`:

- A booked room opens 10 minutes early and stops letting people in 15 minutes after the slot. A flexible link lasts 72 hours.
- A candidate who drops out can rejoin at the same question. Their clock keeps running.
- When it ends, the room locks. The database refuses to reopen it. A retake is a new interview that the recruiter has to offer.
- Leaving the interview screen three times ends it. Camera notes never affect the outcome.

**Scoring** happens after the interview. Gemini scores four areas, and the overall score is computed from them. If the main model is out of quota, a lighter one takes over. Quotes that aren't in the transcript are dropped. Without Gemini, the interview is saved with no score and can be scored later.

## Setup

You need Node.js 22, Python 3.11 or newer, and a Postgres database. [Neon](https://neon.com) has a free one that works well. A Gemini key is needed for AI questions, scoring and resume suggestions. Optional: a Groq key for the assistant, and a Gmail app password for email.

```bash
npm run install-all

python -m venv venv
venv\Scripts\activate          # macOS and Linux: source venv/bin/activate
pip install -r "Client Side/backend/requirements.txt" -r ai-video-interviewer/requirements.txt

copy .env.example .env.local   # macOS and Linux: cp. Then fill it in.
```

Put your database's connection string in `.env.local` as `DATABASE_URL`, then create the tables. This is safe to run again, and is needed whenever `db/schema.sql` changes.

```bash
npm run db:apply
```

Start everything, then open http://localhost:3000.

```bash
npm run start-all              # or start-all.bat on Windows
```

## Settings

All services read `.env.local`. `.env.example` lists every setting. Never commit real values, and never give a secret the `NEXT_PUBLIC_` or `VITE_` prefix: those are published to browsers.

## Tests

```bash
npm test             # unit, interview service and resume API. Runs offline.
npm run typecheck
npm run lint
npm run test:e2e     # the whole platform in a browser
```

The browser tests need a local Postgres they can erase. With Docker:

```bash
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=elevatr_test postgres:17
npx playwright install chromium
```

Stop any running services first. The tests refuse a database that isn't local, and they never send email. `E2E_DATABASE_URL` points them somewhere else. Set `E2E_REAL_AI=true` to use your Gemini key.

## Changing the look

`shared/styles/elevatr.css` styles all three frontends. After changing it, or `shared/skills.json`, run `npm run sync:shared` to copy it to the other services. `npm test` fails if the copies differ.

## Putting it online for free

This suits a portfolio or a demo. Vercel's free plan doesn't allow commercial use.

1. **Database.** Create a Neon project in Singapore, close to the other two. Use its pooled connection string everywhere, and run `npm run db:apply` against it.
2. **Python services.** In Render, create a Blueprint from this repository. `render.yaml` describes both services, and Render asks for the secrets.
3. **Website.** Import the repository in Vercel. `vercel.json` builds the site with the resume tools inside it, at `/tools`. Set these:

| Variable | Value |
|---|---|
| `DATABASE_URL` | The Neon connection string |
| `BETTER_AUTH_SECRET` | A long random string |
| `INTERVIEW_SERVICE_SECRET` | The same value as on Render |
| `NEXT_PUBLIC_APP_URL` | The site's own address |
| `NEXT_PUBLIC_VIDEO_INTERVIEW_URL` | The interview room's Render address |
| `NEXT_PUBLIC_CLIENT_SIDE_BACKEND_URL` | The resume API's Render address |
| `GOOGLE_API_KEY`, `GROQ_API_KEY`, `GMAIL_USER`, `GMAIL_APP_PASSWORD` | As in `.env.local` |

`npm run secrets -- vercel` (or `room`, or `resume`) copies the secret values a service needs from `.env.local` to your clipboard. Paste them into its environment settings: Vercel and Render both accept the whole block at once.

On Render, `NEXT_PUBLIC_APP_URL` and `RESUME_API_ALLOWED_ORIGINS` are both the site's address.

Free services sleep when nobody uses them. The site wakes the interview room when a candidate opens their link, but the first visit can still take about a minute.

## Before going live

See [docs/AUDIT.md](docs/AUDIT.md) for what has been checked, what hasn't, and what to do first.

## License

MIT
