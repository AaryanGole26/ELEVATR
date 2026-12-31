import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { download, errorText, exportReport, session, type Analysis, type Check } from "@/lib/api";

const VERDICT: Record<Check["status"], [string, string]> = {
  fail: ["Fix this", "pill pill-bad"],
  warn: ["Could be better", "pill pill-warn"],
  pass: ["Good", "pill pill-ok"]
};
const ORDER = { fail: 0, warn: 1, pass: 2 };

type Saved = { result: Analysis; title: string; fileName: string };

export default function ResultPage() {
  const [saved] = useState(() => session.read<Saved>("elevatr-check"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<number | null>(null);

  if (!saved) return <Navigate to="/upload" replace />;
  const { match, readability, suggestions } = saved.result;
  const required = [...match.matched, ...match.missing].filter((item) => item.required).length;
  const requiredFound = match.matched.filter((item) => item.required).length;
  const checks = [...readability.checks].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const problems = checks.filter((check) => check.status !== "pass").length;

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      download(await exportReport(saved.result, saved.title), "resume-check.pdf");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, index: number) => {
    await navigator.clipboard.writeText(text);
    setCopied(index);
    window.setTimeout(() => setCopied(null), 1800);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <Link className="back" to="/upload">Check another</Link>
          <h1>{saved.title || "Your resume check"}</h1>
          <p className="break">{saved.fileName}</p>
        </div>
        <button type="button" className="btn btn-2" onClick={save} disabled={busy}>{busy ? "Preparing" : "Download PDF"}</button>
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="split scores">
        <section className="panel panel-body">
          <h2>Match with this job</h2>
          <div className="score">
            <span className="num">{match.score}</span>
            <p>
              Your resume covers {requiredFound} of {required} required {required === 1 ? "skill" : "skills"}.
              {match.years.required !== null && (match.years.found !== null
                ? ` They ask for ${match.years.required} years, and your dates add up to about ${match.years.found}.`
                : ` They ask for ${match.years.required} years, but we couldn't read the dates on your resume.`)}
            </p>
          </div>
        </section>
        <section className="panel panel-body">
          <h2>Readability</h2>
          <div className="score">
            <span className="num">{readability.score}</span>
            <p>{problems ? `${problems} of ${checks.length} checks found something to improve.` : "Hiring software and people should both have an easy time with it."}</p>
          </div>
        </section>
      </div>

      <div className="split-main">
        <div className="stack-lg">
          <section>
            <div className="section-head"><h2>What we found</h2></div>
            <div className="panel panel-body">
              {match.matched.length === 0 ? <p>Nothing from the job description turned up on your resume. Check that you uploaded the right file.</p> : (
                <ul className="evidence">
                  {match.matched.map((item) => (
                    <li key={item.name}>
                      <strong>{item.name}{!item.required && <small>Nice to have</small>}</strong>
                      <div>
                        <q>{item.evidence}</q>
                        {item.strength === "listed" && <small className="nudge">Only listed as a skill. Show it in a job or project and it counts for more.</small>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section>
            <div className="section-head"><h2>Suggested rewrites</h2></div>
            <div className="panel panel-body stack">
              {!suggestions ? <p className="soft">AI suggestions aren&apos;t available right now. Everything else on this page is complete without them.</p>
                : suggestions.rewrites.length === 0 ? <p className="soft">Nothing worth changing for this job.</p>
                  : suggestions.rewrites.map((item, index) => (
                    <div key={item.original} className="rewrite">
                      <p className="soft"><s>{item.original}</s></p>
                      <p><strong>{item.suggestion}</strong></p>
                      <div className="row-between"><small>{item.why}</small><button type="button" className="link-btn" onClick={() => copy(item.suggestion, index)}>{copied === index ? "Copied" : "Copy"}</button></div>
                    </div>
                  ))}
              {!!suggestions?.rewrites.length && <small>Replace anything in [brackets] with your own facts before you use these.</small>}
            </div>
          </section>
        </div>

        <div className="stack-lg">
          <section>
            <div className="section-head"><h2>Not on your resume</h2></div>
            <div className="panel panel-body stack">
              {match.missing.length === 0 ? <p>Nothing missing. Everything they ask for is there.</p> : (
                <>
                  <div className="row tags">{match.missing.map((item) => <span key={item.name} className="tag">{item.name}{!item.required && " (nice to have)"}</span>)}</div>
                  <p className="soft">If you&apos;ve used any of these, add a line that shows it. If you haven&apos;t, leave it off.</p>
                </>
              )}
              {suggestions?.gaps.map((gap) => <div key={gap.skill}><strong>{gap.skill}</strong><p>{gap.step}</p></div>)}
            </div>
          </section>
          <section>
            <div className="section-head"><h2>Readability checks</h2></div>
            <ul className="panel rows">
              {checks.map((check) => (
                <li key={check.id}>
                  <div className="row-between"><h3>{check.title}</h3><span className={VERDICT[check.status][1]}>{VERDICT[check.status][0]}</span></div>
                  <p className="soft">{check.detail}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
