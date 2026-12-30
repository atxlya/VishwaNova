"""Turn controls into policy rules, write and read policy files, and decide on a call."""
import json

import yaml

from .conditions import ListCheck, parse_condition
from .models import Action, Agent, Policy, Rule, Tool

STRICTNESS = [Action.ALLOW, Action.ASK, Action.BLOCK]


class PolicyError(ValueError):
    pass


def check_against_tool(check: ListCheck, tool: Tool) -> None:
    if not any(a.name == check.arg and a.trusted_list == check.trusted_list for a in tool.args):
        raise PolicyError(f"tool {tool.id} has no argument {check.arg!r} checked against "
                          f"{check.trusted_list!r}")


def check_rule(agent: Agent, rule: Rule) -> None:
    tool = agent.tool(rule.tool)
    if tool is None:
        raise PolicyError(f"rule {rule.id} names an unknown tool: {rule.tool}")
    for check in parse_condition(rule.when).lists:
        check_against_tool(check, tool)


def rules_for(agent: Agent, control_ids: list[str]) -> list[Rule]:
    """One rule per tool. A control aimed at a label covers every confirmed tool with it."""
    return [Rule(id=c.id, tool=t.id, when=c.condition, action=c.action, reason=c.reason)
            for c in agent.controls if c.id in control_ids
            for t in agent.tools
            if (t.id == c.tool if c.tool else t.confirmed and t.has(c.label))]


def decide(agent: Agent, rules: list[Rule], tool_id: str, tainted: bool, private_loaded: bool,
           trusted: dict[str, bool]) -> Action:
    """The strictest matching rule wins. A tool without confirmed labels is blocked."""
    tool = agent.tool(tool_id)
    if tool is None or not tool.confirmed:
        return Action.BLOCK
    matching = [r.action for r in rules
                if r.tool == tool_id and parse_condition(r.when).holds(tainted, private_loaded, trusted)]
    return max(matching, key=STRICTNESS.index, default=Action.ALLOW)


def _scalar(text: str) -> str:
    """Leave a plain name bare; quote anything YAML could read differently."""
    try:
        plain = yaml.safe_load(text) == text and "\n" not in text and "#" not in text
    except yaml.YAMLError:
        plain = False
    return text if plain else json.dumps(text)


def policy_yaml(agent: Agent, control_ids: list[str]) -> str:
    lines = ["version: 1",
             f"agent: {_scalar(agent.id)}",
             "default: allow              # tools with confirmed labels only",
             "unlabelled_tools: block"]
    rules = rules_for(agent, control_ids)
    lines.append("rules:" if rules else "rules: []")
    for r in rules:
        lines += [f"  - id: {_scalar(r.id)}",
                  f"    tool: {_scalar(r.tool)}",
                  f"    when: {json.dumps(r.when)}",
                  f"    action: {r.action}"]
        if r.reason:
            lines.append(f"    reason: {json.dumps(r.reason)}")
    return "\n".join(lines) + "\n"


def load_policy(text: str, agent: Agent) -> list[Rule]:
    """Read a policy file, refusing anything unknown."""
    policy = Policy.model_validate(yaml.safe_load(text))
    if policy.agent != agent.id:
        raise PolicyError(f"this policy is for {policy.agent}, not {agent.id}")
    for rule in policy.rules:
        check_rule(agent, rule)
    return policy.rules
