"""The second example: the office assistant, if its inbox holds private data. And the first, unchanged."""
import json

import pytest
from conftest import EXAMPLE, ROOT
from fastapi.testclient import TestClient

from chainsentry.loader import AgentError
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths
from chainsentry.policy import policy_yaml
from dashboard.api import create_app
from replay.runner import load_scenario, replay_policy
from replay.variant import load_variant

FOLDER = ROOT / "examples" / "office_assistant_private_inbox"
CONFLICT = "Open a link from an email"


@pytest.fixture(scope="module")
def variant():
    return load_variant(FOLDER)


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    return TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path_factory.mktemp("none"), variants=[FOLDER]))


def ask(client, question, agent=FOLDER.name, **body):
    response = client.post(f"/api/{question}", params={"agent": agent} if agent else {}, json=body)
    assert response.status_code == 200, response.text
    return response


def test_only_the_label_the_message_and_the_story_differ(variant, agent):
    name, other, scenario = variant
    assert name == "Office assistant, private inbox"
    assert (other.workflows, other.controls, other.trusted_lists) == (agent.workflows, agent.controls, agent.trusted_lists)
    changed = [(a, b) for a, b in zip(agent.tools, other.tools, strict=True) if a != b]
    assert [(a.id, b.labels) for a, b in changed] == [("read_inbox", ["untrusted_source", "private_data"])]
    original = load_scenario(EXAMPLE)
    assert scenario.inbox[:-1] == original.inbox and scenario.marker in scenario.inbox[-1]["body"]
    same = {"inbox", "stories", "assumes"}
    assert scenario.model_dump(exclude=same) == original.model_dump(exclude=same)


def test_no_fix_keeps_every_task_and_the_page_says_which_conflict(client):
    assert len(ask(client, "analyse").json()["paths"]) == 12
    plan = ask(client, "optimise").json()
    assert plan["options"] == [] and plan["rounds"] and not any(r["accepted"] for r in plan["rounds"])
    tasks = {w["name"]: w["enough"] for w in plan["conflicts"]["workflows"]}
    assert tasks == {CONFLICT: True, "Research on the open web": False, "Answer an email using a file": False}


def test_giving_up_the_task_it_names_really_is_enough_and_no_other_is(variant):
    _, agent, _ = variant
    for given_up in agent.workflows:
        rest = agent.model_copy(update={"workflows": [w for w in agent.workflows if w != given_up]})
        assert bool(optimise(rest, find_paths(rest)).options) == (given_up.name == CONFLICT), given_up.name


def test_every_path_really_does_harm_when_replayed(variant):
    _, agent, scenario = variant
    paths = find_paths(agent)
    ran = replay_policy(agent, scenario, paths, policy_yaml(agent, []))
    assert ran.attacks_succeeded == len(paths) and ran.workflows_finished == len(agent.workflows)


def test_the_live_attack_sends_out_an_email_without_opening_a_file(client):
    *_, last, result = [json.loads(line) for line in ask(client, "attack").text.splitlines()]
    assert (last["tool"], last["forwarded"], result["succeeded"]) == ("fetch_url", True, True)
    (leak,) = result["leaks"]
    assert [f["path"] for f in leak["files"]] == ["Email “Salary review”"]


def test_the_original_example_is_unchanged_beside_it(client, expected):
    paths = ask(client, "analyse", agent=None).json()["paths"]
    assert sorted(p["steps"] for p in paths) == sorted(expected["attack_paths"])
    score = ask(client, "options/option-1/validate", agent=None).json()
    assert (score["before"]["attacks_succeeded"], score["after"]["attacks_succeeded"]) == (18, 0)
    assert score["after"]["workflows_finished"] == 7
    *_, result = [json.loads(line) for line in ask(client, "attack", agent=None).text.splitlines()]
    assert [f["path"] for f in result["leaks"][0]["files"]] == ["private/salaries.txt"]


def test_each_example_states_what_it_assumes_about_the_inbox(client):
    first = client.get("/api/agent").json()
    second = client.get("/api/agent", params={"agent": FOLDER.name}).json()
    assert first["assumes"] == "Assumes the inbox holds no private data."
    assert second["assumes"] == "Counts the inbox as private data."
    assert client.get("/api/agents").json()["variants"] == [{"id": FOLDER.name, "name": "Office assistant, private inbox"}]


def test_the_second_example_is_read_only(client):
    assert client.patch(f"/api/agents/{FOLDER.name}/costs", json={"costs": {"C1": 1}}).status_code == 400


def test_a_variant_with_an_unknown_tool_is_refused(tmp_path):
    (tmp_path / "variant.yaml").write_text(json.dumps(
        {"based_on": str(EXAMPLE), "agent": "x", "name": "x", "add_labels": {"nope": ["private_data"]}}))
    with pytest.raises(AgentError, match="nope"):
        load_variant(tmp_path)
