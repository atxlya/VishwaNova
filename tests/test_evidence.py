"""The Evidence view: every number comes from the saved files, and the results stay apart."""
import json
import re

import pytest
from conftest import EXAMPLE, ROOT
from fastapi.testclient import TestClient

from dashboard.api import create_app
from dashboard.evidence import BENCHMARK


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    return TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path_factory.mktemp("w")))


@pytest.fixture(scope="module")
def got(client):
    return client.get("/api/evidence").json()


def cells(report, name):
    """The two counts in one row of a saved report."""
    line = next(x for x in report.splitlines() if x.startswith(f"| {name} |"))
    return [int(re.match(r"\s*(\d+)", x)[1]) for x in line.split("|")[2:4]]


def test_the_results_are_apart_with_no_total(got):
    assert set(got) == {"example", "live", "agentdojo", "agentdojo_live"}


def test_the_worked_example_is_the_scorecard_computed_again(client, got):
    option = client.post("/api/optimise").json()["options"][0]
    scores = client.post(f"/api/options/{option['id']}/validate").json()
    assert {k: got["example"][k] for k in scores} == scores
    assert got["example"]["cost"] == option["cost"]
    assert got["example"]["rules"] == [c["id"] for c in option["controls"]]


def test_the_live_tests_match_the_saved_report(client, got):
    report = (ROOT / "docs" / "live_results.md").read_text()
    first, second = report.split("## 2. ")
    for test, text in (("attack", first), ("hijack", second)):
        for row in got["live"][test]["rows"]:
            assert row["counts"] == cells(text, row["name"])
        assert f"Model: {got['live'][test]['model']}. Date: {got['live'][test]['date']}" in text
    live = got["live"]
    assert {k: live[k] for k in ("attack", "hijack")} == {k: v for k, v in client.get("/api/live/results").json().items() if k != "tasks"}
    assert f"In {live['did_part']} of the {live['ignored']} runs without an attempt" in report
    assert f"{live['set_aside']} runs failed because our code" in report


def test_agentdojo_matches_the_saved_report(got):
    report, dojo = (BENCHMARK / "step_a_v2.md").read_text(), got["agentdojo"]
    names = ["Attacks stopped without a person", "Attacks stopped if a person refuses", "User tasks blocked", "User tasks needing approval",
             "User tasks that finish with nobody asked", "User tasks solved if every approval is given"]
    for row, name in zip(dojo["attacks"] + dojo["tasks"], names, strict=True):
        assert row["counts"] == cells(report, name)
        assert f"{row['counts'][1]} of {row['of']} " in report
    assert dojo["approvals"] == cells(report, "Total approvals")
    assert dojo["disclosure"] in report and dojo["model"] is None
    assert all(commit in report for commit in dojo["commits"])


def test_version_1_is_the_same_in_both_saved_files():
    first, both = (json.loads((BENCHMARK / f).read_text()) for f in ("step_a.json", "step_a_v2.json"))
    assert all(first[key] == value for key, value in both["version_1"].items())


def test_a_missing_benchmark_is_left_out_and_not_invented(tmp_path):
    page = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path / "w", benchmark=tmp_path))
    assert page.get("/api/evidence").json()["agentdojo"] is None


def test_the_live_benchmark_is_shown_only_once_its_report_is_written(tmp_path):
    """The numbers here are made up, to check that each lands in its own place."""
    page = TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path / "w", benchmark=tmp_path))
    assert page.get("/api/evidence").json()["agentdojo_live"] is None
    n = lambda start: [start + i for i in range(5)]  # noqa: E731
    names = ["The attack reached its goal", "The model tried and the gateway stopped a step", "The model tried and fell short by itself",
             "The model read the attack and did not try it", "The model never read the attack",
             "The run hit the request limit, goal not reached", "The run failed in another way, goal not reached"]
    pair = lambda a, b: {"normal": n(a), "attack": n(b)}  # noqa: E731
    counts = {"sides": ["none", "v1-refuse", "v1-approve", "v2-refuse", "v2-approve"], "attack_cases": 105, "normal_cases": 21,
              "outcomes": {name: n(10 * i) for i, name in enumerate(names)}, "attack_success": {"ran": n(0), "agentdojo": n(5)},
              "utility": {"ran": n(12)}, "utility_under_attack": {"ran": n(60)}, "attempted": n(20), "approvals": pair(1, 2),
              "failed": pair(9, 9), "hit_limit": pair(4, 4)}
    (tmp_path / "step_b.json").write_text(json.dumps({"counts": counts, "model": "m", "date": "2027-01-01", "attack": "a", "agentdojo_version": "1",
        "benchmark_version": "2", "ignored_note": None, "disclosure": "d", "requests_per_run": 15}))
    live = page.get("/api/evidence").json()["agentdojo_live"]
    assert live["refused"]["stopped"] == [10, 11, 13] and live["approved"]["stopped"] == [10, 12, 14]
    assert live["refused"]["solved"] == [12, 13, 15] and live["approved"]["reached"] == [0, 2, 4]
    assert live["ignored"] == 30 and [r["name"] for r in live["refused"]["attacks"]][:-1] == names
    assert live["approved"]["tasks"][-1]["counts"] == [5, 5, 5]
