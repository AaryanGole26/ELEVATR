"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AuthGuard } from "@/shared/components/AuthGuard";
import { CandidateSheet, type SheetTab } from "@/shared/components/CandidateSheet";
import { DecideDialog, UpdatesDialog, UploadDialog } from "@/shared/components/PipelineDialogs";
import { PipelineForm } from "@/shared/components/PipelineForm";
import { Alert, Dialog, Empty, Lift, Loading, Notice, errorText, fetchJson, sendJson, useToast } from "@/shared/components/ui";
import { formatDate, formatDateTime, plural } from "@/shared/format";
import { candidateName, type Candidate, type PipelineDetail } from "@/shared/pipeline-types";

type PipelineData = { pipeline: PipelineDetail; applications: Candidate[] };
type OpenDialog = "upload" | "updates" | "decide" | "edit" | null;

const FILTERS: Array<{ id: string; label: string; statuses: string[] | null }> = [
  { id: "all", label: "Everyone", statuses: null },
  { id: "below", label: "Below minimum", statuses: ["pending", "screened"] },
  { id: "shortlisted", label: "Shortlisted", statuses: ["shortlisted"] },
  { id: "interview", label: "Interview", statuses: ["interview"] },
  { id: "interviewed", label: "Interviewed", statuses: ["interviewed"] },
  { id: "selected", label: "Selected", statuses: ["selected"] },
  { id: "rejected", label: "Not selected", statuses: ["rejected"] }
];

export default function PipelinePage() {
  return <AuthGuard requiredRole="hr"><Content /></AuthGuard>;
}

function Content() {
  const pipelineId = useParams().id as string;
  const toast = useToast();
  const [data, setData] = useState<PipelineData | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [sheet, setSheet] = useState<{ id: string; tab: SheetTab } | null>(null);
  const [rescreening, setRescreening] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchJson<PipelineData>(`/api/pipelines/${pipelineId}`));
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }, [pipelineId]);

  // Picks up finished interviews and new applicants without a manual refresh.
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const applications = useMemo(() => [...(data?.applications || [])].sort((a, b) => (b.interview?.score ?? -1) - (a.interview?.score ?? -1) || b.score - a.score), [data]);
  const visible = useMemo(() => {
    const statuses = FILTERS.find((item) => item.id === filter)?.statuses;
    return statuses ? applications.filter((app) => statuses.includes(app.status)) : applications;
  }, [applications, filter]);
  const chosen = applications.filter((app) => selected.has(app.id));
  const open = sheet && applications.find((app) => app.id === sheet.id);

  if (!data) {
    return <div className="shell">{error ? <Notice title="This pipeline isn't available" action={<Link className="btn" href="/hr">Back to hiring</Link>}><p>{error}</p></Notice> : <Loading label="Loading the pipeline" />}</div>;
  }
  const { pipeline } = data;

  const save = (values: object) => sendJson<{ rescreened: number }>(`/api/pipelines/${pipelineId}`, "PATCH", values);

  const toggleOpen = async () => {
    try {
      await save({ job_title: pipeline.job_title, jd_text: pipeline.jd_text, tags: pipeline.tags || [], threshold: pipeline.threshold, is_active: !pipeline.is_active });
      toast("success", pipeline.is_active ? "Closed to new applicants." : "Open to applicants again.");
      await load();
    } catch (err) {
      toast("error", errorText(err));
    }
  };

  const rescreen = async () => {
    setRescreening(true);
    try {
      const { updated } = await sendJson<{ updated: number }>(`/api/pipelines/${pipelineId}/rescreen`, "POST");
      toast("success", `Screened ${plural(updated, "resume")} again. Nobody changed stage.`);
      await load();
    } catch (err) {
      toast("error", errorText(err));
    } finally {
      setRescreening(false);
    }
  };

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const allVisible = visible.length > 0 && visible.every((app) => selected.has(app.id));
  const outdated = applications.some((app) => !app.screening);

  const finish = async () => {
    setSelected(new Set());
    await load();
  };

  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <Link href="/hr" className="back">Hiring</Link>
          <h1>{pipeline.job_title}</h1>
          <p>
            <span className={`pill ${pipeline.is_active ? "pill-ok" : ""}`} style={{ marginRight: 10 }}>{pipeline.is_active ? "Open" : "Closed"}</span>
            Shortlists at a match of {pipeline.threshold} or more
          </p>
        </div>
        <div className="row">
          <button type="button" className="btn btn-2" onClick={() => setDialog("edit")}>Edit</button>
          <button type="button" className="btn btn-2" onClick={toggleOpen}>{pipeline.is_active ? "Close position" : "Reopen position"}</button>
          <button type="button" className="btn btn-2" onClick={() => setDialog("upload")}>Upload resumes</button>
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {outdated && (
        <div style={{ marginBottom: 16 }}>
          <Alert kind="info">
            <span className="row-between">Some resumes were screened before match details were kept.
              <button type="button" className="btn btn-2 btn-sm" onClick={rescreen} disabled={rescreening}>{rescreening ? "Screening" : "Screen again"}</button>
            </span>
          </Alert>
        </div>
      )}

      <section className="panel" aria-label="Candidates">
        <div className="filters" role="group" aria-label="Filter by stage">
          {FILTERS.map((item) => (
            <button key={item.id} type="button" className="filter" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              <span className="num">{item.statuses ? applications.filter((app) => item.statuses!.includes(app.status)).length : applications.length}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <div className="panel-head">
          <span className={chosen.length ? "" : "soft"} role="status">{chosen.length ? `${plural(chosen.length, "candidate")} ticked` : "Tick candidates to act on some of them, or act on everyone."}</span>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => setDialog("updates")} disabled={applications.length === 0}>Send updates</button>
            <button type="button" className="btn btn-2 btn-sm" onClick={() => setDialog("decide")} disabled={applications.length === 0}>Decide</button>
          </div>
        </div>

        {applications.length === 0 ? (
          <Empty title="No candidates yet">
            <p>They show up here when they apply. You can also upload resumes you already have.</p>
            <button type="button" className="btn" onClick={() => setDialog("upload")}>Upload resumes</button>
          </Empty>
        ) : visible.length === 0 ? (
          <Empty title="Nobody at this stage" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 52 }}>
                    <input type="checkbox" aria-label="Tick everyone shown" checked={allVisible} onChange={() => setSelected(allVisible ? new Set() : new Set(visible.map((app) => app.id)))} />
                  </th>
                  <th>Candidate</th><th>Stage</th><th>Match</th><th>Interview</th><th>Applied</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((app) => (
                  <tr key={app.id} data-selected={selected.has(app.id) ? "" : undefined}>
                    <td><input type="checkbox" aria-label={`Tick ${candidateName(app)}`} checked={selected.has(app.id)} onChange={() => toggle(app.id)} /></td>
                    <td>
                      <button type="button" className="cell-main" onClick={() => setSheet({ id: app.id, tab: "match" })}>{candidateName(app)}</button>
                      {!app.email && <><br /><small>No email on this resume</small></>}
                    </td>
                    <td><Lift status={app.status} /></td>
                    <td className="num">{app.score}</td>
                    <td><InterviewCell app={app} onOpen={() => setSheet({ id: app.id, tab: "interview" })} /></td>
                    <td className="nowrap">{formatDate(app.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {open && <CandidateSheet key={open.id} candidate={open} initialTab={sheet!.tab} onClose={() => setSheet(null)} onChanged={load} />}
      {dialog === "upload" && <UploadDialog pipelineId={pipelineId} onClose={() => setDialog(null)} onDone={load} />}
      {dialog === "updates" && <UpdatesDialog pipeline={pipeline} candidates={chosen.length ? chosen : applications} partial={chosen.length > 0} onClose={() => setDialog(null)} onDone={finish} />}
      {dialog === "decide" && <DecideDialog pipelineId={pipelineId} chosen={chosen} candidates={applications} onClose={() => setDialog(null)} onDone={finish} />}
      {dialog === "edit" && (
        <Dialog title="Edit pipeline" onClose={() => setDialog(null)}>
          <PipelineForm
            initial={{ job_title: pipeline.job_title, jd_text: pipeline.jd_text, tags: pipeline.tags || [], threshold: pipeline.threshold }}
            submitLabel="Save changes"
            note="If you change the description, every resume is screened again. Nobody moves stage."
            onCancel={() => setDialog(null)}
            onSubmit={async (values) => {
              const { rescreened } = await save(values);
              toast("success", rescreened ? `Saved, and ${plural(rescreened, "resume")} screened again.` : "Changes saved.");
              setDialog(null);
              await load();
            }}
          />
        </Dialog>
      )}
    </div>
  );
}

function InterviewCell({ app, onOpen }: { app: Candidate; onOpen: () => void }) {
  const { interview } = app;
  if (!interview) {
    return app.status === "shortlisted" ? <button type="button" className="link-btn" onClick={onOpen}>Book</button> : <span className="soft">None</span>;
  }
  if (interview.state === "in_progress") return <button type="button" className="pill pill-live" style={{ border: 0, cursor: "pointer" }} onClick={onOpen}>Happening now</button>;
  if (interview.score !== null) return <button type="button" className="link-btn num" onClick={onOpen} aria-label={`Interview score ${interview.score}, open review`}>{interview.score}</button>;
  const label = interview.state === "completed"
    ? interview.unfinished ? "Didn't finish" : interview.evaluation_status === "queued" || interview.evaluation_status === "running" ? "Being scored" : "Review"
    : interview.state === "expired" ? "Missed"
      : interview.state === "closed" || interview.state === "cancelled" ? "Closed"
        : interview.scheduled_at ? formatDateTime(interview.scheduled_at) : "Any time";
  return <button type="button" className="link-btn nowrap" onClick={onOpen}>{label}</button>;
}
