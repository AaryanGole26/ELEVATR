import { useState } from "react";
import JobForm, { type JobInput } from "@/components/JobForm";
import { runAgents, type AgentRun, type AgentStep } from "@/lib/api";

const AGENTS = ["Evaluator", "Fairness checker", "Skill-gap analyst", "Course recommender", "Interview planner", "Reviewer"];

export default function AgentsPage() {
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [done, setDone] = useState<AgentRun | null>(null);
  const [title, setTitle] = useState("");

  const start = async (input: JobInput) => {
    setSteps([]);
    setDone(null);
    setTitle(input.title);
    try {
      setDone(await runAgents(input.file, input.description, (step) => setSteps((current) => [...current, step])));
    } catch (error) {
      setSteps([]);
      throw error;
    }
  };

  const waiting = done ? [] : AGENTS.filter((agent) => !steps.some((step) => step.agent === agent));

  return (
    <>
      <div className="page-head">
        <div>
          {done && <button type="button" className="link-btn" onClick={() => { setDone(null); setSteps([]); }}>Run another</button>}
          <h1>{done ? title || "Agent review" : "Let six agents review it"}</h1>
          <p>{done ? "Each step below is one agent using one tool, in the order it happened." : "Each agent does one job and shows its work. One scores the resume, one checks the score is fair, and the last one checks the others."}</p>
        </div>
      </div>

      {!done && <JobForm action="Start the agents" working="The agents are working" onSubmit={start} />}

      {steps.length > 0 && (
        <section className="agent-run" aria-live="polite">
          <h2>What the agents did</h2>
          <ol className="panel rows steps">
            {steps.map((step, index) => (
              <li key={index}>
                <div className="row-between"><h3>{step.agent}</h3><code>{step.tool}</code></div>
                <p>{step.summary}.</p>
              </li>
            ))}
            {waiting.map((agent) => <li key={agent} className="soft"><h3>{agent}</h3><p>Waiting</p></li>)}
          </ol>
        </section>
      )}

      {done && <Result run={done} />}
    </>
  );
}

function Result({ run }: { run: AgentRun }) {
  return (
    <div className="split-main">
      <div className="stack-lg">
        <section>
          <div className="section-head"><h2>The decision</h2></div>
          <div className="panel panel-body stack">
            <div className="score"><span className="num">{run.score}</span><p>{run.explanation}</p></div>
            <p className="soft">
              {run.fairness.fair
                ? "The score stays the same with the name, contact details and personal facts hidden."
                : `With personal details showing, this would have scored ${run.fairness.score}. They were hidden, and the resume was scored again.`}
            </p>
          </div>
        </section>
        <section>
          <div className="section-head"><h2>Questions for the interview</h2></div>
          <ol className="panel rows">
            {run.interview.questions.map((item) => (
              <li key={item.question}><h3>{item.topic}</h3><p>{item.question}</p>{item.reason && <p className="soft">{item.reason}</p>}</li>
            ))}
          </ol>
          {run.review.problems.length > 0 && <div className="alert alert-warning notice-below">The reviewer still isn&apos;t happy: {run.review.problems.join(" ")}</div>}
        </section>
      </div>

      <section>
        <div className="section-head"><h2>What would raise the score</h2></div>
        {run.gaps.length === 0 ? <div className="panel panel-body"><p>Nothing missing. Everything the job asks for is there.</p></div> : (
          <ul className="panel rows">
            {run.gaps.map((gap) => (
              <li key={gap.name}>
                <div className="row-between"><h3>{gap.name}</h3><strong>+{gap.points}</strong></div>
                <p className="soft">{gap.listed_only ? "It's in the skills list. Show it in a job or project." : gap.required ? "Required, and not on the resume." : "Nice to have, and not on the resume."}</p>
                {run.courses.find((course) => course.skill === gap.name)?.links.map((link) => (
                  <a key={link.url} className="course" href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
