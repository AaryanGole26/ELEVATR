'use client';

import { useMemo, useState } from 'react';
import { FileUp } from 'lucide-react';
import { SlotFields, newSlot, slotPayload } from '@/shared/components/SlotFields';
import { Alert, Dialog, errorText, fetchJson, sendJson, useToast } from '@/shared/components/ui';
import { plural } from '@/shared/format';
import { MAX_RESUME_BYTES, MAX_RESUME_LABEL } from '@/shared/limits';
import { candidateName, nextUpdate, type Candidate, type PipelineDetail } from '@/shared/pipeline-types';

type DialogProps = { onClose: () => void; onDone: () => Promise<void> };

type BatchSummary = { total_received: number; created: number; shortlisted: number; screened: number; failed: Array<{ index: number; file_name: string; reason: string }> };

/** Several small requests instead of one large one, which hosts would refuse. A file over the limit goes alone. */
function groupBySize(files: File[]): File[][] {
  const groups: File[][] = [];
  let size = Infinity;
  for (const file of files) {
    if (size + file.size > MAX_RESUME_BYTES) {
      groups.push([]);
      size = 0;
    }
    groups[groups.length - 1].push(file);
    size += file.size;
  }
  return groups;
}

export function UploadDialog({ pipelineId, onClose, onDone }: DialogProps & { pipelineId: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [summary, setSummary] = useState<BatchSummary | null>(null);

  const upload = async () => {
    setBusy(true);
    setError('');
    setSummary(null);
    try {
      const total: BatchSummary = { total_received: 0, created: 0, shortlisted: 0, screened: 0, failed: [] };
      for (const group of groupBySize(files)) {
        setProgress(total.total_received);
        const body = new FormData();
        group.forEach((file) => body.append('files', file));
        const part = await fetchJson<BatchSummary>(`/api/pipelines/${pipelineId}/batch`, { method: 'POST', body });
        total.failed.push(...part.failed.map((item) => ({ ...item, index: item.index + total.total_received })));
        for (const key of ['total_received', 'created', 'shortlisted', 'screened'] as const) total[key] += part[key];
      }
      setSummary(total);
      setFiles([]);
      await onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Upload resumes" subtitle="Each one is screened against this job. Nobody is emailed." onClose={() => !busy && onClose()}>
      <div className="form">
        {error && <Alert>{error}</Alert>}
        {summary && (
          <Alert kind={summary.failed.length ? 'warning' : 'success'}>
            Added {summary.created} of {summary.total_received}: {summary.shortlisted} shortlisted, {summary.screened} below the minimum.
            {summary.failed.length > 0 && <ul>{summary.failed.map((item) => <li key={item.index}>{item.file_name}: {item.reason}</li>)}</ul>}
          </Alert>
        )}
        <label className="drop">
          <input type="file" accept="application/pdf,.pdf" multiple aria-label="Upload PDF resumes" onChange={(e) => setFiles(Array.from(e.target.files || []))} disabled={busy} />
          <FileUp size={26} aria-hidden="true" />
          <span><strong>{files.length ? plural(files.length, 'file') : 'Choose or drop PDFs'}</strong><small>Up to 100 at a time, {MAX_RESUME_LABEL} each</small></span>
        </label>
        <div className="dialog-foot" style={{ marginTop: 0 }}>
          <button type="button" className="btn btn-2" onClick={onClose} disabled={busy}>{summary ? 'Done' : 'Cancel'}</button>
          <button type="button" className="btn" onClick={upload} disabled={busy || files.length === 0}>{busy ? `Screening ${progress + 1} of ${files.length}` : 'Upload and screen'}</button>
        </div>
      </div>
    </Dialog>
  );
}

type NotifySummary = {
  notified: number;
  unsent_no_email_service: number;
  sent_to: Array<{ application_id: string; email: string; status: string; interview_link?: string; email_sent: boolean }>;
  failures: Array<{ application_id: string; reason: string }>;
};

/** Tells candidates where they stand. Spells out who gets what first, because rejections go out here too. */
export function UpdatesDialog({ pipeline, candidates, partial, onClose, onDone }: DialogProps & { pipeline: PipelineDetail; candidates: Candidate[]; partial: boolean }) {
  const toast = useToast();
  // The list is fixed when the dialog opens, so a background refresh can't change who is about to be emailed.
  const [people] = useState(candidates);
  const [slot, setSlot] = useState(() => newSlot());
  const [resend, setResend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<NotifySummary | null>(null);

  const groups = useMemo(() => {
    const result = { invite: [] as Candidate[], decline: [] as Candidate[], told: [] as Candidate[], no_email: [] as Candidate[], none: [] as Candidate[] };
    for (const person of people) result[nextUpdate(person, pipeline.threshold)].push(person);
    return result;
  }, [people, pipeline.threshold]);
  const invites = [...groups.invite, ...(resend ? groups.told.filter((person) => person.status === 'interview') : [])];
  const declines = [...groups.decline, ...(resend ? groups.told.filter((person) => person.status === 'rejected') : [])];
  const newBookings = invites.filter((person) => !person.interview?.link).length;
  const nothing = invites.length + declines.length === 0;

  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await sendJson<NotifySummary>(`/api/pipelines/${pipeline.id}/notify`, 'POST', {
        application_ids: [...invites, ...declines].map((person) => person.id),
        interview_questions: slot.questions,
        interview_minutes: slot.minutes,
        resend,
        ...slotPayload(slot)
      });
      await onDone();
      if (result.failures.length === 0 && result.unsent_no_email_service === 0) {
        toast('success', `${plural(result.notified, 'email')} sent.`);
        onClose();
      } else {
        setSummary(result);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (summary) {
    const links = summary.sent_to.filter((item) => !item.email_sent && item.interview_link);
    return (
      <Dialog title="Updates" onClose={onClose}>
        <div className="stack">
          {summary.notified > 0 && <Alert kind="success">{plural(summary.notified, 'email')} sent.</Alert>}
          {summary.unsent_no_email_service > 0 && (
            <Alert kind="warning">Email isn&apos;t set up on this server, so {plural(summary.unsent_no_email_service, 'update')} didn&apos;t go out. Stages have moved, and {links.length ? 'the interview links are below for you to share.' : "you'll need to tell them yourself."}</Alert>
          )}
          {summary.failures.length > 0 && (
            <Alert>
              {plural(summary.failures.length, 'candidate')} couldn&apos;t be updated:
              <ul>{summary.failures.map((item) => <li key={item.application_id}>{nameOf(people, item.application_id)}: {item.reason}</li>)}</ul>
            </Alert>
          )}
          {links.length > 0 && <div className="doc" data-testid="unsent-links">{links.map((item) => `${item.email}\n${item.interview_link}`).join('\n\n')}</div>}
          <div className="dialog-foot"><button type="button" className="btn" onClick={onClose}>Done</button></div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Send updates" subtitle={partial ? `To the ${plural(people.length, 'candidate')} you ticked` : 'To everyone who has news waiting'} onClose={() => !busy && onClose()}>
      <form className="form" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {error && <Alert>{error}</Alert>}
        <dl className="facts">
          <dt className="num">{invites.length}</dt><dd>shortlisted, will get an interview invitation</dd>
          <dt className="num">{declines.length}</dt><dd>not going further, will get a rejection email</dd>
          {!resend && groups.told.length > 0 && <><dt className="num">{groups.told.length}</dt><dd>already told, will be skipped</dd></>}
          {groups.no_email.length > 0 && <><dt className="num">{groups.no_email.length}</dt><dd>have no email address, will be skipped. Open them to add one.</dd></>}
        </dl>
        {declines.length > 0 && (
          <details>
            <summary style={{ cursor: 'pointer' }}>See who gets a rejection</summary>
            <ul style={{ marginTop: 8 }}>{declines.map((person) => <li key={person.id} className="break">{candidateName(person)}, match {person.score}</li>)}</ul>
          </details>
        )}
        {newBookings > 0 && <SlotFields value={slot} onChange={setSlot} disabled={busy} />}
        {invites.length > newBookings && <small>{plural(invites.length - newBookings, 'candidate')} already booked will keep their slot.</small>}
        {groups.told.length > 0 && (
          <label className="check"><input type="checkbox" checked={resend} onChange={(event) => setResend(event.target.checked)} disabled={busy} />Email the people who already know, too</label>
        )}
        <div className="dialog-foot" style={{ marginTop: 0 }}>
          <button type="button" className="btn btn-2" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn" disabled={busy || nothing}>{busy ? 'Sending' : nothing ? 'Nothing to send' : `Send ${plural(invites.length + declines.length, 'update')}`}</button>
        </div>
      </form>
    </Dialog>
  );
}

function nameOf(candidates: Candidate[], id: string) {
  const found = candidates.find((candidate) => candidate.id === id);
  return found ? candidateName(found) : 'A candidate';
}

export function DecideDialog({ pipelineId, chosen, candidates, onClose, onDone }: DialogProps & { pipelineId: string; chosen: Candidate[]; candidates: Candidate[] }) {
  const toast = useToast();
  const [ticked] = useState(chosen);
  const [mode, setMode] = useState<'manual' | 'ai'>(chosen.length ? 'manual' : 'ai');
  const [decision, setDecision] = useState<'pass' | 'reject'>('pass');
  const [cutoff, setCutoff] = useState(70);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const target = decision === 'pass' ? 'selected' : 'rejected';
  const scored = candidates.filter((person) => person.interview?.score != null);
  const affected = (mode === 'manual' ? ticked : scored.filter((person) => (decision === 'pass' ? person.interview!.score! >= cutoff : person.interview!.score! < cutoff)))
    .filter((person) => person.status !== target);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      // Always sent as an explicit list, so exactly the people shown here are affected.
      const result = await sendJson<{ selected_count: number; emails_sent: number }>(`/api/pipelines/${pipelineId}/finalize`, 'POST', {
        mode: 'manual', action: decision, selected_application_ids: affected.map((person) => person.id)
      });
      toast('success', `${plural(result.selected_count, 'candidate')} ${decision === 'pass' ? 'selected' : 'rejected'}, ${plural(result.emails_sent, 'email')} sent.`);
      onClose();
      await onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog title="Decide" subtitle="Records a final decision and emails it to each candidate." onClose={() => !busy && onClose()}>
      <form className="form" onSubmit={submit}>
        {error && <Alert>{error}</Alert>}
        <fieldset className="field">
          <legend>Decision</legend>
          <div className="options">
            <label className="option"><input type="radio" name="decision" checked={decision === 'pass'} onChange={() => setDecision('pass')} disabled={busy} /><span><strong>Select</strong></span></label>
            <label className="option"><input type="radio" name="decision" checked={decision === 'reject'} onChange={() => setDecision('reject')} disabled={busy} /><span><strong>Reject</strong></span></label>
          </div>
        </fieldset>
        <fieldset className="field">
          <legend>Who</legend>
          <div className="options">
            <label className="option">
              <input type="radio" name="who" checked={mode === 'manual'} onChange={() => setMode('manual')} disabled={busy || ticked.length === 0} />
              <span><strong>People I ticked</strong><small>{ticked.length ? plural(ticked.length, 'candidate') : 'Tick some in the list first'}</small></span>
            </label>
            <label className="option">
              <input type="radio" name="who" checked={mode === 'ai'} onChange={() => setMode('ai')} disabled={busy} />
              <span><strong>By interview score</strong><small>{scored.length ? `${scored.length} scored` : 'No scores yet'}</small></span>
            </label>
          </div>
        </fieldset>
        {mode === 'ai' && (
          <div className="field">
            <label htmlFor="cutoff">{decision === 'pass' ? 'Scored at least' : 'Scored below'}</label>
            <input id="cutoff" type="number" min={0} max={100} value={cutoff} onChange={(event) => setCutoff(Number(event.target.value))} disabled={busy} />
            <small>AI scores can be wrong. Read the transcripts of anyone close to the line.</small>
          </div>
        )}
        {affected.length > 0 && <ul>{affected.map((person) => <li key={person.id} className="break">{candidateName(person)}{person.interview?.score != null && `, interview ${person.interview.score}`}</li>)}</ul>}
        <div className="dialog-foot" style={{ marginTop: 0 }}>
          <button type="button" className="btn btn-2" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className={`btn ${decision === 'reject' ? 'btn-bad' : ''}`} disabled={busy || affected.length === 0}>
            {affected.length === 0 ? 'Nobody matches' : `${decision === 'pass' ? 'Select' : 'Reject'} ${plural(affected.length, 'candidate')}`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
