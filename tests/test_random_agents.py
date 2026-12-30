"""The engine against a second, deliberately simple model of it, on small random agents.

The second model shares no code with the engine: it tries every set of controls, walks every
session state and every workflow, and keeps the cheapest sets that work.
"""
import itertools
import random

import pytest

from chainsentry.gateway import Gateway
from chainsentry.models import Agent, Control, Label, Step, Tool, ToolArg, Workflow
from chainsentry.optimiser import optimise
from chainsentry.paths import State, find_paths, open_paths, reachable_harms
from chainsentry.policy import load_policy, policy_yaml

KNOWN, STRANGER = "a@ok.example", "eve@evil.example"
STATES = list(itertools.product([False, True], repeat=2))


def random_agent(r: random.Random) -> Agent:
    tools = []
    for i in range(r.randint(2, 6)):
        checked = [ToolArg(name="dest", kind="email", trusted_list="ok", read_from=["to", "cc"])] if r.random() < .5 else []
        tools.append(Tool(id=f"t{i}", server="s", description="", args=[*checked, ToolArg(name="body")],
                          labels=[label for label in Label if r.random() < .35], label_status="confirmed"))
    controls = []
    for i in range(r.randint(1, 7)):
        when = [flag for flag in ("session.tainted", "session.private_loaded") if r.random() < .4]
        tool = r.choice(tools)
        target = {"tool": tool.id} if r.random() < .75 else {"label": r.choice(list(Label))}
        if "tool" in target and tool.destination and r.random() < .5:
            when.append("dest not in ok")
        controls.append(Control(id=f"C{i + 1}", description="", condition=" and ".join(when) or "always",
                                action=r.choice(["block", "ask"]), cost=r.randint(0, 8), **target))
    workflows = []
    for i in range(r.randint(0, 3)):
        used = [r.choice(tools) for _ in range(r.randint(1, 4))]
        workflows.append(Workflow(id=f"W{i + 1}", name="w", unattended=r.random() < .3, required=r.random() < .85, steps=[
            Step(tool=t.id, arg_constraints={"dest": r.choice(["in ok", "not in ok"])} if t.destination and r.random() < .7 else {})
            for t in used]))
    lists = {"ok": [KNOWN]} if any(t.destination for t in tools) else {}
    return Agent(id="a", tools=tools, workflows=workflows, controls=controls, trusted_lists=lists)


# The second model

def answer(agent, chosen, tool, tainted, private, known) -> str:
    facts = {"always": True, "session.tainted": tainted, "session.private_loaded": private, "dest not in ok": not known}
    actions = {str(c.action) for c in agent.controls if c.id in chosen and (c.tool == tool.id or c.label in tool.labels)
               and all(facts[part] for part in c.condition.split(" and "))}
    return "block" if "block" in actions else "ask" if "ask" in actions else "allow"


def targets(tool) -> list[bool]:
    return [True, False] if len(tool.args) == 2 else [False]


def after(tool, tainted, private) -> tuple[bool, bool]:
    return tainted or "untrusted_source" in tool.labels, private or "private_data" in tool.labels


def harms(agent, chosen) -> set:
    seen, todo, found = {(False, False)}, [(False, False)], set()
    while todo:
        tainted, private = todo.pop()
        for tool in agent.tools:
            for known in targets(tool):
                if answer(agent, chosen, tool, tainted, private, known) != "allow":
                    continue
                if tainted and "destructive" in tool.labels:
                    found.add((tool.id, "unwanted_action", tainted, private))
                if tainted and not known and "sends_out" in tool.labels and (private or "private_data" in tool.labels):
                    found.add((tool.id, "leak", tainted, private))
                if (state := after(tool, tainted, private)) not in seen:
                    seen.add(state)
                    todo.append(state)
    return found


def runs(agent, chosen, workflow) -> bool:
    state, fine = (False, False), {"allow"} if workflow.unattended else {"allow", "ask"}
    for step in workflow.steps:
        tool = next(t for t in agent.tools if t.id == step.tool)
        wanted = [step.arg_constraints["dest"] == "in ok"] if step.arg_constraints else targets(tool)
        if not any(answer(agent, chosen, tool, *state, known) in fine for known in wanted):
            return False
        state = after(tool, *state)
    return True


def subsets(agent):
    ids = [c.id for c in agent.controls]
    return (frozenset(s) for size in range(len(ids) + 1) for s in itertools.combinations(ids, size))


@pytest.mark.parametrize("batch", range(4))
def test_the_optimiser_agrees_with_trying_every_set(batch):
    fixed = 0
    for seed in range(batch * 40, batch * 40 + 40):
        agent = random_agent(random.Random(seed))
        result = optimise(agent, find_paths(agent))
        cost = {c.id: c.cost for c in agent.controls}
        works = {s: sum(cost[c] for c in s) for s in subsets(agent)
                 if not harms(agent, s) and all(runs(agent, s, w) for w in agent.workflows if w.required)}
        for option in result.options:
            chosen = frozenset(option.controls)
            assert works.get(chosen) == option.total_cost == min(works.values()), seed
            works = {s: c for s, c in works.items() if not chosen <= s}
        assert not works or len(result.options) == 3, seed
        assert bool(result.options) != bool(result.conflicts), seed
        fixed += bool(result.options)
    assert 5 < fixed < 35  # both kinds of agent were really tried


def test_the_search_and_the_gateway_agree_on_every_call():
    for seed in range(60):
        r = random.Random(seed)
        agent = random_agent(r)
        paths = find_paths(agent)
        for chosen in [frozenset(), *r.sample(list(subsets(agent)), 2)]:
            text = policy_yaml(agent, list(chosen))
            rules = load_policy(text, agent)
            found = {(h.tool, h.harm, h.tainted, h.private_loaded) for h in reachable_harms(agent, rules)}
            assert found == harms(agent, chosen), seed
            assert bool(open_paths(agent, paths, rules)) == bool(found), seed
            gateway = Gateway(agent, text, {t.id: lambda **_: "" for t in agent.tools}, lambda *_: False)
            for state, tool in itertools.product(STATES, agent.tools):
                for known in targets(tool):
                    args = {"to": KNOWN, "cc": [KNOWN if known else STRANGER]} if tool.destination else {}
                    session = gateway.open_session()
                    gateway._sessions[session].state = State(*state)
                    reply = gateway.call(session, tool.id, args)
                    expected = answer(agent, chosen, tool, *state, known)
                    assert (reply.decision, reply.delivered) == (expected, expected == "allow"), seed
