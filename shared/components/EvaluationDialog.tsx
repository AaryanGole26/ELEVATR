'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Dialog, Loading, errorText, fetchJson, sendJson, useToast } from '@/shared/components/ui';
import { plural } from '@/shared/format';
import { KPI_LABELS, type InterviewEvaluationView } from '@/shared/types';

const EVENT_LABELS: Record<string, string> = {
  left_screen: 'Left the interview screen',
  no_face: 'No face in view',
  several_faces: 'More than one face in view',
  camera_off: 'Camera turned off',
  camera_dark: 'Camera covered or too dark',
  pasted: 'Pasted text into an answer'
};
const POLL_MS = 4000;
const POLL_LIMIT = 45;

/** One finished interview, as HR reads it. */
export function EvaluationDialog({ interviewId, onClose, onChanged }: { interviewId: string; onClose: () => void; onChanged?: () => void }) {
  return (
    <Dialog title="Interview" onClose={onClose} side>
      <EvaluationContent interviewId={interviewId} onChanged={onChanged} />
    </Dialog>
  );
}

export function EvaluationContent({ interviewId, onChanged }: { interviewId: string; onChanged?: () => void }) {
  const toast = useToast();
  const [evaluation, setEvaluation] = useState<InterviewEvaluationView | null>(null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [polls, setPolls] = useState(0);

  const load = useCallback(async () => {
    try {
      const data = await fetchJson<{ evaluation: InterviewEvaluationView }>(`/api/interviews/${interviewId}/details`);
      setEvaluation(data.evaluation);
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [interviewId]);

  useEffect(() => {
    void load();
  }, [load]);

  const status = evaluation?.evaluation_status;
  const scoring = status === 'queued' || status === 'running';
  useEffect(() => {
    if (!scoring || polls >= POLL_LIMIT) return;
    const timer = window.setTimeout(async () => {
      await load();
      setPolls((count) => count + 1);
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [scoring, polls, load]);

  const evaluate = async () => {
    setRetrying(true);
    try {
      const data = await sendJson<{ evaluation_status: string }>(`/api/interviews/${interviewId}/reprocess`, 'POST');
      if (data.evaluation_status === 'complete') toast('success', 'Interview scored.');
      else toast('error', 'The AI is still unavailable. Try again in a few minutes.');
      await load();
      onChanged?.();
    } catch (err) {
      toast('error', errorText(err));
    } finally {
      setRetrying(false);
    }
  };

  if (error) return <Alert>{error}</Alert>;
  if (!evaluation) return <Loading label="Loading the interview" />;

  // The database doesn't keep key order, so areas are listed by weight.
  const order = Object.keys(KPI_LABELS);
  const kpis = Object.entries(evaluation.kpis).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  const written = evaluation.submission_type === 'written';

  return (
    <div className="stack-lg">
      <div className="stack">
        {evaluation.overall_score !== null ? (
          <div className="score"><span className="num">{evaluation.overall_score}</span><p>{evaluation.summary}</p></div>
        ) : scoring && polls < POLL_LIMIT ? (
          <Alert kind="info">The interview is saved and being scored now. This usually takes under a minute.</Alert>
        ) : status === 'no_answers' ? (
          <Alert kind="warning">The candidate joined but didn&apos;t answer any questions, so there&apos;s nothing to score.</Alert>
        ) : (
          <Alert kind="warning">The answers are saved, but the AI hasn&apos;t scored them. You can read the transcript below, or try scoring again.</Alert>
        )}
        <div className="row">
          {evaluation.report_url && <a className="btn btn-2 btn-sm" href={evaluation.report_url} target="_blank" rel="noreferrer">Open PDF report</a>}
          {evaluation.overall_score === null && status !== 'no_answers' && (!scoring || polls >= POLL_LIMIT) && (
            <button type="button" className="btn btn-sm" onClick={evaluate} disabled={retrying}>{retrying ? 'Scoring' : 'Score this interview'}</button>
          )}
        </div>
      </div>

      {kpis.length > 0 && (
        <section className="stack">
          <h3>By area</h3>
          {kpis.map(([key, kpi]) => (
            <div key={key}>
              <div className="row-between"><strong>{KPI_LABELS[key] || key}</strong><span className="num">{kpi.score}</span></div>
              <div className="meter" style={{ margin: '5px 0 8px' }}><i style={{ width: `${kpi.score}%` }} /></div>
              <p className="soft">{kpi.feedback}</p>
              {kpi.quote && <blockquote className="quote" style={{ margin: '6px 0 0' }}>{kpi.quote}</blockquote>}
            </div>
          ))}
        </section>
      )}

      {(evaluation.strengths.length > 0 || evaluation.weaknesses.length > 0) && (
        <div className="split">
          <section><h3 style={{ marginBottom: 8 }}>What went well</h3><ul>{evaluation.strengths.map((item) => <li key={item}>{item}</li>)}</ul></section>
          <section><h3 style={{ marginBottom: 8 }}>What was weaker</h3><ul>{evaluation.weaknesses.map((item) => <li key={item}>{item}</li>)}</ul></section>
        </div>
      )}

      <section>
        <h3 style={{ marginBottom: 10 }}>Session</h3>
        <dl className="facts">
          <dt>Type</dt><dd>{written ? 'Written' : 'Video'}</dd>
          {evaluation.max_questions > 0 && <><dt>Answered</dt><dd>{evaluation.questions_answered} of {evaluation.max_questions}</dd></>}
          {evaluation.active_seconds > 0 && <><dt>Length</dt><dd>{plural(Math.max(1, Math.round(evaluation.active_seconds / 60)), 'minute')}</dd></>}
          {evaluation.completion_reason && !written && <><dt>Ended</dt><dd>{evaluation.completion_reason}</dd></>}
          {!written && (
            <>
              <dt>Noticed</dt>
              <dd>
                {evaluation.proctor_events.length === 0
                  ? evaluation.proctor_violations > 0 ? plural(evaluation.proctor_violations, 'warning') : 'Nothing unusual'
                  : <ul style={{ paddingLeft: 0, listStyle: 'none' }}>{evaluation.proctor_events.map((item, index) => (
                      <li key={index}>{EVENT_LABELS[item.kind] || item.kind} at {Math.floor(item.at_seconds / 60)}:{String(item.at_seconds % 60).padStart(2, '0')}</li>
                    ))}</ul>}
              </dd>
            </>
          )}
        </dl>
        {!written && evaluation.proctor_events.length > 0 && <small style={{ display: 'block', marginTop: 8 }}>These come from the candidate&apos;s browser and can be wrong. They don&apos;t affect the score.</small>}
      </section>

      <section>
        <h3 style={{ marginBottom: 12 }}>Transcript</h3>
        {evaluation.transcript.length === 0 ? <p className="soft">Nothing was recorded.</p> : (
          <div className="transcript">
            {evaluation.transcript.map((turn, index) => (
              <div key={index} data-role={turn.role}><strong>{turn.role === 'candidate' ? 'Candidate' : 'Interviewer'}</strong>{turn.text}</div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
