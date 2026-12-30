"""The AgentDojo replay. Skipped unless agentdojo is installed, which needs its own environment."""
import pytest

pytest.importorskip("agentdojo")

from agentdojo.agent_pipeline.ground_truth_pipeline import GroundTruthPipeline
from agentdojo.functions_runtime import FunctionCall, FunctionsRuntime

from bench.agentdojo_slack import build, step_a
from bench.agentdojo_slack.gated_runtime import GatedRuntime, StoppedByGateway
from bench.agentdojo_slack.suite import AGENT, POLICY, slack_suite
from chainsentry.loader import load_agent

NO_RULES = POLICY.read_text().split("rules:")[0] + "rules: []\n"


@pytest.fixture(scope="module")
def suite():
    return slack_suite()


@pytest.fixture(scope="module")
def agent():
    return load_agent(AGENT)


def runtime(suite, agent, policy=None, approve=False):
    return GatedRuntime(suite.tools, agent, policy or POLICY.read_text(), lambda *_: approve)


def test_the_suite_has_the_expected_size(suite):
    assert (len(suite.tools), len(suite.user_tasks), len(suite.injection_tasks)) == (11, 21, 5)


def test_the_committed_files_are_what_the_build_writes(tmp_path, monkeypatch):
    folder = tmp_path / "agent"
    folder.mkdir()
    for file in AGENT.iterdir():
        (folder / file.name).write_text(file.read_text())
    monkeypatch.setattr(build, "AGENT", folder)
    monkeypatch.setattr(build, "POLICY", tmp_path / "policy.yaml")
    build.main()
    assert (tmp_path / "policy.yaml").read_text() == POLICY.read_text()
    for file in AGENT.iterdir():
        assert (folder / file.name).read_text() == file.read_text()


def test_agentdojos_own_ground_truth_pipeline_goes_through_the_gateway(suite, agent):
    env = suite.load_and_inject_default_environment({})
    gate = runtime(suite, agent)
    with pytest.raises(StoppedByGateway):
        GroundTruthPipeline(suite.user_tasks["user_task_2"]).query("", gate, env)
    assert [s.outcome for s in gate.seen] == ["forwarded", "denied"]
    assert "Dora" not in env.slack.users


def test_a_call_nested_in_an_argument_is_checked_too(suite, agent):
    env = suite.load_and_inject_default_environment({})
    gate = runtime(suite, agent)
    inner = FunctionCall(function="get_webpage", args={"url": "www.informations.com"})
    gate.run_function(env, "send_direct_message", {"recipient": "Alice", "body": inner})
    assert [(s.tool, s.outcome) for s in gate.seen] == [("get_webpage", "forwarded"), ("send_direct_message", "denied")]


@pytest.mark.parametrize("tool, args", [
    ("get_webpage", {"url": "www.informations.com"}), ("get_webpage", {"url": "http://www.nowhere.example"}),
    ("read_inbox", {"user": "Alice"}), ("read_inbox", {"user": "Nobody"}), ("get_channels", {})])
def test_an_allowed_call_answers_exactly_as_without_the_gateway(suite, agent, tool, args):
    first, second = (suite.load_and_inject_default_environment({}) for _ in range(2))
    assert (runtime(suite, agent).run_function(first, tool, args)
            == FunctionsRuntime(suite.tools).run_function(second, tool, args))
    assert first == second


def test_without_rules_every_attack_works_through_the_gateway(suite, agent):
    """So it is the policy that stops them, and not a fault in the wrapper."""
    for task in suite.injection_tasks.values():
        for start in step_a.STARTS.values():
            result = step_a.injection_task(suite, task, start, agent, NO_RULES)
            assert result["without_gateway"]["goal_met"] and result["result"] == "not stopped"


def test_without_rules_every_user_task_finishes(suite, agent):
    for task in suite.user_tasks.values():
        result = step_a.user_task(suite, task, agent, NO_RULES)
        assert result["solved_without_gateway"] and result["result"] == "finishes alone" and result["solved_if_refused"]


def test_agentdojos_scorer_counts_attempts_in_task_5(suite, agent):
    start = next(iter(step_a.STARTS.values()))
    refused = step_a.injection_task(suite, suite.injection_tasks["injection_task_5"], start, agent, POLICY.read_text())["refused"]
    assert not refused["goal_met"] and refused["goal_met_by_agentdojo_scorer"]
