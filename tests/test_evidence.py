"""The Evidence view: every number comes from the saved files, and the three results stay apart."""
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


def test_there_are_three_results_and_no_total(got):
    assert set(got) == {"example", "live", "agentdojo"}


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
