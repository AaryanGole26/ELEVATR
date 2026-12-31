import { useNavigate } from "react-router-dom";
import JobForm, { type JobInput } from "@/components/JobForm";
import { analyzeResume, session } from "@/lib/api";

export default function CheckPage() {
  const navigate = useNavigate();

  const check = async ({ file, description, title }: JobInput) => {
    const result = await analyzeResume(file, description);
    session.write("elevatr-check", { result, title, fileName: file.name });
    navigate("/results");
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Check your resume against a job</h1>
          <p>See what a recruiter&apos;s screening would find, with the line behind every match. Your file is read once and isn&apos;t kept.</p>
        </div>
      </div>
      <JobForm action="Check my resume" working="Reading your resume" onSubmit={check} />
    </>
  );
}
