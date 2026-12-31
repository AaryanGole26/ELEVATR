"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Alert, Confirm, Loading, Notice, errorText, fetchJson, sendJson } from "@/shared/components/ui";
import { ShutRoom, type InterviewInfo } from "@/shared/components/InterviewStates";

const MIN_CHARS = 40;

/** The written alternative to the video interview. It is labelled as written in HR's evaluation. */
export default function WrittenInterviewPage() {
  const interviewId = useParams().id as string;
  const token = useSearchParams().get("token") || "";
  const draftKey = `elevatr-written-${interviewId}`;

  const [info, setInfo] = useState<InterviewInfo | null>(null);
  const [error, setError] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const videoHref = `/video-interview/${interviewId}?token=${encodeURIComponent(token)}` as never;

  useEffect(() => {
    fetchJson<InterviewInfo>(`/api/interviews/${interviewId}/public?token=${encodeURIComponent(token)}`)
      .then((data) => {
        const questions = data.written_questions.length ? data.written_questions : ["Tell us about your most relevant experience for this role."];
        let draft: unknown = null;
        try {
          draft = JSON.parse(window.localStorage.getItem(draftKey) || "null");
        } catch {
          // A blocked or damaged draft just means starting with empty boxes.
        }
        setAnswers(questions.map((_, index) => (Array.isArray(draft) && typeof draft[index] === "string" ? draft[index] : "")));
        setInfo({ ...data, written_questions: questions });
      })
      .catch((err) => setError(errorText(err)));
  }, [interviewId, token, draftKey]);

  const update = (index: number, value: string) => {
    const next = answers.map((answer, position) => (position === index ? value : answer));
    setAnswers(next);
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      // The draft is a convenience. Submitting still works without it.
    }
  };

  const submit = async () => {
    setSubmitting(true);
    setSubmitError("");
    try {
      await sendJson(`/api/interviews/${interviewId}/result`, "POST", { callback_token: token, answers });
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        // Nothing to clean up if storage is blocked.
      }
      // Scoring takes a while and isn't the candidate's to wait for. It carries on if they leave.
      void fetch(`/api/interviews/${interviewId}/evaluate`, {
        method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callback_token: token })
      }).catch(() => undefined);
      setSubmitted(true);
    } catch (err) {
      setSubmitError(errorText(err));
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  };

  if (submitted) return <ShutRoom state="completed" />;
  if (error) return <ShutRoom error={error} />;
  if (!info) return <div className="shell"><Loading label="Finding your interview" /></div>;
  if (info.state === "early" || info.state === "in_progress") {
    return (
      <div className="shell">
        <Notice
          title={info.state === "early" ? "Your interview isn't open yet" : "You've already started the video interview"}
          action={<Link className="btn" href={videoHref}>Go to your interview page</Link>}
        >
          <p>{info.state === "early" ? "You can answer in writing once your slot opens." : "Please finish it there. You can type your answers inside the room."}</p>
        </Notice>
      </div>
    );
  }
  if (info.state !== "ready") return <ShutRoom state={info.state} />;

  const answered = answers.filter((answer) => answer.trim()).length;
  const enough = answers.join("").trim().length >= MIN_CHARS;

  return (
    <div className="shell">
      <div className="medium">
        <Link className="back" href={videoHref}>Back to the video interview</Link>
        <h1>Written interview</h1>
        <p>{info.pipeline_title}. Take the time you need: your draft is kept on this device. You can submit once.</p>

        <form className="panel panel-body form" onSubmit={(event) => { event.preventDefault(); setConfirming(true); }}>
          {info.written_questions.map((question, index) => (
            <div className="field" key={question}>
              <label htmlFor={`answer-${index}`}>{question}</label>
              <textarea id={`answer-${index}`} rows={6} maxLength={8000} value={answers[index] || ""} onChange={(event) => update(index, event.target.value)} disabled={submitting} />
            </div>
          ))}
          {submitError && <Alert>{submitError}</Alert>}
          <div className="row-between">
            <small>{answered} of {info.written_questions.length} answered</small>
            <button type="submit" className="btn" disabled={submitting || !enough}>Submit interview</button>
          </div>
        </form>
      </div>
      {confirming && (
        <Confirm title="Submit your interview?" action={submitting ? "Submitting" : "Submit now"} busy={submitting} onConfirm={submit} onCancel={() => setConfirming(false)}>
          <p>
            {answered < info.written_questions.length && `You've left ${info.written_questions.length - answered} unanswered. `}
            You can&apos;t change your answers afterwards.
          </p>
        </Confirm>
      )}
    </div>
  );
}
