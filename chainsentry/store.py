"""Imported agents, kept as folders of the same YAML files as the examples.

So the command line, the replay and the gateway read them like any other agent. import.yaml
holds what the example does not need: each tool's definition as imported and its suggestions.
Every change is written to a copy, loaded and checked, and only then put in place.
"""
import re
import shutil
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path

import yaml
from pydantic import ValidationError

from .catalogue import suggest_controls
from .collector import DefinitionError, Holds, ToolDefinition, words
from .labeller import ToolSuggestion, suggest_labels
from .loader import AgentError, load_agent
from .models import HAND_SET, Agent, ArgKind, Data, Label, LabelStatus, Step, Tool, ToolArg, Workflow

RECORD = "import.yaml"
AGENT_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
CHECKED_AS = {ArgKind.EMAIL: ("recipient", "known_contacts"), ArgKind.WEB_HOST: ("domain", "approved_domains")}
IN, NOT_IN = "in", "not in"


class StoreError(ValueError):
    """A change that cannot be made. The message is safe to show."""


class Destination(Data):
    """Which arguments say where the data goes, and how to read them."""
    args: list[str]
    kind: ArgKind


class ImportedTool(Data):
    definition: ToolDefinition
    suggestion: ToolSuggestion


class ImportRecord(Data):
    tools: dict[str, ImportedTool]
    latest: list[str] = []  # the tools that the last import added or changed


def suggested_destination(tool: ToolDefinition) -> Destination | None:
    """The arguments that look like a destination, if checking them would really be enough."""
    found = [a for a in tool.args if a.destination]
    # An argument of any shape could hide a second address, and only one kind can be checked.
    if not found or len({a.destination for a in found}) > 1 or any(a.holds == Holds.OPAQUE for a in tool.args):
        return None
    if found[0].destination == ArgKind.TEXT and len(found) > 1:
        return None
    return Destination(args=[a.name for a in found], kind=found[0].destination)


def _build_tool(definition: ToolDefinition, labels: list[Label], destination: Destination | None,
                status: LabelStatus, confidence: float) -> Tool:
    if Label.SENDS_OUT not in labels:
        destination = None  # nothing is sent, so there is nowhere to check
    checked, args = set(destination.args) if destination else set(), []
    if destination:
        by_name = {a.name: a for a in definition.args}
        if not checked or not checked <= set(by_name) or destination.kind == ArgKind.ANY:
            raise StoreError(f"{definition.name}: choose which of its arguments say where data goes.")
        if any(by_name[a].holds != Holds.TEXT for a in checked):
            raise StoreError(f"{definition.name}: a destination must be a text argument.")
        if any(a.holds == Holds.OPAQUE for a in definition.args):
            raise StoreError(f"{definition.name} has an argument that could hide another address, so its "
                             "destination cannot be checked.")
        if left := [a.name for a in definition.args if a.destination and a.name not in checked]:
            raise StoreError(f"{definition.name}: {', '.join(left)} may also say where data goes, and would not be "
                             "checked. Tick every such argument, or none if they hold different kinds of address.")
        slug = "_".join(words(" ".join(destination.args)))
        name, trusted = CHECKED_AS.get(destination.kind, ("destination", f"approved_{slug}_values"))
        while name in set(by_name) - checked:
            name += "_checked"
        args.append(ToolArg(name=name, kind=destination.kind, read_from=destination.args, trusted_list=trusted))
    args += [ToolArg(name=a.name, kind=ArgKind.TEXT if a.holds == Holds.TEXT else ArgKind.ANY)
             for a in definition.args if a.name not in checked]
    return Tool(id=definition.name, server=definition.server, description=definition.description, args=args,
                labels=labels, label_status=status, confidence=confidence)


def _unconfirmed(imported: ImportedTool) -> Tool:
    suggestion = imported.suggestion
    return _build_tool(imported.definition, suggestion.suggested, suggested_destination(imported.definition),
                       LabelStatus.SUGGESTED, min(s.confidence for s in suggestion.labels))


def _fit_workflow(workflow: Workflow, tools: dict[str, Tool]) -> Workflow:
    """After a label change: keep a step's rule on its destination, or allow anyone if it has a new one."""
    steps = []
    for step in workflow.steps:
        arg = tools[step.tool].destination
        old = next(iter(step.arg_constraints.values()), None)
        kept = old if arg and old and old.split()[-1] == arg.trusted_list else None
        steps.append(Step(tool=step.tool, arg_constraints={
            arg.name: kept or f"{NOT_IN} {arg.trusted_list}"} if arg else {}))
    return workflow.model_copy(update={"steps": steps})


def _next_id(prefix: str, ids: list[str]) -> str:
    return f"{prefix}{max((int(i[1:]) for i in ids if i[1:].isdecimal()), default=0) + 1}"


class Store:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        self._lock = threading.RLock()

    def ids(self) -> list[str]:
        return sorted(p.parent.name for p in self.root.glob(f"*/{RECORD}") if AGENT_ID.fullmatch(p.parent.name))

    def folder(self, agent_id: str) -> Path:
        if not AGENT_ID.fullmatch(agent_id) or not (self.root / agent_id / RECORD).is_file():
            raise StoreError("There is no such imported agent.")
        return self.root / agent_id

    def load(self, agent_id: str) -> tuple[Agent, ImportRecord]:
        with self._lock:
            folder = self.folder(agent_id)
            agent = load_agent(folder)
            try:
                record = ImportRecord.model_validate(yaml.safe_load((folder / RECORD).read_text()))
            except (OSError, yaml.YAMLError, ValidationError) as error:
                raise AgentError(f"cannot load {folder / RECORD}: {type(error).__name__}") from error
        if set(record.tools) != {t.id for t in agent.tools}:
            raise AgentError(f"{folder}: import.yaml and tools.yaml list different tools")
        return agent, record

    # Changes

    def create(self, name: str, definitions: list[ToolDefinition]) -> tuple[str, str | None]:
        agent_id = "-".join(re.findall(r"[a-z0-9]+", name.lower()))[:60].strip("-")
        if not agent_id:
            raise StoreError("Give the agent a name with letters or digits.")
        suggestions, note = suggest_labels(definitions)
        with self._lock:
            if (self.root / agent_id).exists():
                raise StoreError(f"There is already an agent called {agent_id}.")
            record = ImportRecord(tools={d.name: ImportedTool(definition=d, suggestion=suggestions[d.name])
                                         for d in definitions})
            tools = [_unconfirmed(t) for t in record.tools.values()]
            self._save(Agent(id=agent_id, tools=tools, workflows=[], controls=[]), record)
        return agent_id, note

    def add_tools(self, agent_id: str, definitions: list[ToolDefinition]) -> str | None:
        """Add new tools. One whose definition changed must be confirmed again; the rest are left alone."""
        def fresh(record: ImportRecord) -> list[ToolDefinition]:
            return [d for d in definitions
                    if d.name not in record.tools or record.tools[d.name].definition != d]

        new = fresh(self.load(agent_id)[1])
        if not new:
            raise StoreError("These tools are already here, and none of them has changed.")
        suggestions, note = suggest_labels(new)

        def change(agent: Agent, record: ImportRecord) -> None:
            for d in new:
                record.tools[d.name] = ImportedTool(definition=d, suggestion=suggestions[d.name])
            changed = {d.name: _unconfirmed(record.tools[d.name]) for d in new}
            agent.tools = [changed.pop(t.id, t) for t in agent.tools] + list(changed.values())
            record.latest = [d.name for d in new]
        self._change(agent_id, change)
        return note

    def confirm(self, agent_id: str, tool_id: str, labels: list[Label], destination: Destination | None) -> None:
        """A person's decision about one tool. This is the only way a tool becomes confirmed."""
        def change(agent: Agent, record: ImportRecord) -> None:
            if tool_id not in record.tools:
                raise StoreError("There is no such tool.")
            ordered = [label for label in Label if label in labels]
            tool = _build_tool(record.tools[tool_id].definition, ordered, destination, LabelStatus.CONFIRMED, 1.0)
            agent.tools = [tool if t.id == tool_id else t for t in agent.tools]
        self._change(agent_id, change)

    def set_list(self, agent_id: str, name: str, values: list[str]) -> None:
        def change(agent: Agent, _record: ImportRecord) -> None:
            if name not in {a.trusted_list for t in agent.tools for a in t.args if a.trusted_list}:
                raise StoreError("No tool uses that list.")
            if not values and any(c == f"{IN} {name}" for w in agent.workflows for s in w.steps
                                  for c in s.arg_constraints.values()):
                raise StoreError("A workflow needs an approved destination, so this list cannot be empty.")
            agent.trusted_lists[name] = list(dict.fromkeys(values))
        self._change(agent_id, change)

    def add_workflow(self, agent_id: str, name: str, steps: list[tuple[str, bool]], unattended: bool) -> None:
        """Each step is a tool and whether it must also reach destinations that are not approved."""
        def change(agent: Agent, _record: ImportRecord) -> None:
            built = []
            for tool_id, anyone in steps:
                tool = agent.tool(tool_id)
                if tool is None or not tool.confirmed:
                    raise StoreError("A workflow can only use tools with confirmed labels.")
                arg = tool.destination
                if arg and not anyone and not agent.trusted_lists.get(arg.trusted_list):
                    raise StoreError(f"{tool_id}: add an approved destination first, or let this step reach anyone.")
                built.append(Step(tool=tool_id, arg_constraints={
                    arg.name: f"{NOT_IN if anyone else IN} {arg.trusted_list}"} if arg else {}))
            if not name.strip() or not built:
                raise StoreError("A workflow needs a name and at least one step.")
            agent.workflows.append(Workflow(id=_next_id("W", [w.id for w in agent.workflows]),
                                            name=" ".join(name.split()), steps=built, unattended=unattended))
        self._change(agent_id, change)

    def remove_workflow(self, agent_id: str, workflow_id: str) -> None:
        def change(agent: Agent, _record: ImportRecord) -> None:
            if workflow_id not in {w.id for w in agent.workflows}:
                raise StoreError("There is no such workflow.")
            agent.workflows = [w for w in agent.workflows if w.id != workflow_id]
        self._change(agent_id, change)

    def set_costs(self, agent_id: str, costs: dict[str, int]) -> None:
        def change(agent: Agent, _record: ImportRecord) -> None:
            if set(costs) - {c.id for c in agent.controls}:
                raise StoreError("There is no such control.")
            agent.controls = [c if costs.get(c.id, c.cost) == c.cost else
                              c.model_copy(update={"cost": costs[c.id], "cost_basis": HAND_SET})
                              for c in agent.controls]
        self._change(agent_id, change)

    def _change(self, agent_id: str, change: Callable[[Agent, ImportRecord], None]) -> None:
        with self._lock:
            agent, record = self.load(agent_id)
            change(agent, record)
            tools = {t.id: t for t in agent.tools}
            agent.workflows = [_fit_workflow(w, tools) for w in agent.workflows]
            agent.controls = suggest_controls(agent.tools, agent.controls)
            used = {a.trusted_list for t in agent.tools for a in t.args if a.trusted_list}
            agent.trusted_lists = {n: agent.trusted_lists.get(n, []) for n in sorted(used)}
            self._save(agent, record)

    def _save(self, agent: Agent, record: ImportRecord) -> None:
        def rows(items) -> list[dict]:
            return [i.model_dump(mode="json", exclude_none=True) for i in items]

        files = {
            "tools.yaml": {"agent": agent.id, "tools": rows(agent.tools)},
            "workflows.yaml": {"workflows": rows(agent.workflows)},
            "controls.yaml": {"controls": rows(agent.controls)},
            "risk.yaml": {"risk": {k: v.model_dump(mode="json", exclude_none=True) for k, v in agent.risk.items()}},
            "trusted_lists.yaml": {"trusted_lists": agent.trusted_lists},
            RECORD: record.model_dump(mode="json")}
        self.root.mkdir(parents=True, exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix=".saving-", dir=self.root))
        try:
            for name, data in files.items():
                (work / name).write_text(yaml.safe_dump(data, sort_keys=False, allow_unicode=True))
            try:
                load_agent(work)
            except AgentError as error:
                raise StoreError(f"That does not fit together: {error.__cause__ or error}") from error
            target = self.root / agent.id
            target.mkdir(exist_ok=True)
            for name in files:
                (work / name).replace(target / name)
        finally:
            shutil.rmtree(work, ignore_errors=True)


__all__ = ["DefinitionError", "Destination", "ImportRecord", "Store", "StoreError", "suggested_destination"]
