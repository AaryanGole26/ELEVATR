# Elevatr platform audit

Last updated 1 January 2027.

## What changed in January 2027

The Supabase project was gone, so Elevatr no longer depends on Supabase.

- **Database:** any Postgres, through plain SQL. `npm run db:apply` no longer needs `psql`.
- **Accounts:** Better Auth, stored in the same database. The browser has no direct access to any data.
- **Files:** resumes and reports are stored next to the rows they belong to, and sent only after an access check. Deleting a candidate always deletes their files.
- **Invited candidates:** if someone else has registered a candidate's address but never confirmed it, the candidate still gets a link to set their own password, which locks the other person out.
- **Interviews in progress** are kept in the same database, so they survive hosts that wipe the disk.
- **Upload limit:** 4 MB per resume, because hosts refuse larger requests. Batches are sent in several parts.
- **Google's daily quota:** questions and resume suggestions use a lighter model with a larger free quota.

The November table below describes fixes made in the Supabase version. The protections still hold, but some of the mechanisms it names are gone.

## What changed in December 2026

**Interviews**

| Problem | Now |
|---|---|
| Opening the link again started a brand-new interview | One room per interview. Coming back rejoins the same question on the same clock |
| Nothing stopped a finished interview being reopened | Locked in the app and by a database trigger. A retake has to be offered by the recruiter |
| No scheduling, only a 72-hour link | Booked slots with calendar invites. They can be moved or cancelled |
| Interviews lived in memory, so a restart lost them | Kept on disk until delivered, then the personal data is wiped |
| Abandoned interviews stayed open forever | Closed and delivered automatically, with whatever was answered |
| A result was refused if the link had expired mid-interview | Accepted, because the link's expiry only limits starting |
| Speech recognition stopped after about a minute | Restarts by itself. Answers can also be typed |
| Pressing Tab, or a browser that refused full screen, could count as cheating | Only really leaving the screen counts |
| Candidates waited while the AI scored them | Saved at once, scored afterwards |

**Resume screening and tools**

| Problem | Now |
|---|---|
| Results contained mock data, a random "ATS score" and invented experience scores | Every number comes from the resume, with the line that supports it |
| The candidate's score and the recruiter's score came from different code | Same method, tested against the same cases |
| The resume builder inserted a made-up summary and phone number, and the "AI" option added random verbs | Only what the person wrote. AI rewrites with a number that wasn't in the original are dropped |
| PDF export needed LaTeX and produced a placeholder without it | Built in |
| Job links used a headless browser with bot detection turned off | Reads the listing data that sites publish. If a site blocks it, the person pastes the text |

**Platform**

- Next.js 14 had critical advisories with no fix in that version. Now on Next.js 16, with no known vulnerabilities in production packages on 31 December 2026.
- The default Gemini model is now `gemini-3.8-flash`. Google only serves 2.5 Flash to accounts that already used it.
- A signed-in recruiter was logged out after 15 idle minutes, even with another tab active. Now 60, counted across tabs.
- Five unused API routes and the old test script were removed.

## Security issues fixed in November 2026

| Severity | Issue | Fix |
|---|---|---|
| Critical | `GET /api/interviews/[id]/public` never checked its token and returned the token, resume and candidate email to anyone with the id | Token required and compared in constant time. Returns display fields only |
| Critical | `POST /api/interviews/[id]/result` treated the token as optional and trusted scores and decisions from the caller, so anyone could forge a result | Credentials required. Scores come only from the evaluator. Submission is an atomic, one-time claim |
| Critical | FastAPI `/upload_resume_path` parsed any file path on the server for any caller | Endpoint and its UI removed |
| Critical | `/export-pdf` returned the last analysis from any user, through a single global variable | Report is built from the caller's own result. No shared state |
| High | Reports were in a public bucket at predictable URLs | Private bucket. Access-checked route issues 5-minute signed URLs |
| High | Candidates could read other users' resumes by passing any `storage_path` to `POST /api/applications` | The server receives, validates and stores the file itself |
| High | RLS let users change their own role, insert applications with any score, and read their own HR evaluation | Those policies removed. All writes go through validated routes |
| High | Groq API key shipped to every browser through `NEXT_PUBLIC_` and `VITE_` variables | Server-side chat routes. Key renamed |
| High | Local auth fallback, enabled in `.env.local`, stored plaintext passwords in localStorage and could create fake sessions | Removed |
| High | Job-link fetching could reach internal addresses such as cloud metadata (SSRF) | Public addresses only, re-checked on every redirect |
| High | LaTeX injection through unsanitized URLs and email, plus path traversal in template names | Input sanitized. `-no-shell-escape`, restricted file access, bare template names only |
| High | Interview service accepted hand-offs from anyone, with `*` CORS | Shared secret required for server-to-server hand-off. Resume and callback token never reach the browser |
| Medium | Temporary passwords emailed in plain text, generated with `Math.random` | One-time set-password link. Tokens use `crypto.randomBytes` |
| Medium | Interview links never expired despite promising 72 hours | Expiry set and enforced |
| Medium | Open redirect at login (`?next=//evil.com`) | Same-site paths only |
| Medium | Stack traces and database errors returned to callers | Generic 5xx responses, with details in server logs |
| Medium | Stored XSS in the interview chat, and HTML injection in emails | Text rendering. All email content escaped |
| Low | Debug endpoint, wildcard CORS on the resume API, missing security headers | Removed or set |

## Not verified

- **Real AI.** The December work hasn't been run against Gemini or Groq. The code paths are tested with canned replies.
- **Real email.** Templates and calendar files are tested. Sending through Gmail isn't.
- **Real speech and faces.** Tests type their answers and use a fake camera.
- **Browsers other than Chromium.**
- **The hosting setup itself.** `render.yaml` and `vercel.json` have been checked piece by piece, but not deployed yet.

## Before going live

1. **Change the passwords that were in `Note.txt`.** The file is gone, but it's still in the Git history.
2. **Replace the Groq key** if it was ever used with a `NEXT_PUBLIC_` or `VITE_` name. Those were published to browsers.
3. **Turn on email** with a Gmail app password. Without it, nobody has to confirm their address, so anyone can register as anyone.
4. **Decide who can be a recruiter.** Anyone can sign up as one. They only see people who apply to their own pipelines, but open roles are shown to every candidate.
5. **Check the law where you hire.** AI scoring and camera checks in hiring are regulated in many places, often with notice, consent and human review requirements.

## Known limits

- Rate limits are kept in memory, so they reset on restart and aren't shared between servers.
- The interview room must run as a single process.
- Free Gemini keys let Google use the data to improve its products. Use a paid key before handling real candidates.
- Screen and camera checks run in the candidate's browser, so someone determined can get around them. Treat them as a hint, not proof.
