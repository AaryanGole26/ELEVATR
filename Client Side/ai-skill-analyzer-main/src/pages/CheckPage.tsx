import { useState, type DragEvent, type FormEvent } from "react";
import { FileUp } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { analyzeResume, errorText, readJobLink, session } from "@/lib/api";

const MAX_BYTES = 10 * 1024 * 1024;
const MIN_DESCRIPTION = 40;

export default function CheckPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [link, setLink] = useState("");
  const [linkState, setLinkState] = useState<{ busy: boolean; error: string }>({ busy: false, error: "" });
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const choose = (chosen?: File) => {
    if (!chosen) return;
    if (!/\.pdf$/i.test(chosen.name)) return setError("That isn't a PDF. Export your resume as a PDF and try again.");
    if (chosen.size > MAX_BYTES) return setError("That file is over 10 MB. Export a smaller PDF and try again.");
    setError("");
    setFile(chosen);
  };

  const fetchLink = async () => {
    setLinkState({ busy: true, error: "" });
    try {
      const job = await readJobLink(link.trim());
      setDescription(job.description);
      setTitle((current) => current || job.title);
      setLinkState({ busy: false, error: "" });
    } catch (err) {
      setLinkState({ busy: false, error: errorText(err) });
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const result = await analyzeResume(file, description);
      session.write("elevatr-check", { result, title: title.trim(), fileName: file.name });
      navigate("/results");
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    choose(event.dataTransfer.files[0]);
  };

  const short = description.trim().length < MIN_DESCRIPTION;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Check your resume against a job</h1>
          <p>See what a recruiter&apos;s screening would find, with the line behind every match. Your file is read once and isn&apos;t kept.</p>
        </div>
      </div>
      <form className="split-main tool-form" onSubmit={submit}>
        <section className="panel panel-body form">
          <h2>The job</h2>
          <div className="field">
            <label htmlFor="description">Job description</label>
            <textarea id="description" rows={14} value={description} onChange={(event) => setDescription(event.target.value)} disabled={busy} required placeholder="Paste the whole thing, including the requirements" />
          </div>
          <details>
            <summary>Or read it from a link</summary>
            <div className="stack">
              <div className="row link-row">
                <input type="url" aria-label="Link to the job listing" placeholder="https://" value={link} onChange={(event) => setLink(event.target.value)} disabled={linkState.busy} />
                <button type="button" className="btn btn-2" onClick={fetchLink} disabled={linkState.busy || !link.trim()}>{linkState.busy ? "Reading" : "Read link"}</button>
              </div>
              {linkState.error && <div className="alert alert-warning" role="alert">{linkState.error}</div>}
            </div>
          </details>
        </section>

        <section className="panel panel-body form">
          <h2>Your resume</h2>
          <label className="drop" data-over={over ? "" : undefined} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
            <input type="file" accept="application/pdf,.pdf" aria-label="Your resume as a PDF" onChange={(event) => choose(event.target.files?.[0])} disabled={busy} />
            <FileUp size={26} aria-hidden="true" />
            {file
              ? <span><strong>{file.name}</strong><small>Choose again to replace it</small></span>
              : <span><strong>Choose or drop a PDF</strong><small>With selectable text, up to 10 MB</small></span>}
          </label>
          <div className="field">
            <label htmlFor="title">Job title</label>
            <input id="title" type="text" value={title} onChange={(event) => setTitle(event.target.value)} disabled={busy} maxLength={150} aria-describedby="title-hint" />
            <small id="title-hint">Optional. It goes on your report.</small>
          </div>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <button type="submit" className="btn btn-lg btn-block" disabled={busy || !file || short}>{busy ? "Reading your resume" : "Check my resume"}</button>
          {(!file || short) && <small>{!file && short ? "Add a job description and your resume to start." : !file ? "Add your resume to start." : "Add the job description to start."}</small>}
        </section>
      </form>
    </>
  );
}
