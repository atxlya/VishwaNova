"""Attack path search over the two session flags, tainted and private_loaded.

Flags are checked before each call and updated after it. The attacker is assumed to
control every call, and an approval prompt is assumed to stop an attack.
"""
from typing import NamedTuple

from .models import (ASSUMED, HAND_SET, Action, Agent, AttackPath, Harm, Label, ReachableHarm, RiskHint, Rule, Tool)
from .policy import decide


class State(NamedTuple):
    tainted: bool = False
    private_loaded: bool = False

    def after(self, tool: Tool) -> "State":
        return State(self.tainted or tool.has(Label.UNTRUSTED_SOURCE),
                     self.private_loaded or tool.has(Label.PRIVATE_DATA))


class Call(NamedTuple):
    tool: Tool
    to_trusted: bool  # False when the tool has no checked destination

    @property
    def trusted(self) -> dict[str, bool]:
        arg = self.tool.destination
        return {arg.name: self.to_trusted} if arg else {}


def _calls_to(tool: Tool) -> list[Call]:
    return [Call(tool, True), Call(tool, False)] if tool.destination else [Call(tool, False)]


def _allowed_calls(agent: Agent, rules: list[Rule], state: State) -> list[Call]:
    return [call for tool in agent.tools for call in _calls_to(tool)
            if decide(agent, rules, tool.id, *state, call.trusted) == Action.ALLOW]


def _harms(call: Call, state: State) -> set[Harm]:
    harms = set()
    # A tool that both holds private data and sends can leak it in a single call.
    has_secret = state.private_loaded or call.tool.has(Label.PRIVATE_DATA)
    if call.tool.has(Label.SENDS_OUT) and not call.to_trusted and state.tainted and has_secret:
        harms.add(Harm.LEAK)
    if call.tool.has(Label.DESTRUCTIVE) and state.tainted:
        harms.add(Harm.UNWANTED_ACTION)
    return harms


def _still_harmful(calls: list[Call], harm: Harm) -> bool:
    state = State()
    for call in calls[:-1]:
        state = state.after(call.tool)
    return harm in _harms(calls[-1], state)


def _is_minimal(calls: list[Call], harm: Harm) -> bool:
    return not any(_still_harmful(calls[:i] + calls[i + 1:], harm) for i in range(len(calls) - 1))


def find_paths(agent: Agent) -> list[AttackPath]:
    """Every minimal attack path with no controls in place, highest risk first.

    A call that changes no flag can always be removed, so only calls that change a flag
    are followed. Flags never turn off, so the search always ends.
    """
    found: dict[tuple[tuple[str, ...], Harm], None] = {}
    todo: list[tuple[State, list[Call]]] = [(State(), [])]
    while todo:
        state, history = todo.pop(0)
        for call in _allowed_calls(agent, [], state):
            calls = history + [call]
            for harm in sorted(_harms(call, state)):
                if _is_minimal(calls, harm):
                    # Keyed by tool order, so trusted and untrusted versions of an
                    # earlier step are one path. Two different harms stay separate.
                    found.setdefault((tuple(c.tool.id for c in calls), harm))
            if state.after(call.tool) != state:
                todo.append((state.after(call.tool), calls))
    paths = [_describe(agent, list(steps), harm) for steps, harm in found]
    paths.sort(key=lambda p: -p.risk)
    for number, path in enumerate(paths, 1):
        path.id = f"P{number}"
    return paths


def open_paths(agent: Agent, paths: list[AttackPath], rules: list[Rule]) -> list[AttackPath]:
    """The paths an attacker could still walk from start to finish under these rules."""
    return [p for p in paths if _is_open(agent, p, rules)]


def _is_open(agent: Agent, path: AttackPath, rules: list[Rule]) -> bool:
    state = State()
    for i, tool in enumerate(map(agent.tool, path.steps)):
        last = i == len(path.steps) - 1
        if not any(decide(agent, rules, tool.id, *state, call.trusted) == Action.ALLOW
                   and (not last or path.harm in _harms(call, state)) for call in _calls_to(tool)):
            return False
        state = state.after(tool)
    return True


def reachable_harms(agent: Agent, rules: list[Rule]) -> list[ReachableHarm]:
    """Search every state the attacker can reach, without relying on the listed paths."""
    seen, todo, harms = {State()}, [State()], []
    while todo:
        state = todo.pop(0)
        for call in _allowed_calls(agent, rules, state):
            harms += [ReachableHarm(harm=h, tool=call.tool.id, **state._asdict())
                      for h in sorted(_harms(call, state))]
            following = state.after(call.tool)
            if following not in seen:
                seen.add(following)
                todo.append(following)
    return harms


def _describe(agent: Agent, steps: list[str], harm: Harm) -> AttackPath:
    tools = [agent.tool(s) for s in steps]
    earlier, last = tools[:-1], tools[-1]

    def hint(tool: Tool) -> RiskHint:
        return agent.risk.get(tool.id, RiskHint())

    source = next(t for t in earlier if t.has(Label.UNTRUSTED_SOURCE))
    who = hint(source).source_phrase or f"outside content from {source.id}"
    if harm == Harm.UNWANTED_ACTION:
        scored, damage = last, hint(last).damage
        text = f"{who} can make your agent {hint(last).action_phrase or f'misuse {last.id}'}."
    else:
        private = next((t for t in earlier if t.has(Label.PRIVATE_DATA)), last)
        scored, damage = private, hint(private).damage
        data = hint(private).data_phrase or f"private data from {private.id}"
        how = hint(last).send_phrase or f"through {last.id}"
        if tools.index(private) < tools.index(source):
            text = f"after your agent has opened {data}, {who} can make it send the contents out {how}."
        else:
            text = f"{who} can make your agent open {data} and send the contents out {how}."
    return AttackPath(id="", steps=steps, harm=harm, likelihood=hint(source).likelihood,
                      damage=damage, explanation=text[0].upper() + text[1:],
                      score_basis=HAND_SET if {source.id, scored.id} <= set(agent.risk) else ASSUMED)
