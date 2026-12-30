"""Read an agent from a folder of YAML files and check that the files agree."""
from pathlib import Path

import yaml
from pydantic import ValidationError

from .conditions import parse_list_check
from .models import Agent
from .policy import check_against_tool, check_rule, exact_lists, rules_for


class AgentError(ValueError):
    pass


def load_agent(folder: str | Path) -> Agent:
    folder = Path(folder)
    try:
        def read(name):
            return yaml.safe_load((folder / f"{name}.yaml").read_text())

        tools = read("tools")
        agent = Agent(id=tools["agent"], tools=tools["tools"],
                      workflows=read("workflows")["workflows"],
                      controls=read("controls")["controls"], risk=read("risk")["risk"],
                      trusted_lists=read("trusted_lists")["trusted_lists"])
        _check(agent)
    except (OSError, yaml.YAMLError, KeyError, TypeError, ValidationError, ValueError) as error:
        raise AgentError(f"cannot load agent from {folder}: {error}") from error
    return agent


def _check(agent: Agent) -> None:
    for kind in (agent.tools, agent.workflows, agent.controls):
        ids = [item.id for item in kind]
        if len(ids) != len(set(ids)):
            raise AgentError(f"duplicate id in {ids}")
    # Kept in exact form, so that everything that reads the lists agrees with the gateway.
    agent.trusted_lists = exact_lists(agent, agent.trusted_lists)
    known = {t.id for t in agent.tools}
    used = [*agent.risk, *(c.tool for c in agent.controls if c.tool),
            *(s.tool for w in agent.workflows for s in w.steps)]
    if unknown := set(used) - known:
        raise AgentError(f"unknown tools: {sorted(unknown)}")
    for rule in rules_for(agent, [c.id for c in agent.controls]):
        check_rule(agent, rule)
    for workflow in agent.workflows:
        for step in workflow.steps:
            for arg, constraint in step.arg_constraints.items():
                check = parse_list_check(f"{arg} {constraint}")
                check_against_tool(check, agent.tool(step.tool))
                if check.wants_trusted and not agent.trusted_lists.get(check.trusted_list):
                    raise AgentError(f"{workflow.id} needs an approved destination, but {check.trusted_list} is empty")
