"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileUp } from "lucide-react";
import { AuthGuard } from "@/shared/components/AuthGuard";
import { Alert, Loading, Notice, errorText, fetchJson } from "@/shared/components/ui";
import { useAuth } from "@/shared/auth-context";
import { MAX_RESUME_BYTES, MAX_RESUME_LABEL } from "@/shared/limits";


type Opportunity = { id: string; title: string; jd_text: string; tags: string[] | null; is_active: boolean; applied: boolean };

export default function ApplyPage() {
  return (
    <AuthGuard requiredRole="candidate">
      <ApplyContent />
    </AuthGuard>
  );
}

function ApplyContent() {
  const params = useParams();
  const { user } = useAuth();
  const pipelineId = params.pipeline_id as string;

  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ status: string } | null>(null);

  useEffect(() => {
    fetchJson<{ opportunity: Opportunity }>(`/api/opportunities/${pipelineId}`)
      .then((data) => setOpportunity(data.opportunity))
      .catch((err) => setLoadError(errorText(err)))
      .finally(() => setLoading(false));
  }, [pipelineId]);

  const selectFile = (selected: File | null) => {
    setFormError("");
    if (selected && selected.size > MAX_RESUME_BYTES) {
      setFile(null);
      setFormError(`That file is larger than ${MAX_RESUME_LABEL}. Please choose a smaller PDF.`);
      return;
    }
    setFile(selected);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) return;

    setSubmitting(true);
    setFormError("");
    try {
      const body = new FormData();
      body.append("pipeline_id", pipelineId);
      body.append("resume", file);
      const data = await fetchJson<{ status: string }>("/api/applications", { method: "POST", body });
      setResult(data);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="shell"><Loading label="Loading this role" /></div>;

  const back = <Link className="btn" href="/dashboard">Go to my applications</Link>;

  if (loadError || !opportunity) {
    return <div className="shell"><Notice title="This role isn't available" action={back}><p>{loadError}</p></Notice></div>;
  }

  if (result) {
    return (
      <div className="shell">
        <Notice title="Application sent" action={back}>
          <p>The hiring team for {opportunity.title} has your resume. We&apos;ll email you when there&apos;s news, and you can follow it from your applications page.</p>
        </Notice>
      </div>
    );
  }

  const unavailable = opportunity.applied
    ? "You've already applied for this role."
    : !opportunity.is_active ? "This role has stopped taking applications." : "";

  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <Link className="back" href="/dashboard">My applications</Link>
          <h1>{opportunity.title}</h1>
          {!!opportunity.tags?.length && <p>{opportunity.tags.join(", ")}</p>}
        </div>
      </div>

      <div className="split-main">
        <section className="panel panel-body">
          <h2 style={{ marginBottom: 12 }}>About the role</h2>
          <p style={{ whiteSpace: "pre-wrap", maxWidth: "72ch" }} className="break">{opportunity.jd_text}</p>
        </section>

        <section className="panel panel-body stack">
          <h2>Apply</h2>
          {unavailable ? (
            <><Alert kind="info">{unavailable}</Alert><div>{back}</div></>
          ) : (
            <form onSubmit={handleSubmit} className="form">
              {formError && <Alert>{formError}</Alert>}
              <p className="soft">Applying as <span className="break">{user?.email}</span></p>
              <label className="drop">
                <input type="file" accept="application/pdf,.pdf" aria-label="Upload your resume as a PDF" onChange={(e) => selectFile(e.target.files?.[0] || null)} disabled={submitting} />
                <FileUp size={26} aria-hidden="true" />
                {file
                  ? <span><strong>{file.name}</strong><small>{(file.size / 1024).toFixed(0)} KB. Choose again to replace it.</small></span>
                  : <span><strong>Add your resume</strong><small>PDF with selectable text, up to {MAX_RESUME_LABEL}</small></span>}
              </label>
              <button type="submit" className="btn btn-block" disabled={submitting || !file}>{submitting ? "Sending" : "Send application"}</button>
              <small>Your resume is compared with the job description automatically. The recruiter sees the result and decides.</small>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
