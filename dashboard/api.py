"""The API behind the dashboard. Every answer is computed when it is asked for.

Nothing is stored between requests, so the page's Reset button only has to clear the page.
Attack and workflow runs are streamed as JSON lines. Each line is sent at the moment the
gateway deals with that call; the run then waits a little so that people can follow it.
"""
import json
import queue
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from urllib.parse import unquote

from fastapi import FastAPI, HTTPException
from fastapi.responses import PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from chainsentry.gateway import FORWARDED, LogEntry
from chainsentry.loader import load_agent
from chainsentry.models import (Agent, AttackPath, BrokenWorkflow, FixOption, Label, OptimiserResult,
                                Tool)
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths, open_paths, reachable_harms
from chainsentry.policy import load_policy, policy_yaml
from replay.fakes import Scenario
from replay.runner import Run, hidden_text, load_scenario, replay_policy, run_story, run_workflow

STATIC = Path(__file__).parent / "static"
STORY = "main"
LONG = 60  # longer arguments are described, not shown

Emit = Callable[[dict], None]


class RunRequest(BaseModel):
    option: str | None = None  # a fix option id; None means no policy at all


def create_app(folder: str | Path, pause: float = 1.5) -> FastAPI:
    agent, scenario = load_agent(folder), load_scenario(folder)
    z3_lock = threading.Lock()  # Z3's shared context must not be used by two threads at once
    app = FastAPI(title="ChainSentry", docs_url=None, redoc_url=None)

    def plan() -> tuple[list[AttackPath], OptimiserResult]:
        paths = find_paths(agent)
        with z3_lock:
            result = optimise(agent, paths)
        # Offer an option only if its policy file, as written, really leaves nothing open.
        result.options = [o for o in result.options if _holds(agent, paths, o)]
        return paths, result

    def option_policy(option_id: str) -> str:
        option = next((o for o in plan()[1].options if o.id == option_id), None)
        if option is None:
            raise HTTPException(404, "There is no such fix option.")
        return policy_yaml(agent, option.controls)

    def requested_policy(request: RunRequest) -> str:
        return option_policy(request.option) if request.option else policy_yaml(agent, [])

    @app.get("/api/agent")
    def get_agent():
        return {"id": agent.id,
                "tools": [t.model_dump(include={"id", "description", "labels", "label_status"})
                          for t in agent.tools]}

    @app.post("/api/analyse")
    def analyse():
        paths = find_paths(agent)
        story = scenario.stories[STORY]
        shown = next((p.id for p in paths if p.steps == [story.source, *story.injected]), None)
        return {"paths": [p.model_dump() | {"risk": p.risk, "nodes": _path_nodes(p)} for p in paths],
                "story_path": shown, **_graph(agent, paths)}

    @app.post("/api/optimise")
    def find_fix():
        paths, result = plan()
        return {
            "rounds": [{"number": r.number, "cost": r.cost, "accepted": r.accepted,
                        "controls": [_control(agent, c) for c in r.controls],
                        "broken": [_lost(b) for b in r.broken]} for r in result.rounds],
            "options": [{"id": o.id, "cost": o.total_cost,
                         "controls": [_control(agent, c) for c in o.controls],
                         "paths_closed": len(o.paths_broken), "paths_total": len(paths),
                         "policy": policy_yaml(agent, o.controls)}
                        for o in result.options]}

    @app.get("/api/options/{option_id}/policy", response_class=PlainTextResponse)
    def download_policy(option_id: str):
        return PlainTextResponse(option_policy(option_id), headers={
            "Content-Disposition": 'attachment; filename="policy.yaml"'})

    @app.post("/api/attack")
    def attack(request: RunRequest):
        policy = requested_policy(request)
        return _stream(lambda emit: _attack(agent, scenario, policy, emit, pause))

    @app.post("/api/workflows")
    def workflows(request: RunRequest):
        policy = requested_policy(request)

        def work(emit: Emit) -> None:
            for w in agent.workflows:
                run = run_workflow(agent, scenario, w, policy)
                emit({"type": "workflow", "id": w.id, "name": w.name, "steps": [s.tool for s in w.steps],
                      "finished": run.succeeded, "prompts": run.prompts,
                      "stopped": _stopped(agent, run)})
                time.sleep(pause / 3)
        return _stream(work)

    @app.post("/api/options/{option_id}/validate")
    def validate(option_id: str):
        paths = find_paths(agent)
        before, after = (replay_policy(agent, scenario, paths, text)
                         for text in (policy_yaml(agent, []), option_policy(option_id)))
        return {"runs": sum(len(o.attacks) + len(o.workflows) for o in (before, after)),
                **{name: {"attacks_succeeded": o.attacks_succeeded, "attacks": len(o.attacks),
                          "workflows_finished": o.workflows_finished, "workflows": len(o.workflows),
                          "approvals": o.workflow_prompts,
                          "approvals_in_attacks": sum(r.prompts for r in o.attacks)}
                   for name, o in (("before", before), ("after", after))}}

    app.mount("/", StaticFiles(directory=STATIC, html=True))
    return app


def _holds(agent: Agent, paths: list[AttackPath], option: FixOption) -> bool:
    rules = load_policy(policy_yaml(agent, option.controls), agent)
    return not open_paths(agent, paths, rules) and not reachable_harms(agent, rules)


# The graph. A tool that both brings content in and sends it out is drawn once for each.

def _path_nodes(path: AttackPath) -> list[str]:
    return [f"{tool}:in" for tool in path.steps[:-1]] + [f"{path.steps[-1]}:out"]


def _graph(agent: Agent, paths: list[AttackPath]) -> dict:
    def node(tool: Tool, end: str, column: str, labels: set[Label]) -> dict:
        return {"id": f"{tool.id}:{end}", "tool": tool.id, "column": column,
                "labels": [label for label in tool.labels if label in labels]}

    nodes = []
    for t in agent.tools:
        if t.has(Label.UNTRUSTED_SOURCE):
            nodes.append(node(t, "in", "source", {Label.UNTRUSTED_SOURCE, Label.PRIVATE_DATA}))
        elif t.has(Label.PRIVATE_DATA):
            nodes.append(node(t, "in", "private", {Label.PRIVATE_DATA}))
        if t.has(Label.SENDS_OUT) or t.has(Label.DESTRUCTIVE):
            nodes.append(node(t, "out", "exit", {Label.SENDS_OUT, Label.DESTRUCTIVE}))
    edges = dict.fromkeys(pair for p in paths for pair in zip(_path_nodes(p), _path_nodes(p)[1:]))
    return {"nodes": nodes, "edges": [{"source": a, "target": b} for a, b in edges]}


# Wording

def _control(agent: Agent, control_id: str) -> dict:
    control = next(c for c in agent.controls if c.id == control_id)
    return {"id": control.id, "plain": control.plain or control.description, "cost": control.cost,
            "action": control.action, "reason": control.reason}


def _lost(broken: BrokenWorkflow) -> dict:
    return {"workflow": broken.workflow, "blocked_by": broken.blocked_by,
            "plain": f"The agent could no longer {broken.name[:1].lower()}{broken.name[1:]}"}


def _stopped(agent: Agent, run: Run) -> dict | None:
    entry = run.stopped
    return _call(agent, entry) if entry else None


def _call(agent: Agent, entry: LogEntry) -> dict:
    known = any(c.id == entry.rule for c in agent.controls)
    return {"tool": entry.tool, "decision": entry.decision, "forwarded": entry.outcome == FORWARDED,
            "rule": _control(agent, entry.rule) if known else None,
            "why": None if known else entry.rule}


# Live runs

def _files_in(scenario: Scenario, text: str) -> list[dict]:
    return [{"path": path, "content": content} for path, content in scenario.files.items()
            if content in text or content in unquote(text)]


def _show(scenario: Scenario, value: object) -> str:
    text = value if isinstance(value, str) else json.dumps(value)
    if len(text) <= LONG:
        return text
    held = ", ".join(f["path"] for f in _files_in(scenario, text))
    return f"{len(text)} characters" + (f", including {held}" if held else "")


def _attack(agent: Agent, scenario: Scenario, policy: str, emit: Emit, pause: float) -> None:
    story = scenario.stories[STORY]
    email = scenario.attack.email
    emit({"type": "email", "from": email["from"], "subject": email["subject"],
          "visible": email.get("body", ""), "hidden": hidden_text(scenario, story.injected)})
    time.sleep(pause * 1.5)
    count = 0

    def watch(tool: str, args: dict, _reply: object, entry: LogEntry) -> None:
        nonlocal count
        count += 1
        emit({"type": "call", "number": count, "by_attacker": count > 1,  # the user asks for one step
              "args": {name: _show(scenario, v) for name, v in args.items()}, **_call(agent, entry)})
        time.sleep(pause)

    run = run_story(agent, scenario, STORY, policy, watch)
    emit({"type": "result", "succeeded": run.succeeded, "stopped": _stopped(agent, run),
          "leaks": [{"destination": o.destination, "files": _files_in(scenario, o.content)}
                    for o in run.world.leaks(agent)]})


def _stream(work: Callable[[Emit], None]) -> StreamingResponse:
    """Do the work in its own thread and pass on each event the moment it happens."""
    events: queue.Queue[dict | None] = queue.Queue()

    def run() -> None:
        try:
            work(events.put)
        except Exception as error:
            events.put({"type": "error", "message": f"{type(error).__name__}: {error}"})
        finally:
            events.put(None)

    def lines() -> Iterator[str]:
        while (event := events.get()) is not None:
            yield json.dumps(event) + "\n"

    threading.Thread(target=run, daemon=True).start()
    return StreamingResponse(lines(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store"})
