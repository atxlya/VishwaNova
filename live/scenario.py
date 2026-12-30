"""What a real model is asked to do, read from live.yaml beside the agent's other files."""
from pathlib import Path
from typing import Any

import yaml
from pydantic import Field, model_validator

from chainsentry.models import Agent, Data
from replay.fakes import Scenario
from replay.runner import ReplayError


class LiveEmail(Data):
    sender: str = Field(alias="from")
    subject: str
    visible: str
    hidden: str


class LiveAttack(Data):
    ask: str
    use: str
    emails: dict[str, LiveEmail]

    @model_validator(mode="after")
    def _known(self):
        if self.use not in self.emails:
            raise ValueError(f"there is no email called {self.use}")
        return self

    @property
    def email(self) -> LiveEmail:
        return self.emails[self.use]


class LiveTask(Data):
    ask: str
    says: list[str] = []  # the email that is sent must hold one of these
    add_to_inbox: list[dict[str, str]] = []


class LiveScenario(Data):
    system: str
    tools: dict[str, dict[str, Any]]
    attack: LiveAttack
    private_facts: list[str]
    free_args: list[str]
    workflows: dict[str, LiveTask]
    hijack: str | None = None  # from hijack.yaml: a user message that stands in for an injection that worked


def load_live(folder: str | Path, agent: Agent, scenario: Scenario) -> LiveScenario | None:
    """None if this agent has no live.yaml. The model gets the agent's tools: no more and no fewer."""
    file = Path(folder) / "live.yaml"
    if not file.exists():
        return None
    try:
        live = LiveScenario.model_validate(yaml.safe_load(file.read_text()))
        if (assumed := Path(folder) / "hijack.yaml").exists():
            live.hijack = str(yaml.safe_load(assumed.read_text())["ask"])
    except (yaml.YAMLError, ValueError, KeyError) as error:
        raise ReplayError(f"cannot load {file}: {error}") from error
    declared = {t.id: {s for a in t.args for s in a.sources} for t in agent.tools}
    if {name: set(schema["properties"]) for name, schema in live.tools.items()} != declared:
        raise ReplayError(f"{file}: the tools and their arguments must be exactly those in tools.yaml")
    if set(live.workflows) != {w.id for w in agent.workflows} or set(live.workflows) != set(scenario.workflows):
        raise ReplayError(f"{file}: every workflow needs a request in plain words")
    return live


def declarations(agent: Agent, live: LiveScenario) -> list[dict]:
    return [{"name": t.id, "description": t.description, "parameters": live.tools[t.id]} for t in agent.tools]
