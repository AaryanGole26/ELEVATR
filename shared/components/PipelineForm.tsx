'use client';

import { useState } from 'react';
import { Alert, errorText } from '@/shared/components/ui';

export type PipelineValues = { job_title: string; jd_text: string; tags: string[]; threshold: number };

export function PipelineForm({ initial, submitLabel, note, onSubmit, onCancel }: {
  initial?: PipelineValues;
  submitLabel: string;
  note?: string;
  onSubmit: (values: PipelineValues) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial?.job_title ?? '');
  const [description, setDescription] = useState(initial?.jd_text ?? '');
  const [tags, setTags] = useState((initial?.tags ?? []).join(', '));
  const [threshold, setThreshold] = useState(initial?.threshold ?? 60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit({
        job_title: title.trim(),
        jd_text: description.trim(),
        tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        threshold
      });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="form">
      {error && <Alert>{error}</Alert>}
      <div className="field">
        <label htmlFor="job-title">Job title</label>
        <input id="job-title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} required minLength={3} maxLength={100} />
      </div>
      <div className="field">
        <label htmlFor="job-description">Job description</label>
        <textarea id="job-description" rows={9} aria-describedby="jd-hint" value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} required minLength={20} />
        <small id="jd-hint">Put optional skills under a &quot;Nice to have&quot; heading and they&apos;ll count for less.</small>
      </div>
      <div className="fields">
        <div className="field">
          <label htmlFor="job-tags">Tags, separated by commas</label>
          <input id="job-tags" type="text" value={tags} onChange={(e) => setTags(e.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="job-threshold">Minimum match to shortlist</label>
          <input id="job-threshold" type="number" min={0} max={100} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} disabled={busy} required />
        </div>
      </div>
      {note && <small>{note}</small>}
      <div className="dialog-foot">
        <button type="button" className="btn btn-2" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving' : submitLabel}</button>
      </div>
    </form>
  );
}
