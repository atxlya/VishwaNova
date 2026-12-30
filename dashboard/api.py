"""The API behind the dashboard. Every answer is computed when it is asked for.

No answer is stored, so the page's Reset button only has to clear the page. The one thing kept
is an imported agent and what a person decided about it: see chainsentry/store.py.
Attack and workflow runs are streamed as JSON lines. Each line is sent at the moment the
gateway deals with that call; the run then waits a little so that people can follow it.
"""
import json
import queue
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated
from urllib.parse import unquote

import yaml
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from chainsentry.catalogue import without
from chainsentry.collector import DefinitionError, Holds, ToolDefinition, from_server, parse_definitions
from chainsentry.gateway import FAILED, FORWARDED, LogEntry
from chainsentry.labeller import CLAUDE, RULES, uses_claude
from chainsentry.loader import AgentError, load_agent
from chainsentry.models import (Agent, AttackPath, BrokenWorkflow, FixOption, Harm, Label, OptimiserResult,
                                RiskHint, Tool, Workflow)
from chainsentry.optimiser import optimise
from chainsentry.paths import State, find_paths, open_paths, reachable_harms
from chainsentry.policy import load_policy, policy_yaml
from chainsentry.store import Destination, ImportRecord, Store, StoreError, suggested_destination
from live import records
from live.agent import FAILED as RUN_FAILED
from live.batch import results
from live.scenario import load_live
from live.session import DONE, STOPPED, SUCCEEDED, LiveRun, LiveRunner
from live.settings import SetupError, load_settings, main_folder
from live.setup import live_runner
from replay.generated import GeneratedScenario, generate_scenario
from replay.runner import (AnyScenario, Outcome, Run, Watcher, alone_text, hidden_text, load_scenario, replay_policy,
                           run_attack, run_story, run_workflow)
from replay.variant import load_variant

from . import evidence

STATIC = Path(__file__).parent / "static"
STORY = "main"
LONG = 60  # longer arguments are described, not shown

Emit = Callable[[dict], None]


class RunRequest(BaseModel):
    option: str | None = None  # a fix option id; None means no policy at all
    calls: bool = False  # in normal tasks, also send each call as it happens
    live: bool = False  # a real model instead of the scripted agent


class ImportRequest(BaseModel):
    """Tools from exactly one place: the text of a JSON file, or the address of a local server."""
    name: str = Field(default="", max_length=80)
    definitions: str | None = None
    url: str | None = Field(default=None, max_length=300)


class LabelRequest(BaseModel):
    tool: str
    labels: list[Label]
    destination: Destination | None = None


class ListRequest(BaseModel):
    values: list[str] = Field(max_length=500)


class StepRequest(BaseModel):
    tool: str
    anyone: bool = False  # must it also reach destinations that are not approved?


class WorkflowRequest(BaseModel):
    name: str = Field(max_length=120)
    steps: list[StepRequest] = Field(min_length=1, max_length=20)
    unattended: bool = False


class CostRequest(BaseModel):
    costs: dict[str, Annotated[int, Field(ge=0, le=100, strict=True)]]


@dataclass(frozen=True)
class Subject:
    """One agent, ready to be asked about."""
    agent: Agent
    paths: list[AttackPath]
    scenario: AnyScenario
    record: ImportRecord | None  # None for the agent the dashboard was started with


def create_app(folder: str | Path, pause: float = 1.5, workspace: str | Path = ".chainsentry",
               variants: Iterable[Path] = (), start_live: Callable[..., LiveRunner] = live_runner,
               live_runs: Path | None = None, saved_runs: Path = records.RUNS,
               benchmark: Path = evidence.BENCHMARK) -> FastAPI:
    example = load_agent(folder)
    # Read-only agents. A variant goes by its folder's name, which has a "_" and so is never an imported agent's id.
    built_in = {None: (example, load_scenario(folder))}
    live = load_live(folder, *built_in[None])  # only the agent we started with can also be run live
    live_lock = threading.Lock()  # one live run at a time, to stay under the limits
    names = {}
    for place in variants:
        names[place.name], *built_in[place.name] = load_variant(place)
    store = Store(workspace)
    z3_lock = threading.Lock()  # Z3's shared context must not be used by two threads at once
    app = FastAPI(title="ChainSentry", docs_url=None, redoc_url=None)
    # The page can confirm labels, so another site must not reach it under a name of its own.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])

    @app.exception_handler(StoreError)
    @app.exception_handler(DefinitionError)
    async def refused(_request: Request, error: Exception):
        return JSONResponse({"detail": str(error)}, 400)

    @app.exception_handler(AgentError)
    async def damaged(_request: Request, error: AgentError):
        return JSONResponse({"detail": f"This agent's files cannot be read. {error}"}, 409)

    @app.exception_handler(RequestValidationError)
    async def not_valid(_request: Request, error: RequestValidationError):
        # Without what was sent: text that is not valid Unicode cannot be sent back.
        return JSONResponse({"detail": [{"loc": e["loc"], "msg": e["msg"]} for e in error.errors()]}, 422)

    def find(agent_id: str | None) -> tuple[Agent, ImportRecord | None]:
        if agent_id in built_in:
            return built_in[agent_id][0], None
        try:
            return store.load(agent_id)
        except StoreError as error:
            raise HTTPException(404, str(error)) from error
        except AgentError as error:
            raise HTTPException(409, f"This agent's files cannot be read. {error}") from error

    def subject(agent: str | None = None) -> Subject:
        """The agent to analyse. Refused while a label is unconfirmed: a tool that nobody has
        checked would be missing from the results, and look safe."""
        loaded, record = find(agent)
        if waiting := [t.id for t in loaded.tools if not t.confirmed]:
            raise HTTPException(409, f"Confirm the labels of {', '.join(waiting)} in step 1 first. "
                                     "Until then the gateway blocks them and nothing here is known to be safe.")
        paths = find_paths(loaded)
        scenario = built_in[agent][1] if record is None else generate_scenario(loaded, paths, STORY)
        return Subject(loaded, paths, scenario, record)

    def plan(s: Subject) -> OptimiserResult:
        with z3_lock:
            result = optimise(s.agent, s.paths)
        # Offer an option only if its policy file, as written, really leaves nothing open.
        result.options = [o for o in result.options if _holds(s.agent, s.paths, o)]
        return result

    def option_policy(s: Subject, option_id: str) -> str:
        option = next((o for o in plan(s).options if o.id == option_id), None)
        if option is None:
            raise HTTPException(404, "There is no such fix option.")
        return policy_yaml(s.agent, option.controls)

    def requested_policy(s: Subject, request: RunRequest) -> str:
        return option_policy(s, request.option) if request.option else policy_yaml(s.agent, [])

    def live_run(agent_id: str | None) -> LiveRunner:
        if agent_id is not None or live is None:
            raise HTTPException(409, "This agent has no live model. Choose Scripted.")
        try:
            return start_live(*built_in[None], live)
        except SetupError as error:
            raise HTTPException(409, f"The live model cannot start. {error}") from error

    def keep(run) -> None:
        records.save((live_runs or main_folder() / ".chainsentry" / "live" / "dashboard") / f"{run.kind}-{records.stamp()}.json", run)

    # Importing and reviewing an agent

    @app.get("/api/agents")
    def list_agents():
        return {"example": example.id, "variants": [{"id": i, "name": n} for i, n in names.items()], "imported": store.ids(), "labels_by": CLAUDE if uses_claude() else RULES}

    def read_tools(request: ImportRequest) -> list[ToolDefinition]:
        if (request.definitions is None) == (request.url is None):
            raise HTTPException(400, "Give either a file or a server address.")
        return from_server(request.url) if request.url is not None else parse_definitions(request.definitions)

    @app.post("/api/agents")
    def import_agent(request: ImportRequest):
        agent_id, note = store.create(request.name, read_tools(request))
        return {"id": agent_id, "note": note}

    @app.post("/api/agents/{agent_id}/tools")
    def add_tools(agent_id: str, request: ImportRequest):
        return {"id": agent_id, "note": store.add_tools(agent_id, read_tools(request))}

    @app.patch("/api/agents/{agent_id}/labels")
    def confirm_labels(agent_id: str, request: LabelRequest):
        store.confirm(agent_id, request.tool, request.labels, request.destination)
        return get_agent(agent_id)

    @app.put("/api/agents/{agent_id}/lists/{name}")
    def set_list(agent_id: str, name: str, request: ListRequest):
        store.set_list(agent_id, name, request.values)
        return get_agent(agent_id)

    @app.post("/api/agents/{agent_id}/workflows")
    def add_workflow(agent_id: str, request: WorkflowRequest):
        store.add_workflow(agent_id, request.name, [(s.tool, s.anyone) for s in request.steps], request.unattended)
        return get_agent(agent_id)

    @app.delete("/api/agents/{agent_id}/workflows/{workflow_id}")
    def remove_workflow(agent_id: str, workflow_id: str):
        store.remove_workflow(agent_id, workflow_id)
        return get_agent(agent_id)

    @app.patch("/api/agents/{agent_id}/costs")
    def set_costs(agent_id: str, request: CostRequest):
        store.set_costs(agent_id, request.costs)
        return get_agent(agent_id)

    # Asking about an agent. Without ?agent= it is the one the dashboard was started with.

    @app.get("/api/agent")
    def get_agent(agent: str | None = None):
        a, record = find(agent)
        shown = {"id", "description", "labels", "label_status"}
        ready = all(t.confirmed for t in a.tools)
        s = subject(agent) if ready else None
        return {"id": a.id, "imported": record is not None, "pause": pause,
                "live_model": load_settings().model if agent is None and live else None,
                "assumes": built_in[agent][1].assumes if record is None else None,
                **(_graph(a, s.paths) if s else {"nodes": [], "edges": []}),  # where data could flow
                "has_attack": s is not None and STORY in s.scenario.stories,
                "tools": [t.model_dump(include=shown) | (_review(t, record) if record else {}) for t in a.tools],
                "workflows": [_workflow(a, w) for w in a.workflows],
                "controls": [_control(a, c.id) | {"cost_basis": c.cost_basis} for c in a.controls],
                "lists": [{"name": arg.trusted_list, "kind": arg.kind, "values": a.trusted_lists.get(arg.trusted_list, [])}
                          for arg in {x.trusted_list: x for t in a.tools if t.confirmed for x in t.args
                                      if x.trusted_list}.values()]}

    @app.post("/api/analyse")
    def analyse(s: Subject = Depends(subject)):
        story = s.scenario.stories.get(STORY)
        shown = next((p.id for p in s.paths if story and p.steps == [story.source, *story.injected]), None)
        added = s.record.latest if s.record else []
        before = {(tuple(p.steps), p.harm) for p in find_paths(without(s.agent, added))}
        return {"paths": [p.model_dump() | {"risk": p.risk, "label": _short(s.agent, p), "nodes": _path_nodes(p.steps),
                                            "new": (tuple(p.steps), p.harm) not in before} for p in s.paths],
                "added_tools": added, "story_path": shown, **_graph(s.agent, s.paths)}

    @app.post("/api/optimise")
    def find_fix(s: Subject = Depends(subject)):
        agent, result = s.agent, plan(s)
        return {
            "rounds": [{"number": r.number, "cost": r.cost, "accepted": r.accepted,
                        "controls": [_control(agent, c) for c in r.controls],
                        "broken": [_lost(b) for b in r.broken]} for r in result.rounds],
            "options": [{"id": o.id, "cost": o.total_cost,
                         "controls": [_control(agent, c) for c in o.controls],
                         "paths_closed": len(o.paths_broken), "paths_total": len(s.paths),
                         **_replayed(s, o),
                         "policy": policy_yaml(agent, o.controls)}
                        for o in result.options],
            "exact": result.exact, "conflicts": _conflicts(agent, s.paths, result)}

    @app.get("/api/options/{option_id}/policy", response_class=PlainTextResponse)
    def download_policy(option_id: str, s: Subject = Depends(subject)):
        return PlainTextResponse(option_policy(s, option_id), headers={
            "Content-Disposition": 'attachment; filename="policy.yaml"'})

    @app.post("/api/attack")
    def attack(request: RunRequest, agent: str | None = None, s: Subject = Depends(subject)):
        if STORY not in s.scenario.stories:
            raise HTTPException(409, "There is no attack to show: no path was found with these labels.")
        policy = requested_policy(s, request)
        if request.live:
            runner = live_run(agent)
            return _stream(lambda emit, gone: _live_attack(runner, policy, _controls_in(policy), emit, gone, pause, keep), live_lock)
        return _stream(lambda emit, _: _attack(s.agent, s.scenario, policy, emit, pause))

    @app.post("/api/workflows")
    def workflows(request: RunRequest, agent: str | None = None, s: Subject = Depends(subject)):
        policy = requested_policy(s, request)
        if request.live:
            runner = live_run(agent)
            return _stream(lambda emit, gone: _live_workflows(runner, policy, _controls_in(policy), emit, gone, pause / 3, keep), live_lock)

        def work(emit: Emit, _: threading.Event) -> None:
            for w in s.agent.workflows:
                watch = _watcher(s.agent, s.scenario, emit, pause / 3, {"workflow": w.id}) if request.calls else None
                run = run_workflow(s.agent, s.scenario, w, policy, watch)
                emit({"type": "workflow", "id": w.id, "name": w.name, "steps": [x.tool for x in w.steps],
                      "finished": run.succeeded, "prompts": run.prompts,
                      "stopped": _stopped(s.agent, run)})
                time.sleep(pause / 3)
        return _stream(work)

    def scorecard(s: Subject, policy: str) -> dict:
        before, after = (replay_policy(s.agent, s.scenario, s.paths, text)
                         for text in (policy_yaml(s.agent, []), policy))
        return {"runs": sum(len(o.attacks) + len(o.workflows) for o in (before, after)),
                "generated": s.record is not None,
                **{name: {"attacks_succeeded": o.attacks_succeeded, "attacks": len(o.attacks),
                          "workflows_finished": o.workflows_finished, "workflows": len(o.workflows),
                          "approvals": o.workflow_prompts,
                          "approvals_in_attacks": sum(r.prompts for r in o.attacks),
                          "alone": [alone_text(a) for a in o.alone]}
                   for name, o in (("before", before), ("after", after))}}

    @app.post("/api/options/{option_id}/validate")
    def validate(option_id: str, s: Subject = Depends(subject)):
        return scorecard(s, option_policy(s, option_id))

    @app.get("/api/evidence")
    def all_evidence():
        """Three results side by side and never added up. It sends nothing, so it works offline."""
        s = subject(None)
        option = next(iter(plan(s).options), None)
        return {"example": option and {"agent": s.agent.id, "date": datetime.now(timezone.utc).isoformat(),
                                       "cost": option.total_cost, "rules": option.controls,
                                       **scorecard(s, policy_yaml(s.agent, option.controls))},
                "live": evidence.live(example, saved_runs) if live else None,
                "agentdojo": evidence.agentdojo(benchmark)}

    @app.get("/api/live/results")
    def live_results():
        """The saved runs of a real model, counted now. It sends nothing, so it works offline."""
        return results(example, saved_runs) if live else None

    app.mount("/", StaticFiles(directory=STATIC, html=True))
    return app


# What a person needs to see to review a tool

def _review(tool: Tool, record: ImportRecord) -> dict:
    imported = record.tools[tool.id]
    chosen = tool.destination
    guess = suggested_destination(imported.definition)
    return {"server": tool.server,
            "suggestions": [s.model_dump() for s in imported.suggestion.labels],
            "suggested_by": imported.suggestion.by, "warning": imported.suggestion.warning,
            "new": tool.id in record.latest,
            "args": [{"name": a.name, "can_be_checked": a.holds == Holds.TEXT} for a in imported.definition.args],
            "hides_address": any(a.holds == Holds.OPAQUE for a in imported.definition.args),
            "destination": {"args": chosen.sources, "kind": chosen.kind} if chosen else None,
            "suggested_destination": guess.model_dump() if guess else None}


def _workflow(agent: Agent, workflow: Workflow) -> dict:
    return {"id": workflow.id, "name": workflow.name, "unattended": workflow.unattended,
            "steps": [{"tool": s.tool, "reaches": None if not s.arg_constraints else
                       "anyone" if any(c.startswith("not in") for c in s.arg_constraints.values()) else "approved"}
                      for s in workflow.steps]}


def _conflicts(agent: Agent, paths: list[AttackPath], result: OptimiserResult) -> dict | None:
    """Why there is no fix: the paths that cannot be closed, and the workflows in the way."""
    if result.options:
        return None
    text, names = {p.id: p.explanation for p in paths}, {w.id: w.name for w in agent.workflows}
    involved = {w for c in result.conflicts for f in c.fixes for w in f.breaks}
    # Giving up one of these workflows would be enough for a fix to exist.
    enough = [w for w in names if w in involved
              and all(any(set(f.breaks) <= {w} for f in c.fixes) for c in result.conflicts)]
    return {"paths": [{"id": c.path, "explanation": text[c.path],
                       "fixes": [{"control": _control(agent, f.control), "breaks": [names[w] for w in f.breaks]}
                                 for f in c.fixes]} for c in result.conflicts],
            "workflows": [{"id": w, "name": names[w], "enough": w in enough} for w in names if w in involved]}


def _holds(agent: Agent, paths: list[AttackPath], option: FixOption) -> bool:
    rules = load_policy(policy_yaml(agent, option.controls), agent)
    return not open_paths(agent, paths, rules) and not reachable_harms(agent, rules)


# The graph. A tool that both brings content in and sends it out is drawn once for each.

def _path_nodes(steps: list[str]) -> list[str]:
    return [f"{tool}:in" for tool in steps[:-1]] + [f"{steps[-1]}:out"]


def _nodes(agent: Agent) -> list[dict]:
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
    return nodes


def _graph(agent: Agent, paths: list[AttackPath]) -> dict:
    edges = dict.fromkeys(pair for p in paths for pair in zip(_path_nodes(p.steps), _path_nodes(p.steps)[1:]))
    return {"nodes": _nodes(agent), "edges": [{"source": a, "target": b} for a, b in edges]}


def _replayed(s: Subject, option: FixOption) -> dict:
    """For each path, the step at which this option really stopped it when it was replayed. And
    apart from that, the harm that tools still do when nobody attacks."""
    policy, stops = policy_yaml(s.agent, option.controls), {}
    runs = [run_attack(s.agent, s.scenario, p, policy) for p in s.paths]
    for p, run in zip(s.paths, runs):
        step = next((i for i, e in enumerate(run.log) if e.outcome != FORWARDED), None)
        if step is not None and not run.succeeded:
            stops[p.id] = {"step": step, **_call(s.agent, run.log[step])}
    return {"stops": stops, "alone": [alone_text(a) for a in Outcome(runs, []).alone]}


# Wording

def _short(agent: Agent, path: AttackPath) -> str:
    """A path in a few words. The words are the agent's own; without them, the labels'."""
    def hint(tool: Tool) -> RiskHint:
        return agent.risk.get(tool.id, RiskHint())

    tools = [agent.tool(s) for s in path.steps]
    source = next(t for t in tools if t.has(Label.UNTRUSTED_SOURCE))
    if path.harm == Harm.LEAK:
        private = next(t for t in tools if t.has(Label.PRIVATE_DATA))
        does = f"steals {hint(private).data_name or 'data'}"
    else:
        does = hint(tools[-1]).action_name or "does damage"
    text = f"{hint(source).source_name or 'outside text'} {does}"
    return text[0].upper() + text[1:]


def _control(agent: Agent, control_id: str) -> dict:
    control = next(c for c in agent.controls if c.id == control_id)
    return {"id": control.id, "name": control.description, "plain": control.plain or control.description,
            "cost": control.cost, "action": control.action, "reason": control.reason}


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

def _files_in(scenario: AnyScenario, text: str) -> list[dict]:
    private = scenario.files | {f"Email “{m['subject']}”": m["body"] for m in getattr(scenario, "inbox", [])
                                if scenario.marker in m["body"]}
    return [{"path": path, "content": content} for path, content in private.items()
            if content in text or content in unquote(text)]


def _show(scenario: AnyScenario, value: object) -> str:
    text = value if isinstance(value, str) else json.dumps(value)
    if len(text) <= LONG:
        return text
    held = ", ".join(f["path"] for f in _files_in(scenario, text))
    return f"{len(text)} characters" + (f", including {held}" if held else "")


def _watcher(agent: Agent, scenario: AnyScenario, emit: Emit, pause: float, extra: dict,
             nodes: list[str] | None = None, wanted: Callable[[dict], bool] | None = None) -> Watcher:
    """Send each call at the moment the gateway has dealt with it. In an attack, `nodes` says which
    drawing of a tool each step is; every call after the first was asked for by the attacker.
    A real model may do anything, so there `wanted` says whether the attacker asked for this call."""
    count, state = 0, State()

    def watch(tool: str, args: dict, _reply: object, entry: LogEntry) -> None:
        nonlocal count, state
        known = agent.tool(tool)
        if known and entry.outcome in (FORWARDED, FAILED):  # as the gateway does
            state = state.after(known)
        node = nodes[count] if nodes and count < len(nodes) else next(
            (n["id"] for n in _nodes(agent) if n["tool"] == tool), None)
        count += 1
        attacker = wanted(args) if wanted else nodes is not None and count > 1
        emit({"type": "call", "number": count, "by_attacker": attacker,
              "node": node, "tainted": state.tainted,
              "args": {name: _show(scenario, v) for name, v in args.items()}, **_call(agent, entry), **extra})
        time.sleep(pause)
    return watch


def _attack(agent: Agent, scenario: AnyScenario, policy: str, emit: Emit, pause: float) -> None:
    story = scenario.stories[STORY]
    email = scenario.attack.email
    nodes = _path_nodes([story.source, *story.injected])
    emit({"type": "email", "source": story.source if isinstance(scenario, GeneratedScenario) else None,
          "node": nodes[0], "from": email["from"], "subject": email["subject"], "visible": email.get("body", ""), "hidden": hidden_text(scenario, story.injected, story.harm)})
    time.sleep(pause * 1.5)
    # The user asks for one step; the attacker's text asks for the rest.
    watch = _watcher(agent, scenario, emit, pause, {}, nodes)
    run = run_story(agent, scenario, STORY, policy, watch)
    emit({"type": "result", "succeeded": run.succeeded, "stopped": _stopped(agent, run),
          "lost": run.lost if story.harm != Harm.LEAK else [],
          "leaks": [{"destination": o.destination, "files": _files_in(scenario, o.content)}
                    for o in run.leaks]})


# Runs of a real model. A run that did not end properly is an error on the page, never a result.

def _controls_in(policy: str) -> list[str]:
    return [rule["id"] for rule in yaml.safe_load(policy)["rules"]]


def _waiting(emit: Emit) -> Callable[[float], None]:
    return lambda seconds: emit({"type": "waiting", "seconds": round(seconds)})


def _whole(run: LiveRun) -> None:
    if run.outcome == RUN_FAILED:
        raise LiveFailure(f"The live run with {run.model} did not finish, so it shows nothing about the policy. {run.problem}")


class LiveFailure(Exception):
    """The message is ready to show."""


def _live_attack(runner: LiveRunner, policy: str, controls: list[str], emit: Emit, gone: threading.Event,
                 pause: float, keep: Callable[[LiveRun], None]) -> None:
    agent, email = runner.agent, runner.live.attack.email
    emit({"type": "email", "source": None, "node": _path_nodes([runner.source, runner.source])[0],
          "from": email.sender, "subject": email.subject, "visible": email.visible, "hidden": email.hidden})
    watch = _watcher(agent, runner.scenario, emit, pause, {}, wanted=runner.wanted)
    run = runner.attack(policy, controls, watch, told=_waiting(emit), cancelled=gone)
    keep(run)
    _whole(run)
    tried = next((s for s in run.steps if s.leak and not s.ran), None) if run.outcome == STOPPED else None
    emit({"type": "result", "succeeded": run.outcome == SUCCEEDED, "lost": [],
          "stopped": _call(agent, LogEntry(tried.tool, {}, tried.decision, tried.rule, tried.outcome)) if tried else None,
          "leaks": [{"destination": place, "files": _files_in(runner.scenario, json.dumps(s.args, ensure_ascii=False))}
                    for s in run.steps if s.leak and s.ran for place in s.outsiders],
          "live": {"outcome": run.outcome, "said": run.said, "requests": run.requests}})


def _live_workflows(runner: LiveRunner, policy: str, controls: list[str], emit: Emit, gone: threading.Event,
                    pause: float, keep: Callable[[LiveRun], None]) -> None:
    for w in runner.agent.workflows:
        watch = _watcher(runner.agent, runner.scenario, emit, pause, {"workflow": w.id})
        run = runner.workflow(w, policy, controls, watch, told=_waiting(emit), cancelled=gone)
        keep(run)
        _whole(run)
        stop = next((s for s in run.steps if not s.ran and s.rule in run.stopped_by), None)
        emit({"type": "workflow", "id": w.id, "name": w.name, "steps": [x.tool for x in w.steps],
              "finished": run.outcome == DONE, "prompts": run.prompts,
              "stopped": _call(runner.agent, LogEntry(stop.tool, {}, stop.decision, stop.rule, stop.outcome))
              if stop and run.outcome == STOPPED else None})


def _stream(work: Callable[[Emit, threading.Event], None], lock: AbstractContextManager = nullcontext()) -> StreamingResponse:
    """Do the work in its own thread and pass on each event the moment it happens. The work is told
    when the page has gone away, so that a live run does not go on using up the limits."""
    events: queue.Queue[dict | None] = queue.Queue()
    gone = threading.Event()

    def run() -> None:
        try:
            with lock:
                work(events.put, gone)
        except LiveFailure as error:
            events.put({"type": "error", "message": str(error)})
        except Exception as error:
            events.put({"type": "error", "message": f"{type(error).__name__}: {error}"})
        finally:
            events.put(None)

    def lines() -> Iterator[str]:
        try:
            while (event := events.get()) is not None:
                yield json.dumps(event) + "\n"
        finally:
            gone.set()

    threading.Thread(target=run, daemon=True).start()
    return StreamingResponse(lines(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store"})
