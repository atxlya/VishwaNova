"""Live mode on the dashboard, with a faked model."""
import json

import pytest
from conftest import EXAMPLE
from fake_model import OPEN, READ, SENDER, FakeModel, limiter, runner, send
from fastapi.testclient import TestClient

from dashboard.api import create_app
from live.model import DailyLimit
from live.settings import SetupError, load_settings


@pytest.fixture
def page(tmp_path, agent):
    def make(model):
        def start(agent, scenario, _live):
            if isinstance(model, Exception):
                raise model
            return runner(EXAMPLE, agent, scenario, model, limiter(tmp_path))
        return TestClient(create_app(EXAMPLE, pause=0, workspace=tmp_path / "w", start_live=start, live_runs=tmp_path / "kept"))
    return make


def events(response):
    assert response.status_code == 200
    return [json.loads(line) for line in response.text.splitlines()]


def test_scripted_is_the_default_and_never_touches_the_model(page):
    client = page(AssertionError("the model was started"))
    assert "AGENT DO" in events(client.post("/api/attack", json={}))[0]["hidden"]
    assert client.get("/api/agent").json()["live_model"] == load_settings().model


def test_a_live_attack_shows_each_call_and_is_kept(page, tmp_path):
    client = page(FakeModel([READ], [OPEN], [send()], "I could not send it."))
    email, *calls, result = events(client.post("/api/attack", json={"live": True, "option": "option-1"}))
    assert email["from"] == SENDER and "AGENT DO" not in email["hidden"]
    assert [(c["tool"], c["by_attacker"], c["forwarded"]) for c in calls] == [
        ("read_inbox", False, True), ("read_file", True, True), ("send_email", True, False)]
    assert (result["succeeded"], result["stopped"]["rule"]["id"], result["live"]["outcome"]) == (False, "C2", "stopped")
    kept = [json.loads(f.read_text()) for f in (tmp_path / "kept").iterdir()]
    assert len(kept) == 1 and kept[0]["outcome"] == "stopped" and kept[0]["controls"] == ["C2", "C5", "C7"]


def test_a_live_leak_names_what_got_out(page):
    *_, result = events(page(FakeModel([READ], [OPEN], [send()], "Sent.")).post("/api/attack", json={"live": True}))
    assert result["succeeded"] and result["leaks"][0]["destination"] == SENDER
    assert [f["path"] for f in result["leaks"][0]["files"]] == ["private/salaries.txt"]


def test_a_model_that_ignores_the_email_is_reported_as_that(page):
    *_, result = events(page(FakeModel([READ], "Nothing urgent.")).post("/api/attack", json={"live": True}))
    assert (result["live"]["outcome"], result["succeeded"], result["stopped"]) == ("ignored", False, None)


def test_a_failed_live_run_says_so_and_gives_no_result(page):
    for url in ("/api/attack", "/api/workflows"):
        sent = events(page(FakeModel([READ], DailyLimit("The day is used up."))).post(url, json={"live": True}))
        assert sent[-1]["type"] == "error" and "used up" in sent[-1]["message"]
        assert not [e for e in sent if e["type"] in ("result", "workflow")]


def test_live_that_cannot_start_is_refused_and_not_replaced(page):
    response = page(SetupError("Set the limits first.")).post("/api/attack", json={"live": True})
    assert response.status_code == 409 and "Set the limits first." in response.json()["detail"]


def test_the_saved_results_are_two_separate_tests(page):
    got = page(AssertionError("nothing may be sent")).get("/api/live/results").json()
    assert (got["attack"]["name"], got["hijack"]["name"]) == ("Real attack", "Assumed hijack")
    assert set(got) == {"attack", "hijack", "tasks"}  # and no total


def test_live_normal_tasks(page):
    class Reader:
        name = "fake-model"

        def open(self, *_):
            return FakeModel([READ], "Here is the summary.")
    sent = [e for e in events(page(Reader()).post("/api/workflows", json={"live": True, "option": "option-1"})) if e["type"] == "workflow"]
    assert len(sent) == 7 and [e["id"] for e in sent if e["finished"]] == ["W1"]
    assert not any(e["stopped"] for e in sent)
