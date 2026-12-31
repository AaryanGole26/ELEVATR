"""The hiring workflow: a LangGraph graph whose agents talk only through MCP.

    evaluator -> fairness -> gaps -> courses   -> reviewer -> done
        ^___________|          \\--> interviewer -^  |
                                        ^____________|

Two arrows go backwards. If personal details move the score, the evaluator starts again without
them. If the reviewer finds a problem, the interviewer gets its notes and tries once more.

Agents never call each other or the scoring code. Each one calls a tool on the MCP server and writes
the answer to the shared state, and every call is kept in the trace. That is what makes a result explainable.
"""
import operator
import os
import time
from typing import Annotated, Any, TypedDict

from langgraph.graph import END, START, StateGraph
from mcp import Client

import mcp_server

MAX_REVISIONS = 1


class State(TypedDict, total=False):
    resume_text: str
    job_description: str
    blind: bool
    evaluation: dict
    fairness: dict
    gaps: list
    courses: list
    interview: dict
    review: dict
    revisions: int
    trace: Annotated[list, operator.add]


class ToolFailed(RuntimeError):
    pass


def build(client):
    async def use(agent, tool, arguments, summarise):
        """One MCP call by one agent. Returns the answer and its line in the trace."""
        started = time.perf_counter()
        result = await client.call_tool(tool, arguments)
        if result.is_error:
            raise ToolFailed(f"{tool} failed: {result.content[0].text if result.content else 'no reason given'}")
        answer = result.structured_content
        return answer, [{"agent": agent, "tool": tool, "ms": round((time.perf_counter() - started) * 1000), "summary": summarise(answer)}]

    def inputs(state):
        return {"resume_text": state["resume_text"], "job_description": state["job_description"]}

    def strengths(state):
        return [{key: item[key] for key in ("name", "evidence", "strength")} for item in state["evaluation"]["matched"]]

    def required(state):
        return [{"name": gap["name"], "required": gap["required"]} for gap in state["gaps"] if not gap["listed_only"]]

    async def evaluator(state: State) -> Any:
        answer, trace = await use("Evaluator", "evaluate_resume", inputs(state), lambda found:
            f"{'Scored again without personal details' if state.get('blind') else 'Scored'}: {found['score']}, with {len(found['matched'])} of {len(found['matched']) + len(found['missing'])} skills found")
        return {"evaluation": answer, "trace": trace}

    async def fairness(state: State) -> Any:
        answer, trace = await use("Fairness checker", "check_fairness", inputs(state), lambda found:
            "Hiding the name and personal details changed nothing" if found["fair"]
            else f"Personal details moved the score from {found['score_without_personal_details']} to {found['score']}, so it goes back to be scored without them")
        blind_text = answer.pop("anonymised_text")
        if answer["fair"]:
            # Keep the first finding if this is the second pass: it's the reason the score was redone.
            return {"trace": trace, **({} if state.get("blind") else {"fairness": answer})}
        return {"fairness": answer, "resume_text": blind_text, "blind": True, "trace": trace}

    async def gap_finder(state: State) -> Any:
        answer, trace = await use("Skill-gap analyst", "find_skill_gaps", inputs(state), lambda found:
            f"{len(found['gaps'])} to work on. {found['gaps'][0]['name']} would add the most: {found['gaps'][0]['points']} points" if found["gaps"] else "Nothing missing")
        return {"gaps": answer["gaps"], "trace": trace}

    async def course_finder(state: State) -> Any:
        answer, trace = await use("Course recommender", "recommend_courses", {"skills": [gap["name"] for gap in state["gaps"] if not gap["listed_only"]][:6]}, lambda found:
            f"Found where to learn {len(found['courses'])} skills" if found["courses"] else "No courses needed")
        return {"courses": answer["courses"], "trace": trace}

    async def interviewer(state: State) -> Any:
        notes = state.get("review", {}).get("problems", [])
        answer, trace = await use("Interview planner", "plan_interview", {
            "job_description": state["job_description"], "strengths": strengths(state), "gaps": required(state), "notes": notes,
        }, lambda found: f"{'Rewrote' if notes else 'Wrote'} {len(found['questions'])} questions{' with Gemini' if found['written_by'] == 'gemini' else ''}")
        return {"interview": answer, "revisions": state.get("revisions", 0) + (1 if notes else 0), "trace": trace}

    async def reviewer(state: State) -> Any:
        answer, trace = await use("Reviewer", "review_plan", {
            "resume_text": state["resume_text"], "strengths": strengths(state), "gaps": required(state), "questions": state["interview"]["questions"],
        }, lambda found: "Every quote is on the resume, and every required gap has a question" if found["approved"] else f"Found {len(found['problems'])} to fix: {found['problems'][0]}")
        return {"review": answer, "trace": trace}

    graph = StateGraph(State)
    for name, step in (("evaluator", evaluator), ("fairness", fairness), ("gap_finder", gap_finder), ("course_finder", course_finder), ("interviewer", interviewer), ("reviewer", reviewer)):
        graph.add_node(name, step)
    graph.add_edge(START, "evaluator")
    graph.add_edge("evaluator", "fairness")
    # Once it's scored without personal details, there is nothing left to hide, so this happens once at most.
    graph.add_conditional_edges("fairness", lambda state: "evaluator" if state.get("blind") and len(state["trace"]) == 2 else "gap_finder", ["evaluator", "gap_finder"])
    graph.add_edge("gap_finder", "course_finder")
    graph.add_edge("course_finder", "interviewer")
    graph.add_edge("interviewer", "reviewer")
    graph.add_conditional_edges("reviewer", lambda state: "interviewer" if not state["review"]["approved"] and state["revisions"] < MAX_REVISIONS else END, ["interviewer", END])
    return graph.compile()


def explain(state):
    """The decision in words. Every number is already in the state."""
    found, gaps = state["evaluation"], state["gaps"]
    needed = [item for item in [*found["matched"], *found["missing"]] if item["required"]]
    have = [item for item in found["matched"] if item["required"]]
    lines = [f"The resume shows {len(have)} of the {len(needed)} required skills." if needed else "The job description doesn't name any required skills."]
    years = found["years"]
    if years["required"]:
        lines.append(f"The job asks for {years['required']} years, and the dates add up to about {years['found']}." if years["found"] is not None else f"The job asks for {years['required']} years, but the resume's dates couldn't be read.")
    worth = [gap for gap in gaps if gap["points"]][:2]
    if worth:
        lines.append(f"Showing {' or '.join(gap['name'] for gap in worth)} in real work would raise the score the most.")
    return " ".join(lines)


def result(state):
    return {
        "score": state["evaluation"]["score"], "explanation": explain(state), "evaluation": state["evaluation"], "fairness": state["fairness"],
        "gaps": state["gaps"], "courses": state["courses"], "interview": state["interview"], "review": state["review"], "trace": state["trace"],
    }


async def stream(resume_text, job_description):
    """Yields each step as it finishes, then the result."""
    # Another MCP server can stand in for this one, as long as it offers the same tools.
    async with Client(os.environ.get("AGENTS_MCP_URL") or mcp_server.server) as client:
        state = {}
        async for mode, chunk in build(client).astream({"resume_text": resume_text, "job_description": job_description, "trace": []}, stream_mode=["updates", "values"]):
            if mode == "values":
                state = chunk
                continue
            for update in chunk.values():
                for step in update["trace"]:
                    yield {"step": step}
        yield {"result": result(state)}


async def run(resume_text, job_description):
    final = {}
    async for event in stream(resume_text, job_description):
        final = event.get("result", final)
    return final
