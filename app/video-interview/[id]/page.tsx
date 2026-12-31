"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Alert, Loading, errorText, fetchJson, sendJson } from "@/shared/components/ui";
import { Doorway, ShutRoom, type InterviewInfo } from "@/shared/components/InterviewStates";
import { formatTime, formatWhen } from "@/shared/format";
import { EARLY_ENTRY_MINUTES, LATE_ENTRY_MINUTES } from "@/shared/interview-window";

const POLL_MS = 5000;

export default function VideoInterviewPage() {
  const interviewId = useParams().id as string;
  const token = useSearchParams().get("token") || "";
  const [info, setInfo] = useState<InterviewInfo | null>(null);
  const [error, setError] = useState("");
  const [launching, setLaunching] = useState(false);
  const [slow, setSlow] = useState(false);
  const [launched, setLaunched] = useState(false);
  const [launchError, setLaunchError] = useState("");
  // The server's clock decides when doors open, so a wrong clock on this device doesn't matter.
  const clockOffset = useRef(0);

  const load = useCallback(async () => {
    const data = await fetchJson<InterviewInfo>(`/api/interviews/${interviewId}/public?token=${encodeURIComponent(token)}`);
    clockOffset.current = new Date(data.server_time).getTime() - Date.now();
    setInfo(data);
  }, [interviewId, token]);

  useEffect(() => {
    load().catch((err) => setError(errorText(err)));
  }, [load]);

  // While the interview runs in its own tab, this page waits to lock behind it.
  const watching = launched || info?.state === "in_progress";
  useEffect(() => {
    if (!watching) return;
    const timer = window.setInterval(() => load().catch(() => undefined), POLL_MS);
    return () => window.clearInterval(timer);
  }, [watching, load]);

  const enter = async () => {
    setLaunchError("");
    setLaunching(true);
    setSlow(false);
    const slowTimer = window.setTimeout(() => setSlow(true), 5000);
    // Opened before the request: browsers block tabs opened after an await.
    const tab = window.open("about:blank", "_blank");
    try {
      const { launch_url } = await sendJson<{ launch_url: string }>(`/api/interviews/${interviewId}/launch`, "POST", { token });
      if (tab) {
        tab.opener = null;
        tab.location.href = launch_url;
        setLaunched(true);
      } else {
        window.location.href = launch_url;
      }
    } catch (err) {
      tab?.close();
      setLaunchError(errorText(err));
      load().catch(() => undefined);
    } finally {
      window.clearTimeout(slowTimer);
      setLaunching(false);
    }
  };

  if (error) return <ShutRoom error={error} />;
  if (!info) return <div className="shell"><Loading label="Finding your interview" /></div>;
  if (!["early", "ready", "in_progress"].includes(info.state)) return <ShutRoom state={info.state} />;

  const running = info.state === "in_progress";
  const calendarHref = `/api/interviews/${interviewId}/calendar?token=${encodeURIComponent(token)}`;

  return (
    <div className="shell">
      <Doorway
        open={info.state !== "early"}
        plate={info.opens_at && (
          <>
            <p>{info.pipeline_title}</p>
            <h1 className="sr-only">Your interview room opens {formatWhen(info.opens_at)}</h1>
            <Countdown to={info.opens_at} offset={clockOffset} onDone={() => load().catch(() => undefined)} />
            <p>until the room opens. Your interview is {info.scheduled_at && formatWhen(info.scheduled_at)}.</p>
            <a className="btn btn-ghost" href={calendarHref}>Add to calendar</a>
          </>
        )}
      >
        <h1>{running ? "Your interview is running" : "Your room is open"}</h1>
        <p>
          {info.pipeline_title}. {running
            ? "Rejoin to carry on from the same question. The clock hasn't stopped."
            : `Up to ${info.max_questions} questions in about ${info.duration_minutes} minutes.${info.expires_at ? ` The doors close ${info.scheduled_at ? `at ${formatTime(info.expires_at)}` : formatWhen(info.expires_at)}.` : ""}`}
        </p>
        {launching && slow && <p role="status">Getting your room ready. This can take up to a minute, so keep this page open.</p>}
        {launchError && <Alert>{launchError}</Alert>}
        <div className="row">
          <button type="button" className="btn btn-amber btn-lg" onClick={enter} disabled={launching}>
            {launching ? "Opening" : running ? "Rejoin interview" : launched ? "Open the room again" : "Enter the room"}
          </button>
          {!running && !launched && (
            <Link className="btn btn-ghost btn-lg" href={`/interview/${interviewId}?token=${encodeURIComponent(token)}` as never}>Answer in writing</Link>
          )}
        </div>
        {launched && <p role="status">The room is open in another tab. This page updates when you finish.</p>}
      </Doorway>

      <div className="split" style={{ marginTop: 32 }}>
        <section>
          <h2 style={{ marginBottom: 10 }}>What to expect</h2>
          <div className="stack">
            <p>An AI interviewer asks questions about this role and your resume, out loud and on screen. Answer by speaking or typing. There&apos;s no hurry between questions: you choose when each answer is finished.</p>
            <p>The interview is scored by AI on what you say, then a person reads it and decides. Your accent, your appearance and your background aren&apos;t part of the score.</p>
          </div>
        </section>
        <section>
          <h2 style={{ marginBottom: 10 }}>Before you go in</h2>
          <ul className="stack" style={{ gap: 8 }}>
            <li>Use a laptop or desktop with a camera and microphone, in a recent version of Chrome or Edge.</li>
            {info.scheduled_at && <li>The room opens {EARLY_ENTRY_MINUTES} minutes early, and closes to new arrivals {LATE_ENTRY_MINUTES} minutes after your slot starts.</li>}
            <li>Stay on the interview screen. Leaving it three times ends the interview.</li>
            <li>If your connection drops, come back to this page and rejoin.</li>
            <li>You can take it once. When you finish, the room locks.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function Countdown({ to, offset, onDone }: { to: string; offset: React.RefObject<number>; onDone: () => void }) {
  const [left, setLeft] = useState<number | null>(null);
  const done = useRef(onDone);

  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    let lastAsked = 0;
    const tick = () => {
      const seconds = Math.ceil((new Date(to).getTime() - Date.now() - (offset.current ?? 0)) / 1000);
      setLeft(Math.max(0, seconds));
      if (seconds <= 0 && Date.now() - lastAsked > 3000) {
        lastAsked = Date.now();
        done.current();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [to, offset]);

  if (left === null) return null;
  const days = Math.floor(left / 86_400);
  const hours = Math.floor((left % 86_400) / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  const text = days > 0
    ? `${days}d ${hours}h`
    : `${hours ? `${hours}:` : ""}${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`;
  return <span className="countdown" aria-hidden="true">{text}</span>;
}
