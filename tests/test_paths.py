from collections import Counter
from pathlib import Path

import chainsentry
from chainsentry.models import Harm
from chainsentry.paths import open_paths, reachable_harms
from chainsentry.policy import rules_for


def test_paths_match_the_answer_key(paths, expected):
    found = [tuple(p.steps) for p in paths]
    assert Counter(found) == Counter(tuple(p) for p in expected["attack_paths"])


def test_sixteen_leaks_and_two_deletions(paths):
    assert Counter(p.harm for p in paths) == {Harm.LEAK: 16, Harm.UNWANTED_ACTION: 2}


def test_risk_is_likelihood_times_damage_and_orders_the_list(paths):
    assert all(p.risk == p.likelihood * p.damage for p in paths)
    assert [p.risk for p in paths] == sorted((p.risk for p in paths), reverse=True)
    assert {p.score_basis for p in paths} == {"hand-set"}


def test_each_path_has_one_plain_sentence(agent, paths):
    for p in paths:
        assert p.explanation.count(".") == 1 and p.explanation.endswith(".")
        assert not any(t.id in p.explanation for t in agent.tools)
    assert len({p.explanation for p in paths}) == len(paths)


def test_what_each_control_breaks_alone(agent, paths, expected):
    for control in agent.controls:
        still_open = open_paths(agent, paths, rules_for(agent, [control.id]))
        assert len(paths) - len(still_open) == expected["controls"][control.id]["paths_broken"]
        assert control.cost == expected["controls"][control.id]["cost"]


def test_every_harm_is_reachable_without_controls(agent):
    harms = reachable_harms(agent, [])
    assert {(h.harm, h.tool) for h in harms} == {
        (Harm.LEAK, "send_email"), (Harm.LEAK, "fetch_url"), (Harm.UNWANTED_ACTION, "delete_file")}


def test_engine_source_has_no_tool_names_or_answer_key(agent):
    for file in Path(chainsentry.__file__).parent.rglob("*.py"):
        text = file.read_text()
        assert "expected_results" not in text
        assert not [t.id for t in agent.tools if t.id in text], file


def test_a_step_that_makes_another_redundant_is_not_minimal(edited):
    from chainsentry.paths import find_paths

    def add(data):
        data["tools"].append({"id": "shared_doc", "server": "x", "description": "Shared doc",
                              "labels": ["untrusted_source", "private_data"], "label_status": "confirmed"})

    found = {tuple(p.steps) for p in find_paths(edited(tools=add))}
    assert ("shared_doc", "send_email") in found
    assert not any("shared_doc" in p and len(p) > 2 for p in found)


def test_leak_and_deletion_by_the_same_steps_are_both_kept(edited):
    from chainsentry.paths import find_paths

    def add(data):
        data["tools"] += [
            {"id": "shared_doc", "server": "x", "description": "d",
             "labels": ["untrusted_source", "private_data"], "label_status": "confirmed"},
            {"id": "run_job", "server": "x", "description": "d",
             "labels": ["sends_out", "destructive"], "label_status": "confirmed"}]

    harms = {p.harm for p in find_paths(edited(tools=add)) if p.steps == ["shared_doc", "run_job"]}
    assert harms == {Harm.LEAK, Harm.UNWANTED_ACTION}
