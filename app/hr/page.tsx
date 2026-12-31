'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/shared/components/AuthGuard';
import { EvaluationDialog } from '@/shared/components/EvaluationDialog';
import { PipelineForm } from '@/shared/components/PipelineForm';
import { Alert, Dialog, Empty, Lift, Loading, errorText, fetchJson, sendJson, useToast } from '@/shared/components/ui';
import { formatDate, formatDateTime, formatWhen, plural } from '@/shared/format';
import type { InterviewState } from '@/shared/interview-window';

type Pipeline = {
  id: string;
  job_title: string;
  tags: string[] | null;
  is_active: boolean;
  created_at: string;
  _stats: { candidates: number; avg_score: number; shortlisted: number };
};
type UpcomingInterview = {
  id: string;
  state: InterviewState;
  scheduled_at: string | null;
  expires_at: string | null;
  candidate_email: string;
  pipeline_id: string;
  pipeline_title: string;
};
type CandidateRecord = {
  application_id: string;
  pipeline_id: string;
  pipeline_title: string;
  email: string;
  status: string;
  score: number;
  interview_id: string | null;
  interview_score: number | null;
  updated_at: string;
};

export default function HiringPage() {
  return <AuthGuard requiredRole="hr"><Content /></AuthGuard>;
}

function Content() {
  const toast = useToast();
  const [data, setData] = useState<{ pipelines: Pipeline[]; interviews: UpcomingInterview[]; records: CandidateRecord[] } | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [evaluationId, setEvaluationId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pipelines, interviews, stats] = await Promise.all([
        fetchJson<{ pipelines: Pipeline[] }>('/api/pipelines'),
        fetchJson<{ interviews: UpcomingInterview[] }>('/api/interviews'),
        fetchJson<{ records: CandidateRecord[] }>('/api/stats')
      ]);
      setData({ pipelines: pipelines.pipelines, interviews: interviews.interviews, records: stats.records });
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) return <div className="shell">{error ? <Alert>{error}</Alert> : <Loading label="Loading your pipelines" />}</div>;
  const { pipelines, interviews, records } = data;

  return (
    <div className="shell">
      <div className="page-head">
        <div><h1>Hiring</h1></div>
        <button type="button" className="btn" onClick={() => setCreating(true)}>New pipeline</button>
      </div>
      {error && <Alert>{error}</Alert>}

      <div className="stack-lg">
        <div className="split-main">
          <section>
            <div className="section-head"><h2>Pipelines</h2></div>
            <div className="panel">
              {pipelines.length === 0 ? (
                <Empty title="Start with a job description">
                  <p>Paste one in, and candidates can apply. You can also upload resumes you already have.</p>
                  <button type="button" className="btn" onClick={() => setCreating(true)}>New pipeline</button>
                </Empty>
              ) : (
                <ul className="rows">
                  {pipelines.map((pipeline) => (
                    <li key={pipeline.id}>
                      <Link href={`/hr/pipeline/${pipeline.id}`} className="row-link">
                        <div className="row-between">
                          <div className="grow">
                            <h3>{pipeline.job_title}</h3>
                            <small>{pipeline.tags?.length ? pipeline.tags.join(', ') : `Created ${formatDate(pipeline.created_at)}`}</small>
                          </div>
                          <span className="soft nowrap">
                            {plural(pipeline._stats.candidates, 'candidate')}{pipeline._stats.shortlisted > 0 && `, ${pipeline._stats.shortlisted} shortlisted`}
                          </span>
                          <span className={`pill ${pipeline.is_active ? 'pill-ok' : ''}`}>{pipeline.is_active ? 'Open' : 'Closed'}</span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section>
            <div className="section-head"><h2>Interviews ahead</h2></div>
            <div className="panel">
              {interviews.length === 0 ? (
                <Empty title="Nothing booked"><p>Interviews you book from a pipeline show up here.</p></Empty>
              ) : (
                <ul className="rows">
                  {interviews.slice(0, 8).map((interview) => (
                    <li key={interview.id}>
                      <Link href={`/hr/pipeline/${interview.pipeline_id}`} className="row-link">
                        <div className="row-between">
                          <strong>{interview.scheduled_at ? formatDateTime(interview.scheduled_at) : 'Any time'}</strong>
                          {interview.state === 'in_progress' && <span className="pill pill-live">Happening now</span>}
                        </div>
                        <div className="break">{interview.candidate_email}</div>
                        <small>
                          {interview.pipeline_title}
                          {!interview.scheduled_at && interview.expires_at && `. Link closes ${formatWhen(interview.expires_at)}`}
                        </small>
                      </Link>
                    </li>
                  ))}
                  {interviews.length > 8 && <li><small>And {interviews.length - 8} more</small></li>}
                </ul>
              )}
            </div>
          </section>
        </div>

        {records.length > 0 && (
          <section>
            <div className="section-head"><h2>Latest candidate activity</h2></div>
            <div className="panel table-wrap">
              <table className="table">
                <thead><tr><th>Candidate</th><th>Pipeline</th><th>Stage</th><th>Match</th><th>Interview</th><th>Updated</th></tr></thead>
                <tbody>
                  {records.slice(0, 25).map((record) => (
                    <tr key={record.application_id}>
                      <td className="break">{record.email || <span className="soft">No email</span>}</td>
                      <td><Link href={`/hr/pipeline/${record.pipeline_id}`}>{record.pipeline_title}</Link></td>
                      <td><Lift status={record.status} /></td>
                      <td className="num">{record.score}</td>
                      <td>
                        {record.interview_id
                          ? <button type="button" className="link-btn" onClick={() => setEvaluationId(record.interview_id)}>{record.interview_score ?? 'Review'}</button>
                          : <span className="soft">{record.status === 'interview' ? 'Booked' : 'None'}</span>}
                      </td>
                      <td className="nowrap">{formatDate(record.updated_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {creating && (
        <Dialog title="New pipeline" subtitle="Resumes are screened against this job description." onClose={() => setCreating(false)}>
          <PipelineForm
            submitLabel="Create pipeline"
            onCancel={() => setCreating(false)}
            onSubmit={async (values) => {
              await sendJson('/api/pipelines', 'POST', values);
              toast('success', 'Pipeline created. Candidates can apply now.');
              setCreating(false);
              await load();
            }}
          />
        </Dialog>
      )}
      {evaluationId && <EvaluationDialog interviewId={evaluationId} onClose={() => setEvaluationId(null)} onChanged={load} />}
    </div>
  );
}
