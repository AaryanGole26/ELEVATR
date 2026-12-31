import { getClientSideFrontendRoute } from "@/shared/client-side";

export default function ResumeToolsPage() {
  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <h1>Resume tools</h1>
          <p>Free to use, with no account. Each one opens in a new tab.</p>
        </div>
      </div>
      <div className="split">
        <section className="panel panel-body stack">
          <h2>Check your resume against a job</h2>
          <p>See which requirements your resume proves, which it only mentions, and which are missing. It uses the same screening recruiters see here, so the score will match.</p>
          <div><a className="btn" href={getClientSideFrontendRoute("/upload")} target="_blank" rel="noreferrer">Check my resume</a></div>
        </section>
        <section className="panel panel-body stack">
          <h2>Build a resume</h2>
          <p>Import the one you have or start from scratch, pick a layout, and download a PDF that hiring software can read.</p>
          <div><a className="btn" href={getClientSideFrontendRoute("/buildcv")} target="_blank" rel="noreferrer">Build a resume</a></div>
        </section>
      </div>
    </div>
  );
}
