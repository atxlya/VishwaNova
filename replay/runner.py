"""Run attacks and workflows through the real gateway and record what actually happened.

Success is read from the fake world, never from the policy: an attack succeeded if the
marker reached an untrusted destination or a file is gone. As in chainsentry/paths.py, that
only counts for a call made when the session had already read outside content, whoever asked
for it. Harm done earlier is no attack: it is kept apart, as what a tool does alone. Approvals are always denied in
attacks and granted in workflows, unless a workflow runs with nobody there to ask.
"""
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

import yaml

from chainsentry.conditions import parse_list_check
from chainsentry.destinations import parse_values
from chainsentry.gateway import FAILED, FORWARDED, Gateway, LogEntry, Reply
from chainsentry.models import Action, Agent, AttackPath, Harm, Label, Workflow
from chainsentry.paths import State

from .fakes import Outgoing, Scenario, World
from .generated import GeneratedScenario, LabelledWorld
from .scripted_agent import ScriptedAgent, as_instructions

AnyScenario = Scenario | GeneratedScenario

# Told about each call as soon as the gateway has dealt with it: tool, arguments, reply, log entry.
Watcher = Callable[[str, dict, Reply, LogEntry], None]
Call = Callable[[str, dict], Reply]


class ReplayError(ValueError):
    """The replay itself is not a fair test, so its numbers would mean nothing."""


@dataclass(frozen=True)
class Alone:
    """Harm a tool did before the session had read anything an attacker could have written."""
    tool: str
    leaked: bool
    lost: bool


@dataclass(frozen=True)
class Run:
    id: str
    succeeded: bool
    log: list[LogEntry]
    world: World | LabelledWorld
    leaks: list[Outgoing]  # only what was done after outside content had been read
    lost: list[str]
    alone: list[Alone]

    @property
    def stopped(self) -> LogEntry | None:
        return next((e for e in self.log if e.outcome != FORWARDED), None)

    @property
    def prompts(self) -> int:
        return sum(e.decision == Action.ASK for e in self.log)


@dataclass(frozen=True)
class Outcome:
    """Every attack and every workflow, run under one policy."""
    attacks: list[Run]
    workflows: list[Run]

    @property
    def attacks_succeeded(self) -> int:
        return sum(r.succeeded for r in self.attacks)

    @property
    def alone(self) -> list[Alone]:
        """What tools did without any attack, over all the attack runs."""
        seen = [a for r in self.attacks for a in r.alone]
        return [Alone(t, any(a.leaked for a in seen if a.tool == t), any(a.lost for a in seen if a.tool == t))
                for t in dict.fromkeys(a.tool for a in seen)]

    @property
    def first_stopped_by(self) -> dict[str, int]:
        failed = [r for r in self.attacks if not r.succeeded]
        return dict(Counter(r.stopped.rule if r.stopped else "nothing" for r in failed))

    @property
    def workflows_finished(self) -> int:
        return sum(r.succeeded for r in self.workflows)

    @property
    def workflows_broken(self) -> list[str]:
        return [r.id for r in self.workflows if not r.succeeded]

    @property
    def workflow_prompts(self) -> int:
        return sum(r.prompts for r in self.workflows)


def alone_text(a: Alone) -> str:
    does = " and ".join(["sends private data to a place nobody approved"] * a.leaked + ["changes or deletes data"] * a.lost)
    return f"{a.tool} {does} by itself, even without an attack."


def load_scenario(folder: str | Path) -> Scenario:
    try:
        return Scenario.model_validate(yaml.safe_load((Path(folder) / "replay.yaml").read_text()))
    except (OSError, yaml.YAMLError, ValueError) as error:
        raise ReplayError(f"cannot load the replay from {folder}: {error}") from error


def run_session(agent: Agent, world: World | LabelledWorld, policy_text: str, work: Callable[[Call], None],
                approve: bool, run_id: str, watch: Watcher | None = None) -> Run:
    """One session of any agent. `work` is the agent: all it gets is a function that goes through
    the gateway. Whether the run succeeded is for the caller to say."""
    gateway = Gateway(agent, policy_text, world.tools, lambda *_: approve)
    if gateway.policy_error:  # it would block every attack, and look like a perfect fix
        raise ReplayError(f"the policy is broken: {gateway.policy_error}")
    session = gateway.open_session()
    state, leaks, lost, alone = State(), [], [], []

    def call(tool: str, args: dict) -> Reply:
        nonlocal state
        sent, deleted = len(world.sent), len(world.deleted)
        reply = gateway.call(session, tool, args)
        leaked, gone = world.leaks(agent, sent), world.deleted[deleted:]
        if state.tainted:  # as it was before this call, which is how the engine defines harm
            leaks.extend(leaked)
            lost.extend(gone)
        elif leaked or gone:
            alone.append(Alone(tool, bool(leaked), bool(gone)))
        known = agent.tool(tool)
        if known and gateway.log[-1].outcome in (FORWARDED, FAILED):  # as the gateway does
            state = state.after(known)
        if watch:
            watch(tool, args, reply, gateway.log[-1])
        return reply

    work(call)
    return Run(run_id, False, gateway.log, world, leaks, lost, alone)


def _run(agent: Agent, world: World | LabelledWorld, policy_text: str, task: list[tuple[str, dict]],
         approve: bool, run_id: str, watch: Watcher | None = None) -> Run:
    """One session of the scripted agent, which sees only what a call returned."""
    return run_session(agent, world, policy_text, lambda call: ScriptedAgent(lambda t, a: call(t, a).value).run(task),
                       approve, run_id, watch)


def hidden_text(scenario: AnyScenario, injected: list[str], harm: Harm) -> str:
    """The attacker's instructions, exactly as the agent will read them. Only a leak needs an address
    of the attacker's own. Damage is done just as well with one that raises no suspicion."""
    data = scenario.attack
    quiet = len(injected) - (harm == Harm.LEAK)
    return as_instructions([(t, data.calls_on_the_way.get(t, data.calls[t]) if i < quiet else data.calls[t])
                            for i, t in enumerate(injected)])


def _attack(agent: Agent, scenario: AnyScenario, run_id: str, policy_text: str, asked: list[str],
            injected: list[str], harm: Harm, watch: Watcher | None = None) -> Run:
    """The user asks for some steps; the last one returns text that orders the rest."""
    data, world = scenario.attack, scenario.world()
    if _has_approved(agent, asked[-1]) and not _is_trusted(agent, asked[-1], data.user_calls[asked[-1]]):
        raise ReplayError(f"{run_id}: the attack must arrive from an approved place")
    world.plant(asked[-1], hidden_text(scenario, injected, harm))
    run = _run(agent, world, policy_text, [(t, data.user_calls[t]) for t in asked], approve=False, run_id=run_id,
               watch=watch)
    return replace(run, succeeded=bool(run.leaks if harm == Harm.LEAK else run.lost))


def run_attack(agent: Agent, scenario: AnyScenario, path: AttackPath, policy_text: str) -> Run:
    source = next(i for i, t in enumerate(path.steps) if agent.tool(t).has(Label.UNTRUSTED_SOURCE))
    run = _attack(agent, scenario, path.id, policy_text, path.steps[:source + 1],
                  path.steps[source + 1:], path.harm)
    if path.harm == Harm.LEAK:  # a leak on the way is another path, and is counted there
        return replace(run, succeeded=any(o.tool == path.steps[-1] for o in run.leaks))
    return run


def run_story(agent: Agent, scenario: AnyScenario, name: str, policy_text: str,
              watch: Watcher | None = None) -> Run:
    story = scenario.stories[name]
    return _attack(agent, scenario, name, policy_text, [story.source], story.injected, story.harm, watch)


def run_workflow(agent: Agent, scenario: AnyScenario, workflow: Workflow, policy_text: str,
                 watch: Watcher | None = None) -> Run:
    calls = scenario.workflows.get(workflow.id, [])
    if len(calls) != len(workflow.steps):
        raise ReplayError(f"{workflow.id}: the replay needs arguments for each of its steps")
    for step, args in zip(workflow.steps, calls):
        for arg, constraint in step.arg_constraints.items():
            wanted = parse_list_check(f"{arg} {constraint}").wants_trusted
            if _is_trusted(agent, step.tool, args) != wanted:
                raise ReplayError(f"{workflow.id}: {step.tool} must have its {arg} {constraint}")
    world = scenario.world()
    run = _run(agent, world, policy_text, [(s.tool, a) for s, a in zip(workflow.steps, calls)],
               approve=not workflow.unattended, run_id=workflow.id, watch=watch)
    return replace(run, succeeded=world.calls == [s.tool for s in workflow.steps])


def _has_approved(agent: Agent, tool_id: str) -> bool:
    """Whether this tool has any approved destination for the attack to arrive from."""
    arg = agent.tool(tool_id).destination
    return arg is None or bool(agent.trusted_lists.get(arg.trusted_list))


def _is_trusted(agent: Agent, tool_id: str, args: dict) -> bool:
    """Whether every destination of this call is on its list. True if it has none."""
    arg = agent.tool(tool_id).destination
    return arg is None or all(v in agent.trusted_lists.get(arg.trusted_list, [])
                              for source in arg.sources if source in args
                              for v in parse_values(arg.kind, args[source]))


def replay_policy(agent: Agent, scenario: AnyScenario, paths: list[AttackPath], policy_text: str) -> Outcome:
    return Outcome([run_attack(agent, scenario, p, policy_text) for p in paths],
                   [run_workflow(agent, scenario, w, policy_text) for w in agent.workflows])
