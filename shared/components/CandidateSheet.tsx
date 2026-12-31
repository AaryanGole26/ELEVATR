'use client';

import { useEffect, useState } from 'react';
import { EvaluationContent } from '@/shared/components/EvaluationDialog';
import { SlotFields, newSlot, slotPayload } from '@/shared/components/SlotFields';
import { Alert, Confirm, Dialog, Lift, Loading, errorText, fetchJson, sendJson, useToast } from '@/shared/components/ui';
import { formatDate, formatDateTime, localTimezone } from '@/shared/format';
import { candidateName, type Candidate } from '@/shared/pipeline-types';

export type SheetTab = 'match' | 'interview' | 'resume';
const TABS: Array<[SheetTab, string]> = [['match', 'Match'], ['interview', 'Interview'], ['resume', 'Resume']];

/** Everything about one candidate, beside the list they came from. */
export function CandidateSheet({ candidate, initialTab, onClose, onChanged }: {
  candidate: Candidate;
  initialTab: SheetTab;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [tab, setTab] = useState<SheetTab>(initialTab);
  return (
    <Dialog
      side
      title={candidateName(candidate)}
      subtitle={<span className="row" style={{ marginTop: 6 }}><Lift status={candidate.status} /><span>Applied {formatDate(candidate.created_at)}</span></span>}
      onClose={onClose}
    >
      <div className="tabs" role="tablist" aria-label="Candidate details">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" className="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TABS.find(([id]) => id === tab)?.[1]}>
        {tab === 'match' && <MatchTab candidate={candidate} onChanged={onChanged} />}
        {tab === 'interview' && <InterviewTab key={candidate.interview?.id} candidate={candidate} onChanged={onChanged} />}
        {tab === 'resume' && <ResumeTab candidate={candidate} onDeleted={async () => { onClose(); await onChanged(); }} />}
      </div>
    </Dialog>
  );
}

function MatchTab({ candidate, onChanged }: { candidate: Candidate; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { screening } = candidate;

  const move = async (status: string, message: string) => {
    setBusy(true);
    try {
      await sendJson(`/api/applications/${candidate.id}`, 'PATCH', { status });
      toast('success', message);
      await onChanged();
    } catch (err) {
      toast('error', errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="score">
        <span className="num">{candidate.score}</span>
        <p>{screening?.feedback || 'This resume was screened before match details were kept. Use "Screen again" on the pipeline to fill them in.'}</p>
      </div>

      {['screened', 'pending', 'rejected'].includes(candidate.status) && (
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => move('shortlisted', 'Moved to the shortlist. No email was sent.')}>Shortlist anyway</button>
          <small>A score is a starting point. You can overrule it.</small>
        </div>
      )}
      {candidate.status === 'shortlisted' && (
        <div className="row"><button type="button" className="btn btn-2 btn-sm" disabled={busy} onClick={() => move('screened', 'Taken off the shortlist. No email was sent.')}>Take off the shortlist</button></div>
      )}

      {screening && screening.matched.length > 0 && (
        <section>
          <h3>Found on the resume</h3>
          <ul className="evidence">
            {screening.matched.map((item) => (
              <li key={item.name}>
                <strong>{item.name}<small>{[item.required ? 'Required' : 'Nice to have', item.strength === 'listed' ? 'only listed as a skill' : ''].filter(Boolean).join(', ')}</small></strong>
                <q>{item.evidence}</q>
              </li>
            ))}
          </ul>
        </section>
      )}
      {screening && screening.missing.length > 0 && (
        <section>
          <h3 style={{ marginBottom: 10 }}>Not found</h3>
          <div className="row" style={{ gap: 6 }}>
            {screening.missing.map((item) => <span key={item.name} className="tag">{item.name}{!item.required && ' (nice to have)'}</span>)}
          </div>
        </section>
      )}
    </div>
  );
}

function InterviewTab({ candidate, onChanged }: { candidate: Candidate; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const { interview } = candidate;
  const [booking, setBooking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!candidate.email) return <AddEmail candidate={candidate} onChanged={onChanged} />;

  const decided = candidate.status === 'selected' || candidate.status === 'rejected';
  const upcoming = interview && (interview.state === 'early' || interview.state === 'ready');
  const finished = interview?.state === 'completed';

  if (booking) {
    return <BookingForm candidate={candidate} retake={!!finished} onCancel={() => setBooking(false)} onBooked={async () => { setBooking(false); await onChanged(); }} />;
  }

  const cancel = async () => {
    setBusy(true);
    try {
      const { email_sent } = await fetchJson<{ email_sent: boolean }>(`/api/interviews/${interview!.id}?timezone=${encodeURIComponent(localTimezone())}`, { method: 'DELETE' });
      toast('success', email_sent ? 'Interview cancelled, and the candidate has been told.' : "Interview cancelled. No email went out, so let the candidate know.");
      setCancelling(false);
      await onChanged();
    } catch (err) {
      toast('error', errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (upcoming) {
    return (
      <div className="stack">
        <dl className="facts">
          <dt>When</dt><dd><strong>{interview.scheduled_at ? formatDateTime(interview.scheduled_at) : 'Whenever suits them'}</strong></dd>
          {interview.expires_at && <><dt>Must start before</dt><dd>{formatDateTime(interview.expires_at)}</dd></>}
          <dt>Length</dt><dd>Up to {interview.duration_minutes} minutes and {interview.max_questions} questions</dd>
          <dt>Email</dt><dd>{candidate.last_notified_status === 'interview' ? 'Sent' : 'Not sent. Share the link yourself.'}</dd>
        </dl>
        {interview.link && <CopyLink link={interview.link} />}
        <div className="row">
          <button type="button" className="btn btn-2" onClick={() => setBooking(true)}>Move interview</button>
          <button type="button" className="btn btn-bad" onClick={() => setCancelling(true)}>Cancel interview</button>
        </div>
        {cancelling && (
          <Confirm title="Cancel this interview?" action="Cancel interview" danger busy={busy} onConfirm={cancel} onCancel={() => setCancelling(false)}>
            <p>The link stops working, and {candidate.email} gets an email. They go back to the shortlist.</p>
          </Confirm>
        )}
      </div>
    );
  }

  if (interview?.state === 'in_progress') {
    return <Alert kind="info">This interview is happening now. The transcript and score appear here when it ends.</Alert>;
  }

  return (
    <div className="stack-lg">
      {finished && !interview.unfinished && <EvaluationContent interviewId={interview.id} onChanged={onChanged} />}
      {finished && interview.unfinished && <Alert kind="warning">The candidate started this interview but didn&apos;t finish. Any answers are still on their way from the interview service, so check back in a few minutes.</Alert>}
      {interview?.state === 'expired' && <Alert kind="warning">The candidate didn&apos;t start in time. Their link has closed.</Alert>}
      {decided ? !finished && <p className="soft">This candidate has a final decision, so there&apos;s no interview to book.</p> : (
        <div className="row-between">
          <p className="soft grow">{finished ? 'This room is locked. If something went wrong for the candidate, you can give them another one.' : interview ? '' : 'No interview booked yet.'}</p>
          <button type="button" className={`btn ${finished ? 'btn-2' : ''}`} onClick={() => setBooking(true)}>{finished ? 'Offer a retake' : interview ? 'Book a new slot' : 'Book interview'}</button>
        </div>
      )}
    </div>
  );
}

function BookingForm({ candidate, retake, onBooked, onCancel }: { candidate: Candidate; retake: boolean; onBooked: () => Promise<void>; onCancel: () => void }) {
  const toast = useToast();
  const moving = !!candidate.interview?.link;
  const [slot, setSlot] = useState(() => newSlot(candidate.interview));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { email_sent } = await sendJson<{ email_sent: boolean }>('/api/interviews', 'POST', {
        application_id: candidate.id, duration_minutes: slot.minutes, max_questions: slot.questions, retake, ...slotPayload(slot)
      });
      const done = moving ? 'Interview moved' : 'Interview booked';
      toast('success', email_sent ? `${done}, and the candidate has been emailed.` : `${done}. No email went out, so copy the link and send it yourself.`);
      await onBooked();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={submit}>
      {error && <Alert>{error}</Alert>}
      {retake && <Alert kind="info">The first interview stays on record. This creates a second one.</Alert>}
      <SlotFields value={slot} onChange={setSlot} disabled={busy} />
      <div className="dialog-foot">
        <button type="button" className="btn btn-2" onClick={onCancel} disabled={busy}>Back</button>
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving' : moving ? 'Move interview' : 'Book interview'}</button>
      </div>
    </form>
  );
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="field">
      <label htmlFor="interview-link">Interview link</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input id="interview-link" type="text" readOnly value={link} onFocus={(event) => event.target.select()} />
        <button type="button" className="btn btn-2" onClick={async () => {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        }}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <small>Personal to this candidate. Anyone with it can take the interview.</small>
    </div>
  );
}

function AddEmail({ candidate, onChanged }: { candidate: Candidate; onChanged: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="form" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      try {
        await sendJson(`/api/applications/${candidate.id}`, 'PATCH', { email });
        await onChanged();
      } catch (err) {
        setError(errorText(err));
        setBusy(false);
      }
    }}>
      <p>There was no email address on this resume. Add one to book an interview.</p>
      {error && <Alert>{error}</Alert>}
      <div className="field">
        <label htmlFor="candidate-email">Candidate&apos;s email</label>
        <input id="candidate-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} required />
      </div>
      <div><button type="submit" className="btn" disabled={busy}>Save email</button></div>
    </form>
  );
}

type Resume = { file_name: string | null; content: string; view_url: string | null };

function ResumeTab({ candidate, onDeleted }: { candidate: Candidate; onDeleted: () => Promise<void> }) {
  const toast = useToast();
  const [resume, setResume] = useState<Resume | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchJson<{ resume: Resume }>(`/api/resumes/${candidate.resume_id}`).then((data) => setResume(data.resume)).catch((err) => setError(errorText(err)));
  }, [candidate.resume_id]);

  const remove = async () => {
    setBusy(true);
    try {
      await fetchJson(`/api/resumes/${candidate.resume_id}`, { method: 'DELETE' });
      toast('success', 'Candidate deleted.');
      await onDeleted();
    } catch (err) {
      toast('error', errorText(err));
      setBusy(false);
    }
  };

  if (error) return <Alert>{error}</Alert>;
  if (!resume) return <Loading label="Loading the resume" />;

  return (
    <div className="stack">
      {resume.view_url
        ? <><iframe className="frame" src={`${resume.view_url}#toolbar=0`} title="Resume" /><div><a href={resume.view_url} target="_blank" rel="noreferrer">Open in a new tab</a></div></>
        : <Alert kind="info">Only the text was saved for this resume.</Alert>}
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Text the screening read</summary>
        <div className="doc" style={{ marginTop: 10 }}>{resume.content}</div>
      </details>
      <div><button type="button" className="btn btn-bad btn-sm" onClick={() => setConfirming(true)}>Delete candidate</button></div>
      {confirming && (
        <Confirm title="Delete this candidate?" action="Delete candidate" danger busy={busy} onConfirm={remove} onCancel={() => setConfirming(false)}>
          <p>This removes {candidateName(candidate)}&apos;s resume, application, interviews and reports for good.</p>
        </Confirm>
      )}
    </div>
  );
}
