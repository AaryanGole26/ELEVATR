'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/shared/components/AuthGuard';
import { Alert, Empty, Loading, errorText, fetchJson } from '@/shared/components/ui';
import { formatDate, formatDateTime, formatWhen } from '@/shared/format';
import type { InterviewState } from '@/shared/interview-window';
import { FLOORS, stageOf } from '@/shared/stages';

type Application = {
  id: string;
  status: string;
  score: number;
  created_at: string;
  decided_at: string | null;
  interview: {
    id: string;
    state: InterviewState;
    link: string | null;
    scheduled_at: string | null;
    opens_at: string | null;
    expires_at: string | null;
    duration_minutes: number;
    completed_at: string | null;
    score: number | null;
    report_url: string | null;
  } | null;
  pipeline: { title: string };
};

type Opportunity = { id: string; title: string; tags: string[] | null; created_at: string; applied: boolean; is_active: boolean };

const REFRESH_MS = 60_000;

export default function CandidateDashboard() {
  return <AuthGuard requiredRole="candidate"><Content /></AuthGuard>;
}

function Content() {
  const [applications, setApplications] = useState<Application[] | null>(null);
  const [roles, setRoles] = useState<Opportunity[]>([]);
  const [error, setError] = useState('');
  const [tag, setTag] = useState('');

  const load = useCallback(async () => {
    try {
      const [apps, opportunities] = await Promise.all([
        fetchJson<{ applications: Application[] }>('/api/applications'),
        fetchJson<{ opportunities: Opportunity[] }>('/api/opportunities')
      ]);
      setApplications(apps.applications);
      setRoles(opportunities.opportunities.filter((role) => !role.applied && role.is_active));
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  // Refreshes by itself, so a room that opens while the page is up shows its button.
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const tags = useMemo(() => Array.from(new Set(roles.flatMap((role) => role.tags || []))).sort(), [roles]);
  const visibleRoles = roles.filter((role) => !tag || role.tags?.includes(tag));
  const next = applications
    ?.filter((app) => app.interview?.link)
    .sort((a, b) => deadline(a).localeCompare(deadline(b)))[0];

  if (!applications) return <div className="shell">{error ? <Alert>{error}</Alert> : <Loading label="Loading your applications" />}</div>;

  return (
    <div className="shell">
      <div className="page-head"><div><h1>My applications</h1></div></div>
      {error && <Alert>{error}</Alert>}
      {next && <NextInterview application={next} />}

      <div className="split-main">
        <section>
          {applications.length === 0 ? (
            <div className="panel"><Empty title="You haven't applied anywhere yet"><p>Pick an open role to send your resume.</p></Empty></div>
          ) : (
            <div className="stack">
              {applications.map((app) => <ApplicationPanel key={app.id} app={app} />)}
            </div>
          )}
        </section>

        <section>
          <div className="section-head">
            <h2>Open roles</h2>
            {tags.length > 1 && (
              <select aria-label="Filter roles by tag" style={{ width: 'auto', minHeight: 38 }} value={tag} onChange={(event) => setTag(event.target.value)}>
                <option value="">All tags</option>
                {tags.map((item) => <option key={item}>{item}</option>)}
              </select>
            )}
          </div>
          <div className="panel">
            {visibleRoles.length === 0 ? (
              <Empty title="No open roles right now"><p>New ones appear here as recruiters post them.</p></Empty>
            ) : (
              <ul className="rows">
                {visibleRoles.map((role) => (
                  <li key={role.id}>
                    <article className="row-between">
                      <div className="grow">
                        <h3>{role.title}</h3>
                        <small>{role.tags?.length ? role.tags.join(', ') : `Posted ${formatDate(role.created_at)}`}</small>
                      </div>
                      <Link href={`/apply/${role.id}`} className="btn btn-2 btn-sm" aria-label={`Apply for ${role.title}`}>Apply</Link>
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function deadline(app: Application) {
  return app.interview?.scheduled_at || app.interview?.expires_at || '';
}

function NextInterview({ application }: { application: Application }) {
  const interview = application.interview!;
  const open = interview.state !== 'early';
  const heading = interview.state === 'in_progress' ? 'Your interview is running'
    : interview.scheduled_at ? `Your interview is ${formatWhen(interview.scheduled_at)}`
      : 'You have an interview to take';
  return (
    <section className="doorway" style={{ minHeight: 0, marginBottom: 32 }}>
      <div className="doorway-inside" style={{ minHeight: 0, padding: 'clamp(20px, 4vw, 36px)' }}>
        <div>
          <h2 style={{ fontSize: 'clamp(1.35rem, 3vw, 1.9rem)' }}>{heading}</h2>
          <p style={{ marginTop: 8 }}>
            {application.pipeline.title}. About {interview.duration_minutes} minutes.{' '}
            {interview.state === 'early' && interview.opens_at ? `The room opens ${formatWhen(interview.opens_at)}.`
              : interview.state === 'ready' && interview.expires_at ? `Start before it closes ${formatWhen(interview.expires_at)}.`
                : 'You can rejoin where you left off.'}
          </p>
        </div>
        <a className={`btn ${open ? 'btn-amber' : 'btn-ghost'}`} href={interview.link!}>
          {interview.state === 'in_progress' ? 'Rejoin interview' : open ? 'Take interview' : 'View interview details'}
        </a>
      </div>
    </section>
  );
}

function ApplicationPanel({ app }: { app: Application }) {
  const { floor, label } = stageOf(app.status);
  const rejected = app.status === 'rejected';
  // A rejected application stops on the floor it reached.
  const reached = rejected ? (app.interview?.completed_at ? 4 : app.interview ? 3 : 1) : floor;
  const details: Record<number, string | null> = {
    1: formatDate(app.created_at),
    3: app.interview?.scheduled_at ? formatDateTime(app.interview.scheduled_at) : null,
    4: app.interview?.completed_at ? formatDate(app.interview.completed_at) : null,
    5: app.status === 'selected' && app.decided_at ? formatDate(app.decided_at) : null
  };
  const missed = app.interview?.state === 'expired' && app.status === 'interview';

  return (
    <article className="panel">
      <div className="panel-head">
        <h2>{app.pipeline.title}</h2>
        <span className={`pill ${app.status === 'selected' ? 'pill-ok' : ''}`}>{app.status === 'screened' ? 'In review' : label}</span>
      </div>
      <div className="panel-body stack">
        <ol className="floors" aria-label="Progress">
          {FLOORS.map((name, index) => {
            const position = index + 1;
            return (
              <li key={name} data-on={position <= reached ? '' : undefined} data-here={position === reached && !rejected ? '' : undefined} data-stopped={rejected && position <= reached ? '' : undefined} aria-current={position === reached ? 'step' : undefined}>
                <span>{name}</span>
                {details[position] && <small>{details[position]}</small>}
              </li>
            );
          })}
        </ol>
        {rejected && <p className="soft">The hiring team decided not to go further with this application.</p>}
        {missed && <Alert kind="warning">You didn&apos;t start your interview in time. Contact the hiring team if you&apos;d like another slot.</Alert>}
        <div className="row-between">
          <span className="soft">
            Resume match {app.score} of 100
            {app.interview?.score != null && `, interview ${app.interview.score} of 100`}
          </span>
          {app.interview?.report_url && <a href={app.interview.report_url} target="_blank" rel="noreferrer">My interview report</a>}
        </div>
      </div>
    </article>
  );
}
