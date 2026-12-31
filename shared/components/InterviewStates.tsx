"use client";

import type { InterviewState } from "@/shared/interview-window";

export type InterviewInfo = {
  state: InterviewState;
  interview_id: string;
  scheduled_at: string | null;
  opens_at: string | null;
  expires_at: string | null;
  pipeline_title: string;
  max_questions: number;
  duration_minutes: number;
  written_questions: string[];
  server_time: string;
};

const SHUT: Partial<Record<InterviewState, { title: string; body: string }>> = {
  completed: { title: "Interview finished", body: "Your answers are saved and the room is locked. The hiring team will read them and get back to you. You can close this page." },
  expired: { title: "You've missed this interview", body: "The time to start it has passed. Contact the hiring team if you'd like another slot." },
  cancelled: { title: "This interview was cancelled", body: "The hiring team called it off. Your application is still open, and they'll be in touch if they set a new time." },
  closed: { title: "This interview is no longer needed", body: "The hiring team has already made a decision on your application. You can see it on your applications page." }
};

/** The interview room from outside. The doors open for the slot, and shut for good when it's over. */
export function Doorway({ open, lamp, plate, children }: { open: boolean; lamp?: boolean; plate?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="doorway" data-doors={open ? "open" : "shut"} data-lamp={lamp ? "on" : undefined}>
      {open && <div className="doorway-inside">{children}</div>}
      <div className="door door-l" aria-hidden="true" />
      <div className="door door-r" aria-hidden="true" />
      {!open && <div className="door-plate"><div className="door-sign"><span className="door-lamp" aria-hidden="true" />{plate}</div></div>}
    </section>
  );
}

/** For any link that can't start an interview now, or isn't valid. */
export function ShutRoom({ state, error }: { state?: InterviewState; error?: string }) {
  const shut = state && SHUT[state];
  return (
    <div className="shell">
      <Doorway open={false} plate={<><h1>{shut?.title || "This link doesn't work"}</h1><p>{shut?.body || error || "Check that you've copied the whole link from your email."}</p></>} />
    </div>
  );
}
