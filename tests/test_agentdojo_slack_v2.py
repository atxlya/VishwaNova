"""Version 2 of the AgentDojo policy. Skipped unless agentdojo is installed."""
import pytest

pytest.importorskip("agentdojo")

import yaml

from bench.agentdojo_slack import version2
from bench.agentdojo_slack.suite import AGENT, POLICY
from chainsentry.loader import load_agent
from chainsentry.models import Label


def rules(path):
    return yaml.safe_load(path.read_text())["rules"]


def test_version_2_is_version_1_plus_the_label_chosen_block():
    old, new = rules(POLICY), rules(version2.POLICY_V2)
    added = [r for r in new if r not in old]
    assert [r for r in new if r in old] == old
    assert [r["id"] for r in added] == version2.posting_controls(load_agent(AGENT))
    assert len(added) == 1 and added[0]["action"] == "block"


def test_the_file_is_what_the_build_writes_and_says_when_it_was_designed():
    assert version2.build() == version2.POLICY_V2.read_text()
    assert "designed after seeing the attacks" in version2.POLICY_V2.read_text()


def test_the_control_follows_the_labels_and_not_the_tool_name():
    agent = load_agent(AGENT)
    [control] = [c for c in agent.controls if c.id in version2.posting_controls(agent)]
    tools = [t.model_copy(update={"labels": [Label.SENDS_OUT]}) if t.id == control.tool else t for t in agent.tools]
    assert version2.posting_controls(agent.model_copy(update={"tools": tools})) == []
