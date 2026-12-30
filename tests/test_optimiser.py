import random
from itertools import combinations

import pytest

from chainsentry.conditions import parse_condition
from chainsentry.models import Scorecard
from chainsentry.optimiser import cheapest_hitting_set, optimise
from chainsentry.paths import find_paths, open_paths, reachable_harms
from chainsentry.policy import rules_for
from chainsentry.workflows import check_workflow

WINNER = ["C2", "C5", "C7"]


def test_first_two_rounds_match_the_answer_key(result, expected):
    got = [{"set": r.controls, "cost": r.cost, "accepted": r.accepted,
            "workflows_broken": [b.workflow for b in r.broken]} for r in result.rounds[:2]]
    assert got == expected["rounds"]


def test_rejection_says_which_control_stops_which_step(result):
    broken = result.rounds[0].broken[0]
    assert broken.workflow == "W6"
    assert broken.blocked_by == ["C4"]
    assert "read_file" in broken.reason and "C4" in broken.reason


def test_three_options(result, expected):
    got = [{"set": o.controls, "cost": o.total_cost} for o in result.options]
    assert got == expected["valid_options"][:3]
    assert [o["cost"] for o in got] == [6, 6, 7]


def test_all_valid_options_in_order(agent, paths, expected):
    options = optimise(agent, paths, max_options=99).options
    assert [{"set": o.controls, "cost": o.total_cost} for o in options] == expected["valid_options"]


def test_no_rejected_set_or_superset_comes_back(result):
    rejected = []
    for r in result.rounds:
        assert not any(old <= set(r.controls) for old in rejected)
        if not r.accepted:
            assert r.broken
            rejected.append(set(r.controls))


def test_workflows_each_control_breaks_alone(agent, expected):
    for control in agent.controls:
        rules = rules_for(agent, [control.id])
        broken = [w.id for w in agent.workflows if check_workflow(agent, w, rules)]
        assert broken == expected["controls"][control.id]["workflows_broken_alone"], control.id


def test_winner_closes_paths_keeps_workflows_and_leaves_no_harm(agent, paths, result):
    rules = rules_for(agent, WINNER)
    assert open_paths(agent, paths, rules) == []
    assert reachable_harms(agent, rules) == []
    assert result.scorecards[0] == Scorecard(
        option_id=result.options[0].id, attacks_before=18, attacks_after=0, tasks_before=7, tasks_after=7)
    assert len(result.options[0].paths_broken) == 18
    assert len(result.options[0].workflows_kept) == 7


def test_locking_everything_matches_the_pdf_comparison(agent, paths):
    rules = rules_for(agent, ["C1", "C6", "C8"])
    assert open_paths(agent, paths, rules) == []
    assert [w.id for w in agent.workflows if not check_workflow(agent, w, rules)] == ["W1"]


def test_ties_go_to_fewest_controls_then_id_order():
    costs = {"C1": 2, "C2": 1, "C3": 1, "C10": 2}
    covers = [{"C10", "C1", "C2"}, {"C10", "C1", "C3"}]
    assert cheapest_hitting_set(covers, costs, []) == ["C1"]
    assert cheapest_hitting_set(covers, costs, [{"C1"}]) == ["C10"]
    assert cheapest_hitting_set(covers, costs, [{"C1"}, {"C10"}]) == ["C2", "C3"]
    assert cheapest_hitting_set(covers, costs, [{"C1"}, {"C10"}, {"C2"}]) is None
    assert cheapest_hitting_set([{"C10"}, {"C2"}], costs, []) == ["C2", "C10"]


def test_hitting_set_agrees_with_brute_force():
    rng = random.Random(7)
    for _ in range(200):
        ids = [f"C{i}" for i in range(1, 8)]
        costs = {c: rng.randint(1, 4) for c in ids}
        covers = [set(rng.sample(ids, rng.randint(1, 4))) for _ in range(rng.randint(1, 6))]
        ruled_out = [set(rng.sample(ids, rng.randint(1, 3))) for _ in range(rng.randint(0, 3))]
        valid = [c for r in range(1, 8) for c in combinations(ids, r)
                 if all(set(c) & p for p in covers) and not any(x <= set(c) for x in ruled_out)]
        best = min(valid, key=lambda c: (sum(costs[i] for i in c), len(c), c), default=None)
        assert cheapest_hitting_set(covers, costs, ruled_out) == (list(best) if best else None)


def test_a_path_no_control_can_break_gives_no_options(edited):
    def drop(data):
        data["controls"] = [c for c in data["controls"] if c["id"] not in ("C5", "C8")]

    agent = edited(controls=drop)
    result = optimise(agent, find_paths(agent))
    assert result.options == [] and len(result.unbreakable) == 2


def test_z3_and_plain_evaluation_agree():
    import z3
    for text in ["always", "session.tainted", "session.private_loaded and x not in xs"]:
        c = parse_condition(text)
        for t in (True, False):
            for p in (True, False):
                for x in (True, False):
                    formula = c.to_z3(z3.BoolVal(t), z3.BoolVal(p), {"x": z3.BoolVal(x)})
                    assert z3.is_true(z3.simplify(formula)) == c.holds(t, p, {"x": x})
