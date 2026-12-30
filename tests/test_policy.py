import pytest
import yaml
from conftest import ROOT
from pydantic import ValidationError

from chainsentry.conditions import ConditionError
from chainsentry.gateway import Gateway
from chainsentry.loader import load_agent
from chainsentry.models import Action
from chainsentry.paths import open_paths, reachable_harms
from chainsentry.policy import PolicyError, decide, load_policy, policy_yaml, read_policy, rules_for

PDF_POLICY = """
version: 1
agent: office-assistant
default: allow              # tools with confirmed labels only
unlabelled_tools: block
rules:
  - id: C2
    tool: send_email
    when: "recipient not in known_contacts"
    action: block
    reason: "Stops private data going to strangers"
  - id: C5
    tool: delete_file
    when: "session.tainted"
    action: ask
  - id: C7
    tool: fetch_url
    when: "session.private_loaded and domain not in approved_domains"
    action: block
"""


def strip_reasons(data):
    for rule in data["rules"]:
        rule.pop("reason", None)
    return data


def test_policy_matches_the_pdf_example_apart_from_reasons_and_lists(agent):
    got = yaml.safe_load(policy_yaml(agent, ["C2", "C5", "C7"]))
    assert set(got.pop("trusted_lists")) == {"known_contacts", "approved_domains"}
    assert got["rules"][0]["reason"] == "Stops private data going to strangers"
    assert strip_reasons(got) == strip_reasons(yaml.safe_load(PDF_POLICY))


def test_every_option_policy_reads_back_and_still_closes_everything(agent, paths, result):
    for option in result.options:
        rules = load_policy(policy_yaml(agent, option.controls), agent)
        assert rules == rules_for(agent, option.controls)
        assert open_paths(agent, paths, rules) == []
        assert reachable_harms(agent, rules) == []


def test_a_label_control_becomes_one_rule_per_tool(agent):
    assert [(r.id, r.tool) for r in rules_for(agent, ["C9"])] == [("C9", "read_inbox"), ("C9", "fetch_url")]


@pytest.mark.parametrize("old,new,error", [
    ("session.tainted", "session.admin", ConditionError),
    ("recipient not in known_contacts", "body not in known_contacts", PolicyError),
    ("recipient not in known_contacts", "recipient not in approved_domains", PolicyError),
    ("tool: delete_file", "tool: no_such_tool", PolicyError),
    ("unlabelled_tools: block", "unlabelled_tools: allow", ValidationError),
    ("action: ask", "action: maybe", ValidationError),
    ("agent: office-assistant", "agent: someone-else", PolicyError),
    ("version: 1", "version: 1\nextra: 1", ValidationError),
])
def test_bad_policies_are_refused(agent, old, new, error):
    assert old in PDF_POLICY
    with pytest.raises(error):
        load_policy(PDF_POLICY.replace(old, new, 1), agent)


def test_strictest_action_wins(agent):
    rules = rules_for(agent, ["C2", "C3"])
    ask = decide(agent, rules, "send_email", True, False, {"recipient": True})
    block = decide(agent, rules, "send_email", True, False, {"recipient": False})
    allow = decide(agent, rules, "send_email", False, False, {"recipient": True})
    assert (ask, block, allow) == (Action.ASK, Action.BLOCK, Action.ALLOW)


def test_unknown_tools_are_blocked(agent):
    assert decide(agent, [], "never_heard_of_it", False, False, {}) == Action.BLOCK


def test_every_policy_carries_the_person_set_lists(agent):
    for controls in ([], ["C5"], ["C2", "C5", "C7"]):
        assert yaml.safe_load(policy_yaml(agent, controls))["trusted_lists"] == agent.trusted_lists


def test_lists_are_read_back_in_exact_form(agent):
    text = policy_yaml(agent, ["C2"]).replace("alice@company.com", "alice@COMPANY.com")
    assert "alice@company.com" in read_policy(text, agent).trusted_lists["known_contacts"]


@pytest.mark.parametrize("lists", [
    {},
    {"known_contacts": ["*@company.com"]},
    {"known_contacts": ["company.com"]},
    {"known_contacts": [], "no_such_list": []},
])
def test_missing_or_loose_lists_are_refused(agent, lists):
    data = yaml.safe_load(policy_yaml(agent, ["C2"]))
    data["trusted_lists"] = lists
    with pytest.raises(PolicyError):
        read_policy(yaml.safe_dump(data), agent)


def test_a_list_nobody_filled_in_trusts_nobody(edited):
    def rename(data):
        del data["trusted_lists"]["known_contacts"]

    def reach_anyone(data):  # a task that needs a known contact would need one to exist
        for step in (s for w in data["workflows"] for s in w["steps"] if s["tool"] == "send_email"):
            step["arg_constraints"] = {}

    text = policy_yaml(edited(trusted_lists=rename, workflows=reach_anyone), ["C2"])
    assert yaml.safe_load(text)["trusted_lists"]["known_contacts"] == []


@pytest.mark.parametrize("old, new, key", [
    ("rules:", "rules: []\nrules:", "rules"),
    ("version: 1", "version: 1\nversion: 1", "version"),
    ("  known_contacts:", "  known_contacts: []\n  known_contacts:", "known_contacts"),
    ("    action: block", "    action: block\n    action: allow", "action"),
    ("version: 1", 'version: 1\n"version": 1', "version"),
])
def test_a_repeated_key_is_refused_with_a_clear_reason(agent, old, new, key):
    """YAML would keep the last one, so a second "rules: []" would turn every rule off without a word."""
    text = policy_yaml(agent, ["C2", "C5", "C7"])
    assert old in text
    text = text.replace(old, new, 1)
    with pytest.raises(PolicyError, match=f"'{key}' is set twice.*line"):
        read_policy(text, agent)
    gateway = Gateway(agent, text, {"send_email": lambda **_: "Sent."}, lambda *_: True)
    assert gateway.call(gateway.open_session(), "send_email", {"to": ["x@evil.example"], "body": "b"}).decision == "block"
    assert "set twice" in gateway.policy_error


def test_a_yaml_merge_is_refused_because_it_could_hide_a_repeated_key(agent):
    text = policy_yaml(agent, ["C2"]) + "<<: {rules: []}\n"
    with pytest.raises(PolicyError, match="merge"):
        read_policy(text, agent)


def test_every_policy_file_we_keep_still_loads():
    bench = ROOT / "bench" / "agentdojo_slack"
    files = sorted(bench.glob("policy*.yaml"))
    assert len(files) == 2
    for file in files:
        assert read_policy(file.read_text(), load_agent(bench / "agent")).rules
