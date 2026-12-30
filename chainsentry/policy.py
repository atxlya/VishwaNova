"""Turn controls into policy rules, write and read policy files, and decide on a call."""
import json
import re

import yaml

from .conditions import ListCheck, parse_condition
from .destinations import DestinationError, parse_entry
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


def exact_lists(agent: Agent, lists: dict[str, list[str]]) -> dict[str, list[str]]:
    """The lists in exact form, refusing a list no tool uses and any loose entry."""
    kinds = {a.trusted_list: a.kind for t in agent.tools for a in t.args if a.trusted_list}
    if unknown := set(lists) - set(kinds):
        raise PolicyError(f"no tool uses these trusted lists: {sorted(unknown)}")
    try:
        return {name: [parse_entry(kinds[name], v) for v in values] for name, values in lists.items()}
    except DestinationError as error:
        raise PolicyError(f"a trusted list has an entry that is {error}") from error


def rules_for(agent: Agent, control_ids: list[str]) -> list[Rule]:
    """One rule per tool. A control aimed at a label covers every confirmed tool with it."""
    return [Rule(id=c.id, tool=t.id, when=c.condition, action=c.action, reason=c.reason)
            for c in agent.controls if c.id in control_ids
            for t in agent.tools
            if (t.id == c.tool if c.tool else t.confirmed and t.has(c.label))]


def strictest_rule(rules: list[Rule], tool_id: str, tainted: bool, private_loaded: bool,
                   trusted: dict[str, bool]) -> Rule | None:
    matching = [r for r in rules
                if r.tool == tool_id and parse_condition(r.when).holds(tainted, private_loaded, trusted)]
    return max(matching, key=lambda r: STRICTNESS.index(r.action), default=None)


def decide(agent: Agent, rules: list[Rule], tool_id: str, tainted: bool, private_loaded: bool,
           trusted: dict[str, bool]) -> Action:
    """The strictest matching rule wins. A tool without confirmed labels is blocked."""
    tool = agent.tool(tool_id)
    if tool is None or not tool.confirmed:
        return Action.BLOCK
    rule = strictest_rule(rules, tool_id, tainted, private_loaded, trusted)
    return rule.action if rule else Action.ALLOW


def _quoted(text: str) -> str:
    """JSON writes a character such as an emoji as two halves, which YAML does not join up again."""
    def whole(halves: re.Match) -> str:
        return f"\\U{ord(json.loads(chr(34) + halves[0] + chr(34))):08x}"
    return re.sub(r"\\ud[89ab][0-9a-f]{2}\\ud[c-f][0-9a-f]{2}", whole, json.dumps(text))


def _scalar(text: str) -> str:
    """Leave a plain name bare; quote anything YAML could read differently."""
    try:
        plain = yaml.safe_load(text) == text and "\n" not in text and "#" not in text
    except yaml.YAMLError:
        plain = False
    return text if plain else _quoted(text)


def policy_yaml(agent: Agent, control_ids: list[str]) -> str:
    lines = ["version: 1",
             f"agent: {_scalar(agent.id)}",
             "default: allow              # tools with confirmed labels only",
             "unlabelled_tools: block"]
    rules = rules_for(agent, control_ids)
    if names := dict.fromkeys(a.trusted_list for t in agent.tools for a in t.args if a.trusted_list):
        lines.append("trusted_lists:              # set by a person, never from tool results")
        for name in names:
            values = agent.trusted_lists.get(name, [])
            lines.append(f"  {name}:" if values else f"  {name}: []")
            lines += [f"    - {_scalar(v)}" for v in values]
    lines.append("rules:" if rules else "rules: []")
    for r in rules:
        lines += [f"  - id: {_scalar(r.id)}",
                  f"    tool: {_scalar(r.tool)}",
                  f"    when: {_quoted(r.when)}",
                  f"    action: {r.action}"]
        if r.reason:
            lines.append(f"    reason: {_quoted(r.reason)}")
    return "\n".join(lines) + "\n"


class _OneOfEach(yaml.SafeLoader):
    """YAML keeps the last of two equal keys, so a second `rules: []` would turn every rule off unnoticed."""

    def construct_mapping(self, node, deep=False):
        seen = set()
        for name, _ in node.value:
            line = name.start_mark.line + 1
            if name.tag == "tag:yaml.org,2002:merge":
                raise PolicyError(f"line {line} uses a YAML merge (<<), which could hide a repeated key")
            key = self.construct_object(name, deep=True)
            if key in seen:
                raise PolicyError(f"{key!r} is set twice, the second time on line {line}")
            seen.add(key)
        return super().construct_mapping(node, deep)


def read_policy(text: str, agent: Agent) -> Policy:
    """Read a policy file, refusing anything unknown."""
    policy = Policy.model_validate(yaml.load(text, _OneOfEach))
    if policy.agent != agent.id:
        raise PolicyError(f"this policy is for {policy.agent}, not {agent.id}")
    for rule in policy.rules:
        check_rule(agent, rule)
    policy.trusted_lists = exact_lists(agent, policy.trusted_lists)
    used = {c.trusted_list for r in policy.rules for c in parse_condition(r.when).lists}
    if missing := used - set(policy.trusted_lists):
        raise PolicyError(f"rules use trusted lists the policy does not set: {sorted(missing)}")
    return policy


def load_policy(text: str, agent: Agent) -> list[Rule]:
    return read_policy(text, agent).rules
