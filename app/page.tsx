"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/shared/auth-context";
import { Loading } from "@/shared/components/ui";

const FLOORS = [
  { floor: 5, name: "Selected", text: "You make the call. The candidate gets the email." },
  { floor: 4, name: "Reviewed", text: "Read the transcript and the score, with the candidate's own words quoted." },
  { floor: 3, name: "Interview", text: "They join at their slot and talk with an AI interviewer on camera." },
  { floor: 2, name: "Shortlisted", text: "They cleared the minimum match you set for the role." },
  { floor: 1, name: "Applied", text: "Their resume is read against the job description." }
];

const EXAMPLE = [
  { skill: "Python", note: "Required", line: "Built the claims API in Python, handling 40,000 requests a day" },
  { skill: "PostgreSQL", note: "Required", line: "Moved reporting to PostgreSQL and cut the nightly job to 12 minutes" },
  { skill: "Docker", note: "Required, only listed as a skill", line: "Docker, Git, Linux" },
  { skill: "Kafka", note: "Nice to have", line: null }
];

export default function HomePage() {
  const router = useRouter();
  const { user, role, loading } = useAuth();

  useEffect(() => {
    if (user) router.replace(role === "hr" ? "/hr" : "/dashboard");
  }, [user, role, router]);

  if (loading || user) return <div className="shell"><Loading /></div>;

  return (
    <>
      <header className="hero">
        <div className="hero-inner">
          <div className="hero-copy">
            <h1>Give everyone on the shortlist a real interview</h1>
            <p>
              Elevatr reads each resume against the job and shows you the lines that match. Then it books and runs the first interview, so you can spend your time on the people worth meeting.
            </p>
            <div className="row">
              <Link className="btn btn-amber btn-lg" href="/signup?role=hr">Start hiring</Link>
              <Link className="btn btn-ghost btn-lg" href="/signup">Find a role</Link>
            </div>
          </div>
          <div className="shaft">
            <span className="car" aria-hidden="true" />
            <ol reversed aria-label="How a candidate moves through Elevatr">
            {FLOORS.map((item) => (
              <li key={item.floor} data-here={item.floor === 3 ? "" : undefined}>
                <span className="num" aria-hidden="true">{item.floor}</span>
                <div><h2>{item.name}</h2><p>{item.text}</p></div>
              </li>
            ))}
            </ol>
          </div>
        </div>
      </header>

      <div className="home">
        <section>
          <div>
            <h2>Every score comes with its proof</h2>
            <p>A skill shown in a real project counts for more than one named in a list. You see the line behind each match, and what the resume never mentions.</p>
          </div>
          <div className="panel">
            <div className="panel-head">
              <div><h3>Backend engineer</h3><small>An example resume, screened</small></div>
              <span className="num" style={{ fontSize: "2.2rem", lineHeight: 1 }}>81</span>
            </div>
            <div className="panel-body">
              <ul className="evidence">
                {EXAMPLE.map((item) => (
                  <li key={item.skill}>
                    <strong>{item.skill}<small>{item.note}</small></strong>
                    {item.line ? <q>{item.line}</q> : <span className="soft">Not on the resume</span>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section>
          <div>
            <h2>One slot, one interview, then the room locks</h2>
            <p>Here is an 11 am booking. A dropped connection isn&apos;t a problem: the candidate rejoins at the same question, on the same clock.</p>
          </div>
          <div className="window">
            <div><time>10:50</time><strong>Room opens</strong><p>Camera and microphone check</p></div>
            <div><time>11:00</time><strong>Slot starts</strong><p>Latecomers can still get in</p></div>
            <div><time>11:15</time><strong>Doors close</strong><p>Only a candidate already inside carries on</p></div>
            <div><time>Finished</time><strong>Locked</strong><p>No second attempts, unless you offer one</p></div>
          </div>
        </section>

        <section>
          <div>
            <h2>Applying somewhere?</h2>
            <p>Check your resume the way a recruiter&apos;s screen would, before you send it. It&apos;s free, and you don&apos;t need an account.</p>
          </div>
          <div className="row" style={{ alignSelf: "center" }}>
            <Link className="btn btn-lg" href="/resume-tools">Open resume tools</Link>
          </div>
        </section>
      </div>

      <footer className="footer">
        <div>
          <p>Elevatr is built at VCET by Ayush Mayekar, Aaryan Gole, Dnyanesh Panchal, Vaibhav Narute, Tejashree Karekar and Charmi Jani.</p>
          <p>AI scores inform a decision. A person makes it.</p>
        </div>
      </footer>
    </>
  );
}
