"""An example that differs from another in a few places. variant.yaml holds only the differences.

The result is an ordinary agent and scenario, so the engine and the replay treat it like any other.
"""
from pathlib import Path

import yaml

from chainsentry.loader import AgentError, load_agent
from chainsentry.models import Agent, Data, Label

from .fakes import Scenario, Story
from .runner import load_scenario


class Variant(Data):
    based_on: str
    agent: str
    name: str
    assumes: str | None = None
    add_labels: dict[str, list[Label]] = {}
    risk: dict[str, dict] = {}  # added to the hints that the tool already has
    add_to_inbox: list[dict[str, str]] = []
    stories: dict[str, Story] = {}


def load_variant(folder: str | Path) -> tuple[str, Agent, Scenario]:
    """Its name for people, the agent and the made-up world."""
    folder = Path(folder)
    try:
        change = Variant.model_validate(yaml.safe_load((folder / "variant.yaml").read_text()))
        agent, scenario = load_agent(folder / change.based_on), load_scenario(folder / change.based_on)
        if unknown := (set(change.add_labels) | set(change.risk)) - {t.id for t in agent.tools}:
            raise AgentError(f"unknown tools: {sorted(unknown)}")
        data = agent.model_dump() | {"id": change.agent}
        for tool in data["tools"]:
            tool["labels"] += [label for label in change.add_labels.get(tool["id"], []) if label not in tool["labels"]]
        for tool_id, hints in change.risk.items():
            data["risk"][tool_id] = data["risk"].get(tool_id, {}) | hints
        world = scenario.model_dump() | {"assumes": change.assumes, "stories": scenario.stories | change.stories,
                                         "inbox": scenario.inbox + change.add_to_inbox}
        return change.name, Agent.model_validate(data), Scenario.model_validate(world)
    except (OSError, yaml.YAMLError, ValueError) as error:
        raise AgentError(f"cannot load the variant in {folder}: {error}") from error
