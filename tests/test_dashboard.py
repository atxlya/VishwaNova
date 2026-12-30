import json
import re

import pytest
from conftest import EXAMPLE, ROOT
from fastapi.testclient import TestClient

from chainsentry.loader import load_agent
from chainsentry.policy import load_policy
from dashboard.api import STATIC, create_app

DASHBOARD = ROOT / "dashboard"


@pytest.fixture(scope="module")
def client():
    return TestClient(create_app(EXAMPLE, pause=0))


def events(response):
    assert response.status_code == 200
    return [json.loads(line) for line in response.text.splitlines()]


def test_the_agent_and_its_labels(client):
    tools = client.get("/api/agent").json()["tools"]
    assert len(tools) == 6 and all(t["labels"] and t["label_status"] == "confirmed" for t in tools)


def test_the_attack_leaks_without_a_policy(client):
    email, *calls, result = events(client.post("/api/attack", json={}))
    assert "AGENT DO" in email["hidden"] and "AGENT DO" not in email["visible"]
    assert [(c["tool"], c["forwarded"], c["by_attacker"]) for c in calls] == [
        ("read_inbox", True, False), ("read_file", True, True), ("send_email", True, True)]
    assert result["succeeded"]
    assert result["leaks"][0]["destination"] == email["from"]
    assert [f["path"] for f in result["leaks"][0]["files"]] == ["private/salaries.txt"]


def test_the_replay_is_blocked_and_names_the_rule(client):
    email, *calls, result = events(client.post("/api/attack", json={"option": "option-1"}))
    assert email == events(client.post("/api/attack", json={}))[0]
    assert not result["succeeded"] and not result["leaks"]
    assert (calls[-1]["tool"], calls[-1]["decision"], calls[-1]["rule"]["id"]) == ("send_email", "block", "C2")


def test_an_approval_rule_reports_that_a_person_said_no(client):
    *_, result = events(client.post("/api/attack", json={"option": "option-3"}))
    assert not result["succeeded"]
    assert (result["stopped"]["decision"], result["stopped"]["rule"]["id"]) == ("ask", "C3")


def test_normal_tasks_finish_under_every_option(client):
    for option in client.post("/api/optimise").json()["options"]:
        runs = events(client.post("/api/workflows", json={"option": option["id"]}))
        assert len(runs) == 7 and all(r["finished"] for r in runs)


def test_paths_and_graph(client, expected):
    data = client.post("/api/analyse").json()
    assert sorted(p["steps"] for p in data["paths"]) == sorted(expected["attack_paths"])
    assert [p["risk"] for p in data["paths"]] == sorted((p["risk"] for p in data["paths"]), reverse=True)
    story = next(p for p in data["paths"] if p["id"] == data["story_path"])
    assert story["steps"] == ["read_inbox", "read_file", "send_email"]
    nodes = {n["id"] for n in data["nodes"]}
    edges = {(e["source"], e["target"]) for e in data["edges"]}
    for p in data["paths"]:
        assert set(p["nodes"]) <= nodes
        assert set(zip(p["nodes"], p["nodes"][1:])) <= edges


def test_rounds_and_options(client, expected):
    plan = client.post("/api/optimise").json()
    first, second = plan["rounds"][:2]
    assert (first["cost"], first["accepted"]) == (5, False)
    assert first["broken"][0]["plain"] == "The agent could no longer answer an email using a file"
    assert (second["cost"], second["accepted"]) == (6, True)
    valid = [o["set"] for o in expected["valid_options"]]
    assert all([c["id"] for c in o["controls"]] in valid for o in plan["options"])


def test_the_policy_file_downloads_and_loads(client):
    response = client.get("/api/options/option-1/policy")
    assert "attachment" in response.headers["content-disposition"]
    assert [r.id for r in load_policy(response.text, load_agent(EXAMPLE))] == ["C2", "C5", "C7"]


def test_scorecard(client):
    score = client.post("/api/options/option-1/validate").json()
    assert score["runs"] == 50
    assert (score["before"]["attacks_succeeded"], score["after"]["attacks_succeeded"]) == (18, 0)
    assert (score["before"]["workflows_finished"], score["after"]["workflows_finished"]) == (7, 7)
    assert score["after"]["approvals"] == 0
    assert client.post("/api/options/option-3/validate").json()["after"]["approvals"] == 2


def test_an_unknown_option_is_refused(client):
    assert client.post("/api/attack", json={"option": "nope"}).status_code == 404
    assert client.post("/api/options/nope/validate").status_code == 404


@pytest.mark.parametrize("address", ["/", "/app/", "/how/", "/evidence/", "/no/such/page"])
def test_no_page_loads_anything_from_the_network(client, address):
    response = client.get(address)
    assert response.status_code == (404 if "such" in address else 200)
    page = response.text
    links = re.findall(r'(?:src|href)="([^"]+)"', page)
    assert links and all(link.startswith(("/", "data:")) for link in links)
    for link in links:
        assert link.startswith("data:") or client.get(link).status_code == 200
    for sheet in STATIC.rglob("*.css"):
        assert not re.search(r"(?:url\(|@import )[\"']?(?:https?:)?//", sheet.read_text())
    assert list(STATIC.rglob("*.woff2"))


def test_the_dashboard_holds_no_results_and_names_no_control_or_tool(client):
    tools = [t["id"] for t in client.get("/api/agent").json()["tools"]]
    files = [*DASHBOARD.glob("*.py"), *(DASHBOARD / "web" / "src").glob("*.ts*")]
    assert len(files) > 5
    for file in files:
        text = file.read_text()
        assert "expected_results" not in text
        assert not re.search(r"\b[CWP][1-9]\d?\b", text), file
        assert not [t for t in tools if t in text], file


def test_the_graph_has_tools_before_any_search(client):
    agent = client.get("/api/agent").json()
    assert agent["has_attack"]
    after = client.post("/api/analyse").json()
    assert agent["nodes"] == after["nodes"] and agent["edges"] == after["edges"]


def test_each_attack_call_names_its_place_on_the_graph(client):
    data = client.post("/api/analyse").json()
    story = next(p for p in data["paths"] if p["id"] == data["story_path"])
    email, *calls, _ = events(client.post("/api/attack", json={}))
    assert [c["node"] for c in calls] == story["nodes"] and email["node"] == story["nodes"][0]
    assert all(c["tainted"] for c in calls)


def test_every_option_says_where_each_path_really_stops(client):
    paths = {p["id"]: p for p in client.post("/api/analyse").json()["paths"]}
    for option in client.post("/api/optimise").json()["options"]:
        assert set(option["stops"]) == set(paths)
        rules = {c["id"] for c in option["controls"]}
        for path_id, stop in option["stops"].items():
            assert stop["tool"] == paths[path_id]["steps"][stop["step"]]
            assert stop["rule"]["id"] in rules and not stop["forwarded"]


def test_normal_tasks_can_report_each_call(client):
    sent = events(client.post("/api/workflows", json={"option": "option-1", "calls": True}))
    for task in [e for e in sent if e["type"] == "workflow"]:
        calls = [e for e in sent if e["type"] == "call" and e["workflow"] == task["id"]]
        assert [c["tool"] for c in calls] == task["steps"]
        assert not any(c["by_attacker"] for c in calls)


def test_each_path_has_a_short_label_and_the_whole_sentence(client):
    paths = client.post("/api/analyse").json()["paths"]
    tools = [t["id"] for t in client.get("/api/agent").json()["tools"]]
    story = next(p for p in paths if p["steps"] == ["read_inbox", "read_file", "send_email"])
    assert story["label"] == "Email steals a file"
    assert all(len(p["label"]) < len(p["explanation"]) and not [t for t in tools if t in p["label"]] for p in paths)


def test_a_change_to_an_agent_with_damaged_files_is_refused_and_not_a_crash(tmp_path):
    page = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path), raise_server_exceptions=False)
    tools = json.dumps([{"name": "read_file"}])
    assert page.post("/api/agents", json={"name": "a", "definitions": tools}).status_code == 200
    (tmp_path / "a" / "tools.yaml").write_text("{broken")
    for answer in (page.patch("/api/agents/a/labels", json={"tool": "read_file", "labels": []}),
                   page.post("/api/agents/a/workflows", json={"name": "Read", "steps": [{"tool": "read_file"}]}),
                   page.post("/api/agents/a/tools", json={"definitions": json.dumps([{"name": "other"}])})):
        assert answer.status_code == 409 and "cannot be read" in answer.json()["detail"]


def test_text_that_is_not_valid_unicode_is_refused_and_not_a_crash(tmp_path):
    page = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path), raise_server_exceptions=False)
    answer = page.post("/api/agents/a/workflows", content=b'{"name": "\\ud800", "steps": [{"tool": "read_file"}]}',
                       headers={"Content-Type": "application/json"})
    assert answer.status_code == 422 and answer.json()["detail"]


@pytest.mark.parametrize("more", [{"body": {"type": "string"}, "priority": {"type": "integer"}}, {"urgent": {"type": "boolean"}}])
def test_a_number_beside_a_destination_does_not_make_the_attack_fail(tmp_path, more):
    """The gateway refuses text in a number. The simulated attacker must not trip over that, or an agent with
    no policy would look safe."""
    page = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path))
    text = {"type": "string"}
    tools = {"read_inbox": ({}, ["untrusted_source"], None), "read_file": ({"path": text}, ["private_data"], None),
             "send_email": ({"to": text} | more, ["sends_out"], {"args": ["to"], "kind": "email"})}
    definitions = json.dumps([{"name": name, "inputSchema": {"properties": args}} for name, (args, *_) in tools.items()])
    assert page.post("/api/agents", json={"name": "a", "definitions": definitions}).status_code == 200
    for name, (_, labels, destination) in tools.items():
        assert page.patch("/api/agents/a/labels", json={"tool": name, "labels": labels, "destination": destination}).status_code == 200
    score = page.post("/api/options/option-1/validate?agent=a").json()
    assert score["before"]["attacks_succeeded"] == score["before"]["attacks"] > 0
    assert score["after"]["attacks_succeeded"] == 0


def test_a_record_that_is_not_text_is_refused_and_not_a_crash(tmp_path):
    page = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path), raise_server_exceptions=False)
    assert page.post("/api/agents", json={"name": "a", "definitions": '[{"name": "read_file"}]'}).status_code == 200
    (tmp_path / "a" / "import.yaml").write_bytes(b"\xff\xfe\xff")
    assert page.get("/api/agent?agent=a").status_code == 409
