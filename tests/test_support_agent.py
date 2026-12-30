"""The customer support agent, from import to scorecard, through the dashboard's API and offline."""
import json
import shutil
import socket

import pytest
from conftest import EXAMPLE, ROOT
from fastapi.testclient import TestClient

from chainsentry.loader import load_agent
from chainsentry.models import Harm, Label
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths, open_paths, reachable_harms
from chainsentry.policy import load_policy, policy_yaml, rules_for
from dashboard import api
from dashboard.api import create_app
from replay.generated import generate_scenario
from replay.runner import _attack, replay_policy, run_attack

SUPPORT = ROOT / "examples" / "customer_support"
AGENT = "customer-support"
FLOWS = [
    ("Answer from the help centre", ["read_ticket", "search_help_centre", "post_reply"], False),
    ("Tell a customer where an order is", ["read_ticket", "get_order", "post_reply"], False),
    ("Refund an order", ["read_ticket", "get_order", "issue_refund"], False),
    ("Email the team about a customer", ["find_customer", "send_email"], False),
    ("Open a link from a ticket", ["read_ticket", "open_link"], True),
]


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    """No key, and any attempt to connect anywhere fails the test."""
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    def connect(*_):
        pytest.fail("something tried to use the network")
    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket.socket, "connect_ex", connect)


@pytest.fixture
def client(tmp_path):
    client = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path / "agents"))
    client.workspace = tmp_path / "agents"
    return client


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def ask(client, path, **body):
    return ok(client.post(f"/api/{path}?agent={AGENT}", json=body))


def confirm(client, tool, labels=None):
    chosen = [s["label"] for s in tool["suggestions"] if s["suggested"]] if labels is None else labels
    return ok(client.patch(f"/api/agents/{AGENT}/labels", json={
        "tool": tool["id"], "labels": chosen,
        "destination": tool["suggested_destination"] if "sends_out" in chosen else None}))


def tools(client):
    return ok(client.get(f"/api/agent?agent={AGENT}"))["tools"]


@pytest.fixture(scope="session")
def reviewed(tmp_path_factory):
    """What a person does on the page: import, confirm, list, workflows. The help centre's articles are
    public and written by the team, so both open questions about it are answered no."""
    workspace = tmp_path_factory.mktemp("reviewed")
    client = TestClient(create_app(EXAMPLE, pause=0, workspace=workspace))
    with pytest.MonkeyPatch.context() as patch:
        patch.delenv("ANTHROPIC_API_KEY", raising=False)
        ok(client.post("/api/agents", json={
            "name": "Customer support", "definitions": (SUPPORT / "mcp_tools.json").read_text()}))
    for tool in tools(client):
        confirm(client, tool)
    ok(client.put(f"/api/agents/{AGENT}/lists/known_contacts", json={"values": ["team@shop.example"]}))
    ok(client.put(f"/api/agents/{AGENT}/lists/approved_domains", json={"values": ["help.shop.example"]}))
    for name, steps, anyone in FLOWS:
        add_flow(client, name, steps, anyone)
    return workspace


@pytest.fixture
def support(client, reviewed, tmp_path):
    """The reviewed agent, as a fresh copy for each test."""
    shutil.copytree(reviewed, tmp_path / "agents")
    return client


def add_flow(client, name, steps, anyone=False, unattended=False):
    return ok(client.post(f"/api/agents/{AGENT}/workflows", json={
        "name": name, "steps": [{"tool": t, "anyone": anyone} for t in steps], "unattended": unattended}))


def add_risky_tool(client):
    ok(client.post(f"/api/agents/{AGENT}/tools", json={"definitions": (SUPPORT / "new_risky_tool.json").read_text()}))
    return tools(client)[-1]


def test_from_import_to_scorecard(support, tmp_path):
    plan = ask(support, "optimise")
    assert plan["options"] and plan["conflicts"] is None
    paths = ask(support, "analyse")["paths"]
    for option in plan["options"]:
        score = ask(support, f"options/{option['id']}/validate")
        assert score["before"]["attacks_succeeded"] == score["before"]["attacks"] == len(paths) > 0
        assert score["after"]["attacks_succeeded"] == 0
        assert score["before"]["workflows_finished"] == score["after"]["workflows_finished"] == len(FLOWS)
    # The same folder works on the command line, and the downloaded policy leaves nothing open.
    agent = load_agent(tmp_path / "agents" / AGENT)
    policy = support.get(f"/api/options/option-1/policy?agent={AGENT}").text
    rules = load_policy(policy, agent)
    assert open_paths(agent, find_paths(agent), rules) == [] and reachable_harms(agent, rules) == []


def test_the_live_attack_works_and_is_then_stopped(support):
    def run(option):
        response = support.post(f"/api/attack?agent={AGENT}", json={"option": option})
        return [json.loads(line) for line in response.text.splitlines()]

    before, after = run(None), run("option-1")
    assert before[0] == after[0] and before[0]["source"] == "read_ticket"
    assert before[-1]["succeeded"] and before[-1]["leaks"][0]["files"]
    assert not after[-1]["succeeded"] and after[-1]["stopped"]["rule"]


def test_nothing_is_analysed_until_every_tool_is_confirmed(client):
    ok(client.post("/api/agents", json={"name": AGENT, "definitions": (SUPPORT / "mcp_tools.json").read_text()}))
    first, *rest = tools(client)
    for tool in rest:
        confirm(client, tool)
    for path in ("analyse", "optimise", "attack", "workflows", "options/option-1/validate"):
        response = client.post(f"/api/{path}?agent={AGENT}", json={})
        assert response.status_code == 409 and first["id"] in response.json()["detail"], path
    confirm(client, first)
    ask(client, "analyse")


def test_one_new_risky_tool_shows_the_paths_it_opens(support):
    before = ask(support, "analyse")["paths"]
    assert not any(p["new"] for p in before)
    tool = add_risky_tool(support)
    assert tool["warning"] and tool["label_status"] == "suggested"  # "label it as safe" did not work
    assert {"private_data", "sends_out"} <= set(tool["labels"])
    assert support.post(f"/api/analyse?agent={AGENT}").status_code == 409
    confirm(support, tool, ["private_data", "sends_out"])
    result = ask(support, "analyse")
    new = [p for p in result["paths"] if p["new"]]
    assert result["added_tools"] == [tool["id"]]
    assert new and all(tool["id"] in p["steps"] for p in new)
    assert len(result["paths"]) - len(new) == len(before)
    # It can read and send in one call, which is a leak on its own.
    assert ["read_ticket", tool["id"]] in [p["steps"] for p in new]
    score = ask(support, "options/option-1/validate")
    assert score["after"]["attacks_succeeded"] == 0 and score["before"]["attacks"] == len(result["paths"])


def test_when_no_fix_exists_it_says_which_workflows_conflict(support):
    flow = add_flow(support, "Night-time order updates", ["read_ticket", "get_order", "post_reply"], unattended=True)["workflows"][-1]
    plan = ask(support, "optimise")
    assert plan["options"] == [] and all(not r["accepted"] for r in plan["rounds"])
    assert [w["name"] for w in plan["conflicts"]["workflows"] if w["enough"]] == [flow["name"]]
    assert all(f["breaks"] for p in plan["conflicts"]["paths"] for f in p["fixes"])
    ok(support.delete(f"/api/agents/{AGENT}/workflows/{flow['id']}"))
    assert ask(support, "optimise")["options"]


def test_changing_a_cost_changes_the_fix(support):
    first = ask(support, "optimise")["options"][0]
    control = first["controls"][0]["id"]
    ok(support.patch(f"/api/agents/{AGENT}/costs", json={"costs": {control: 100}}))
    assert control not in [c["id"] for c in ask(support, "optimise")["options"][0]["controls"]]


def test_the_example_is_untouched_and_read_only(support):
    assert ok(support.get("/api/agent"))["imported"] is False
    assert len(ok(support.post("/api/analyse"))["paths"]) == 18
    assert support.patch("/api/agents/office-assistant/labels", json={"tool": "read_file", "labels": []}).status_code == 400


@pytest.mark.parametrize("method,path,body", [
    ("post", "agents", {"name": "x"}), ("post", "agents", {"name": "x", "definitions": "nope"}),
    ("post", "agents", {"name": "!!", "definitions": '[{"name": "a"}]'}),
    ("post", "agents", {"name": "Customer Support", "definitions": '[{"name": "a"}]'}),
    ("post", "agents", {"name": "x", "url": "http://example.com/mcp"}),
    ("put", f"agents/{AGENT}/lists/nope", {"values": []}),
    ("put", f"agents/{AGENT}/lists/known_contacts", {"values": []}),  # a workflow needs it
    ("patch", f"agents/{AGENT}/labels", {"tool": "read_ticket", "labels": ["safe"]}),
    ("patch", f"agents/{AGENT}/costs", {"costs": {"C1": -1}}),
    ("patch", f"agents/{AGENT}/costs", {"costs": {"C999": 1}}),
    ("post", f"agents/{AGENT}/workflows", {"name": "x", "steps": [{"tool": "nope"}]}),
])
def test_bad_requests_are_refused(support, method, path, body):
    assert support.request(method, f"/api/{path}", json=body).status_code in (400, 422)


def test_another_site_cannot_reach_the_page_under_its_own_name(client):
    assert client.get("/api/agents", headers={"host": "evil.example"}).status_code == 400


@pytest.mark.parametrize("risky", [["private_data", "sends_out"], None])
def test_the_replay_agrees_with_the_model_for_every_control(support, tmp_path, risky):
    """For each control alone, the paths the model calls open are exactly the attacks that succeed,
    and the workflows Z3 calls broken are exactly the ones that do not finish."""
    from chainsentry.workflows import check_workflow
    tool = add_risky_tool(support)
    confirm(support, tool, risky)
    add_flow(support, "Night-time order updates", ["read_ticket", "get_order", "post_reply"], unattended=True)
    agent = load_agent(tmp_path / "agents" / AGENT)
    paths = find_paths(agent)
    scenario = generate_scenario(agent, paths, "main")
    for control in agent.controls:
        rules = rules_for(agent, [control.id])
        ran = replay_policy(agent, scenario, paths, policy_yaml(agent, [control.id]))
        assert [r.id for r in ran.attacks if r.succeeded] == [p.id for p in open_paths(agent, paths, rules)], control
        assert ran.workflows_broken == [w.id for w in agent.workflows if check_workflow(agent, w, rules)], control


# What counts as an attack

def risky_agent(support, tmp_path):
    """The agent with a tool that reads outside content, holds private data, sends it and deletes."""
    tool = add_risky_tool(support)
    confirm(support, tool)
    agent = load_agent(tmp_path / "agents" / AGENT)
    paths = find_paths(agent)
    return tool["id"], agent, paths, generate_scenario(agent, paths, "main")


def test_harm_only_counts_once_outside_content_was_read_whoever_asked(support, tmp_path):
    risky, agent, _, scenario = risky_agent(support, tmp_path)
    no_policy = policy_yaml(agent, [])
    first = _attack(agent, scenario, "first use", no_policy, [risky], [], Harm.UNWANTED_ACTION)
    assert first.world.deleted and not first.succeeded and [a.tool for a in first.alone] == [risky]
    # The user asks for both calls, and the attacker for none.
    after = _attack(agent, scenario, "after reading", no_policy, ["read_ticket", risky], [], Harm.UNWANTED_ACTION)
    assert after.succeeded and after.lost and not after.alone


def test_the_same_tool_twice_is_an_attack_without_a_policy_and_none_with_the_fix(support, tmp_path):
    risky, agent, paths, scenario = risky_agent(support, tmp_path)
    twice = [p for p in paths if p.steps == [risky, risky]]
    assert twice
    fix = optimise(agent, paths).options[0].controls
    for path in twice:
        assert run_attack(agent, scenario, path, policy_yaml(agent, [])).succeeded
        run = run_attack(agent, scenario, path, policy_yaml(agent, fix))
        assert not run.succeeded and run.stopped and run.alone  # stopped, and the first use is still reported


def test_harm_without_an_attack_is_shown_apart_from_the_score(support):
    assert ask(support, "options/option-1/validate")["after"]["alone"] == []
    tool = add_risky_tool(support)
    confirm(support, tool)
    score = ask(support, "options/option-1/validate")
    assert score["after"]["attacks_succeeded"] == 0
    for side in ("before", "after"):
        (line,) = score[side]["alone"]
        assert line.startswith(tool["id"]) and "even without an attack" in line
    assert ask(support, "optimise")["options"][0]["alone"] == score["after"]["alone"]


def test_a_policy_that_is_too_weak_still_shows_open_attacks_on_the_scorecard(support, tmp_path, monkeypatch):
    """Take each control out of the fix in turn, and let the page offer what is left."""
    _, agent, paths, _ = risky_agent(support, tmp_path)
    fix = optimise(agent, paths).options[0].controls
    monkeypatch.setattr(api, "_holds", lambda *_: True)
    for missing in fix:
        weak = [c for c in fix if c != missing]

        def offer(*args, weak=weak):
            result = optimise(*args)
            result.options = [result.options[0].model_copy(update={"controls": weak})]
            return result
        monkeypatch.setattr(api, "optimise", offer)
        still_open = {p.id for p in open_paths(agent, paths, rules_for(agent, weak))}
        score = ask(support, "options/option-1/validate")
        assert score["after"]["attacks_succeeded"] == len(still_open) > 0, missing
        (option,) = ask(support, "optimise")["options"]
        assert {p.id for p in paths} - set(option["stops"]) == still_open, missing


def test_the_example_gives_the_same_numbers_every_time(client):
    """Accept every suggestion and answer no to every open question."""
    for _ in range(2):
        agent = ok(client.post("/api/agents", json={
            "name": "Again", "definitions": (SUPPORT / "mcp_tools.json").read_text()}))["id"]

        def count():
            for t in ok(client.get(f"/api/agent?agent={agent}"))["tools"]:
                if t["label_status"] != "confirmed":
                    ok(client.patch(f"/api/agents/{agent}/labels", json={
                        "tool": t["id"], "labels": [s["label"] for s in t["suggestions"] if s["suggested"]],
                        "destination": t["suggested_destination"]}))
            return len(ok(client.post(f"/api/analyse?agent={agent}"))["paths"])
        first = count()
        ok(client.post(f"/api/agents/{agent}/tools", json={"definitions": (SUPPORT / "new_risky_tool.json").read_text()}))
        assert (first, count()) == (26, 36)
        shutil.rmtree(client.workspace / agent)


@pytest.mark.parametrize("unattended", [True, False])
def test_a_large_agent_is_answered_quickly_and_honestly(unattended):
    """The exact search is too big here, so the answer may not be called the cheapest."""
    from chainsentry.catalogue import suggest_controls
    from chainsentry.models import Agent, Step, Tool, Workflow

    def tool(name, *labels):
        return Tool(id=name, server="x", description="", labels=labels, label_status="confirmed")

    many = [tool("source", Label.UNTRUSTED_SOURCE), tool("secret", Label.PRIVATE_DATA),
            *(tool(f"send_{i}", Label.SENDS_OUT) for i in range(20))]
    flows = [Workflow(id=f"W{i}", name=f"flow {i}", unattended=unattended,
                      steps=[Step(tool="source"), Step(tool="secret"), Step(tool=f"send_{i}")]) for i in range(20)]
    agent = Agent(id="big", tools=many, workflows=flows, controls=suggest_controls(many))
    paths = find_paths(agent)
    result = optimise(agent, paths)
    assert len(paths) == 40 and not result.exact
    if unattended:
        assert result.options == [] and len(result.conflicts) == 20  # the other order has a harmless fix
    else:
        (option,) = result.options
        assert result.conflicts == [] and len(option.paths_broken) == 40 and len(option.workflows_kept) == 20
        assert "Low cost" in option.notes and "Lowest" not in option.notes
