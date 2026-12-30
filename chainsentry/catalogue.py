"""Suggest controls for an agent from its confirmed labels: the PDF's control catalogue (section 7).

  Limit the arguments       approved destinations only
  Limit by session state    the same, or a block, only once the session is tainted or holds private data
  Ask a person              pause before the action
  Split the agent           the two label-wide blocks: chosen together, no session holds both
                            outside content and private data
  Remove the tool           block it always
"""
from .models import CATALOGUE, Action, Agent, ArgKind, Control, Label, Tool

# Default costs on the PDF's scale: 1 for a silent limit that rarely matters, 3 for an approval
# prompt, 5 for a blocked task. They are a judgement, and the person can change every one.
RARE_LIMIT, LIMIT, ASK, REMOVE = 1, 2, 3, 5

APPROVED = {ArgKind.EMAIL: "addresses", ArgKind.WEB_HOST: "sites", ArgKind.TEXT: "destinations"}


def suggest_controls(tools: list[Tool], current: list[Control] = ()) -> list[Control]:
    """Every control the labels call for. One that is already there keeps its id and its cost."""
    wanted = [c for t in tools if t.confirmed for c in _for_tool(t)] + _for_labels(tools)
    existing = {_key(c): c for c in current}
    number = max((int(c.id[1:]) for c in current if c.id[1:].isdecimal()), default=0)
    result = []
    for control in wanted:
        if old := existing.get(_key(control)):
            control = control.model_copy(update={"id": old.id, "cost": old.cost, "cost_basis": old.cost_basis})
        else:
            number += 1
            control = control.model_copy(update={"id": f"C{number}"})
        result.append(control)
    return sorted(result, key=lambda c: int(c.id[1:]))


def _key(c: Control) -> tuple:
    return c.tool, c.label, c.condition, c.action


def _control(what: str, plain: str, condition: str, action: Action, cost: int, reason: str, **target) -> Control:
    return Control(id="", description=what, plain=plain, condition=condition, action=action, cost=cost,
                   cost_basis=CATALOGUE, reason=reason, **target)


def _for_tool(tool: Tool) -> list[Control]:
    name, found = tool.id, []
    if not (tool.has(Label.SENDS_OUT) or tool.has(Label.DESTRUCTIVE)):
        return found
    if tool.has(Label.SENDS_OUT):
        if arg := tool.destination:
            places, away = APPROVED[arg.kind], f"{arg.name} not in {arg.trusted_list}"
            found += [
                _control(f"{name}: approved {places} only", f"The agent may only use {name} with approved {places}.",
                         away, Action.BLOCK, LIMIT, "Stops data going to strangers", tool=name),
                _control(f"{name}: approved {places} only, after a private read",
                         f"After opening private data, the agent may only use {name} with approved {places}.",
                         f"session.private_loaded and {away}", Action.BLOCK, RARE_LIMIT,
                         "Stops private data going to strangers", tool=name)]
        else:
            found.append(_control(
                f"{name}: blocked once the session has both outside content and private data",
                f"After reading outside content and opening private data, the agent may not use {name}.",
                "session.tainted and session.private_loaded", Action.BLOCK, LIMIT,
                "Stops private data leaving when outside content may be in control", tool=name))
    return found + [
        _control(f"{name}: ask a person once tainted",
                 f"After reading outside content, the agent must ask a person before it uses {name}.",
                 "session.tainted", Action.ASK, ASK, "A person checks any use after reading outside content", tool=name),
        _control(f"Remove {name}", f"The agent can no longer use {name} at all.", "always", Action.BLOCK, REMOVE,
                 f"The agent cannot use {name} at all", tool=name)]


def _for_labels(tools: list[Tool]) -> list[Control]:
    if not all(any(t.confirmed and t.has(label) for t in tools)
               for label in (Label.UNTRUSTED_SOURCE, Label.PRIVATE_DATA)):
        return []
    return [
        _control("Block private reads once tainted", "After reading outside content, the agent may not open private data.",
                 "session.tainted", Action.BLOCK, LIMIT, "Outside content cannot lead the agent to private data",
                 label=Label.PRIVATE_DATA),
        _control("Block untrusted reads after a private read",
                 "After opening private data, the agent may not read outside content.",
                 "session.private_loaded", Action.BLOCK, LIMIT,
                 "Outside content cannot reach an agent that holds private data", label=Label.UNTRUSTED_SOURCE)]


def without(agent: Agent, tool_ids: list[str]) -> Agent:
    """The same agent before these tools were added, to see what they changed."""
    return agent.model_copy(update={"tools": [t for t in agent.tools if t.id not in tool_ids]})
