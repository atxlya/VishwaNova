"""Changing only the example data must change the result."""
import subprocess
import sys

import pytest
from conftest import EXAMPLE, ROOT

from chainsentry.loader import AgentError
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths


def new_tool(status="confirmed"):
    def add(data):
        data["tools"].append({"id": "post_message", "server": "chat", "description": "Post a chat message",
                              "args": [{"name": "channel", "trusted_list": "team_channels"}],
                              "labels": ["sends_out"] if status == "confirmed" else [],
                              "label_status": status})
    return add


def test_a_new_tool_opens_paths_and_changes_the_fix(edited, paths, result):
    def control(data):
        data["controls"].append({"id": "C10", "description": "post_message: team channels only",
                                 "tool": "post_message", "condition": "channel not in team_channels",
                                 "action": "block", "cost": 2})

    without_control = edited(tools=new_tool())
    more = find_paths(without_control)
    added = {tuple(p.steps) for p in more} - {tuple(p.steps) for p in paths}
    assert len(more) > len(paths)
    assert added and all(steps[-1] == "post_message" for steps in added)

    # A label-wide control already covers part of the new tool's paths, but not all of them.
    assert optimise(without_control, more).options == []

    with_control = edited(tools=new_tool(), controls=control)
    options = optimise(with_control, find_paths(with_control)).options
    assert options[0].controls == ["C2", "C5", "C7", "C10"]
    assert options[0].controls != result.options[0].controls


def test_an_unlabelled_tool_is_blocked(edited, paths):
    from chainsentry.models import Action
    from chainsentry.policy import decide
    from chainsentry.workflows import check_workflow

    def use(data):
        data["workflows"].append({"id": "W8", "name": "Post an update", "steps": [{"tool": "post_message"}]})

    agent = edited(tools=new_tool("unlabelled"), workflows=use)
    assert decide(agent, [], "post_message", False, False, {}) == Action.BLOCK
    assert [p.steps for p in find_paths(agent)] == [p.steps for p in paths]
    assert "not labelled" in check_workflow(agent, agent.workflows[-1], []).reason


@pytest.mark.parametrize("file,change", [
    ("workflows", lambda d: d["workflows"][0]["steps"][0].update(tool="typo")),
    ("controls", lambda d: d["controls"][0].update(tool="typo")),
    ("controls", lambda d: d["controls"][0].update(condition="recipient not in typo")),
    ("controls", lambda d: d["controls"][1].update(id="C1")),
    ("risk", lambda d: d["risk"].update(typo={"likelihood": 1})),
    ("workflows", lambda d: d["workflows"][1]["steps"][1].update(arg_constraints={"recipient": "in typo"})),
])
def test_data_mistakes_are_refused(edited, file, change):
    with pytest.raises(AgentError):
        edited(**{file: change})


def test_the_command_prints_every_section():
    run = subprocess.run([sys.executable, "-m", "chainsentry", str(EXAMPLE)],
                         cwd=ROOT, capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    for text in ["ATTACK PATHS", "OPTIMISER ROUNDS", "FIX OPTIONS", "POLICY", "hand-set",
                 "C4 + C5 + C9", "unlabelled_tools: block", "every attack path we modelled"]:
        assert text in run.stdout
    assert run.stdout.count("version: 1") == 3
