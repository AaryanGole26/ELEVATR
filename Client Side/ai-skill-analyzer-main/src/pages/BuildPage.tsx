import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { download, errorText, listTemplates, parseResume, renderResume, session, type Resume, type Template } from "@/lib/api";

const DRAFT = "elevatr-resume-draft";
const PREVIEW_DELAY_MS = 700;

const EMPTY: Resume = {
  personalInfo: { name: "", email: "", phone: "", location: "", linkedin: "", github: "", website: "" },
  summary: "",
  workExperience: [],
  projects: [],
  education: [],
  skills: [],
  certifications: []
};

type ListKey = "workExperience" | "projects" | "education" | "certifications";
type FieldSpec = { key: string; label: string; wide?: boolean; lines?: number; hint?: string };

const CONTACT: FieldSpec[] = [
  { key: "name", label: "Name", wide: true }, { key: "email", label: "Email" }, { key: "phone", label: "Phone" },
  { key: "location", label: "Location" }, { key: "linkedin", label: "LinkedIn" }, { key: "github", label: "GitHub" }, { key: "website", label: "Website" }
];

const LISTS: Record<ListKey, { title: string; add: string; noun: string; blank: Record<string, string>; fields: FieldSpec[] }> = {
  workExperience: {
    title: "Experience", add: "Add a job", noun: "job",
    blank: { title: "", company: "", location: "", startDate: "", endDate: "", description: "" },
    fields: [
      { key: "title", label: "Job title" }, { key: "company", label: "Company" }, { key: "startDate", label: "Started" }, { key: "endDate", label: "Ended", hint: "Or write Present" },
      { key: "description", label: "What you did", wide: true, lines: 5, hint: "One point per line. Start with what you did, and add a number where you have one." }
    ]
  },
  projects: {
    title: "Projects", add: "Add a project", noun: "project",
    blank: { name: "", technologies: "", url: "", endDate: "", description: "" },
    fields: [
      { key: "name", label: "Project name" }, { key: "url", label: "Link" }, { key: "technologies", label: "Built with", wide: true },
      { key: "description", label: "What it does and what you did", wide: true, lines: 4, hint: "One point per line" }
    ]
  },
  education: {
    title: "Education", add: "Add education", noun: "education entry",
    blank: { degree: "", institution: "", startDate: "", endDate: "", gpa: "", description: "" },
    fields: [
      { key: "degree", label: "Degree or course" }, { key: "institution", label: "School or university" },
      { key: "startDate", label: "Started" }, { key: "endDate", label: "Finished" }, { key: "gpa", label: "Grade" }
    ]
  },
  certifications: {
    title: "Certifications", add: "Add a certification", noun: "certification",
    blank: { name: "", issuer: "", issueDate: "" },
    fields: [{ key: "name", label: "Name" }, { key: "issuer", label: "Issued by" }, { key: "issueDate", label: "Date" }]
  }
};

const isEmpty = (resume: Resume) => JSON.stringify(resume) === JSON.stringify(EMPTY);

export default function BuildPage() {
  const [resume, setResume] = useState<Resume>(() => session.read<Resume>(DRAFT) || EMPTY);
  const [skillsText, setSkillsText] = useState(() => resume.skills.map((skill) => skill.name).join(", "));
  const [templates, setTemplates] = useState<Template[]>([]);
  const [template, setTemplate] = useState("modern");
  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listTemplates().then(setTemplates).catch((err) => setError(errorText(err)));
  }, []);

  // The preview is the real PDF, so what is on screen is exactly what gets downloaded.
  useEffect(() => {
    session.write(DRAFT, resume);
    if (isEmpty(resume)) {
      setPreview(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const blob = await renderResume(template, resume, controller.signal);
        setPreview({ url: URL.createObjectURL(blob), blob });
        setError("");
      } catch (err) {
        if (!controller.signal.aborted) setError(errorText(err));
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [resume, template]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    setError("");
    try {
      const parsed = await parseResume(file);
      setResume({ ...EMPTY, ...parsed });
      setSkillsText(parsed.skills.map((skill) => skill.name).join(", "));
      setImported(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImporting(false);
    }
  };

  const editList = (key: ListKey, change: (items: Array<Record<string, string>>) => Array<Record<string, string>>) =>
    setResume((current) => ({ ...current, [key]: change(current[key] as Array<Record<string, string>>) }));

  const clear = () => {
    if (!window.confirm("Clear everything you've entered?")) return;
    setResume(EMPTY);
    setSkillsText("");
    setImported(false);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Build a resume</h1>
          <p>One column and plain headings, so people and hiring software can both read it. Your draft stays in this tab.</p>
        </div>
        <div className="row">
          <input ref={picker} type="file" accept=".pdf,.docx" hidden onChange={importFile} aria-label="Resume to import" />
          <button type="button" className="btn btn-2" onClick={() => picker.current?.click()} disabled={importing}>{importing ? "Importing" : "Import a resume"}</button>
          {!isEmpty(resume) && <button type="button" className="btn btn-2" onClick={clear}>Clear</button>}
        </div>
      </div>
      {imported && <div className="alert alert-info notice" role="status">Imported. Check every field: reading a resume isn&apos;t exact, and dates and job titles can end up in the wrong place.</div>}
      {error && <div className="alert alert-error notice" role="alert">{error}</div>}

      <div className="builder">
        <form className="stack-lg" onSubmit={(event) => event.preventDefault()}>
          <Section title="Contact">
            <Fields id="contact" specs={CONTACT} values={resume.personalInfo} onChange={(key, value) => setResume((current) => ({ ...current, personalInfo: { ...current.personalInfo, [key]: value } }))} />
          </Section>
          <Section title="Summary">
            <Fields id="summary" specs={[{ key: "summary", label: "Two or three sentences", wide: true, lines: 3, hint: "What you do, what you're good at, and what you want next. Skip it if you'd rather." }]} values={{ summary: resume.summary }} onChange={(_, value) => setResume((current) => ({ ...current, summary: value }))} />
          </Section>
          {(Object.keys(LISTS) as ListKey[]).slice(0, 3).map((key) => <ListSection key={key} listKey={key} items={resume[key] as Array<Record<string, string>>} onEdit={(change) => editList(key, change)} />)}
          <Section title="Skills">
            <div className="field">
              <label htmlFor="skills">Separated by commas</label>
              <textarea id="skills" rows={3} value={skillsText} onChange={(event) => {
                setSkillsText(event.target.value);
                setResume((current) => ({ ...current, skills: event.target.value.split(",").map((name) => ({ name: name.trim() })).filter((skill) => skill.name) }));
              }} />
              <small>List what you could answer an interview question about.</small>
            </div>
          </Section>
          <ListSection listKey="certifications" items={resume.certifications} onEdit={(change) => editList("certifications", change)} />
        </form>

        <aside className="preview">
          <div className="row-between">
            <div className="row">
              <label htmlFor="template" className="label">Layout</label>
              <select id="template" value={template} onChange={(event) => setTemplate(event.target.value)}>
                {templates.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </div>
            <button type="button" className="btn" disabled={!preview} onClick={() => preview && download(preview.blob, `${resume.personalInfo.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "my"}-resume.pdf`)}>Download PDF</button>
          </div>
          {preview
            ? <iframe className="frame" title="Preview of your resume" src={`${preview.url}#toolbar=0&navpanes=0&view=FitH`} />
            : <div className="frame sheet"><p>Your resume appears here as you type.</p></div>}
        </aside>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel"><div className="panel-head"><h2>{title}</h2></div><div className="panel-body">{children}</div></section>;
}

function Fields({ id, specs, values, onChange }: { id: string; specs: FieldSpec[]; values: Record<string, string>; onChange: (key: string, value: string) => void }) {
  return (
    <div className="field-grid">
      {specs.map((spec) => {
        const inputId = `${id}-${spec.key}`;
        const props = { id: inputId, value: values[spec.key] || "", onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(spec.key, event.target.value) };
        return (
          <div key={spec.key} className={`field ${spec.wide ? "wide" : ""}`}>
            <label htmlFor={inputId}>{spec.label}</label>
            {spec.lines ? <textarea rows={spec.lines} {...props} /> : <input type="text" {...props} />}
            {spec.hint && <small>{spec.hint}</small>}
          </div>
        );
      })}
    </div>
  );
}

function ListSection({ listKey, items, onEdit }: { listKey: ListKey; items: Array<Record<string, string>>; onEdit: (change: (items: Array<Record<string, string>>) => Array<Record<string, string>>) => void }) {
  const list = LISTS[listKey];
  const move = (index: number, by: number) => onEdit((current) => {
    const next = [...current];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    return next;
  });
  return (
    <Section title={list.title}>
      {items.map((item, index) => (
        <fieldset key={index} className="entry">
          <legend className="sr-only">{list.noun} {index + 1}</legend>
          <Fields id={`${listKey}-${index}`} specs={list.fields} values={item} onChange={(key, value) => onEdit((current) => current.map((entry, position) => (position === index ? { ...entry, [key]: value } : entry)))} />
          <div className="row">
            {index > 0 && <button type="button" className="link-btn" onClick={() => move(index, -1)}>Move up</button>}
            {index < items.length - 1 && <button type="button" className="link-btn" onClick={() => move(index, 1)}>Move down</button>}
            <button type="button" className="link-btn" onClick={() => onEdit((current) => current.filter((_, position) => position !== index))}>Remove this {list.noun}</button>
          </div>
        </fieldset>
      ))}
      <button type="button" className="btn btn-2" onClick={() => onEdit((current) => [...current, { ...list.blank }])}>{list.add}</button>
    </Section>
  );
}
