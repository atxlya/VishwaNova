"""Propose and check: an exact weighted hitting set proposes, Z3 accepts or rejects."""
import heapq
import re

from .models import (Action, Agent, AttackPath, Conflict, CostlyFix, FixOption, OptimiserResult, Round,
                     Scorecard, Workflow)
from .paths import open_paths
from .policy import rules_for
from .workflows import check_workflow


MAX_SEARCH = 20_000  # sets to look at before settling for a low cost instead of the lowest


class SearchTooLarge(Exception):
    pass


def _id_order(control_id: str) -> tuple:
    """Order ids the way people do: C2 before C10."""
    return tuple((0, int(p), "") if p.isdecimal() else (1, 0, p)
                 for p in re.split(r"(\d+)", control_id) if p)


def cheapest_hitting_set(covers: list[set[str]], costs: dict[str, int],
                         ruled_out: list[set[str]]) -> list[str] | None:
    """The cheapest set with a control from every cover that contains no ruled-out set.

    Best-first search. Sets leave the queue by cost, then size, then id order, and each is
    extended only with controls that hit its first unhit path. Every minimal hitting set
    can be built that way, so the first complete set out is exactly the cheapest.
    """
    def entry(chosen: frozenset[str]):
        ids = sorted(chosen, key=_id_order)
        return sum(costs[c] for c in ids), len(ids), [_id_order(c) for c in ids], ids

    queue, seen, looked_at = [entry(frozenset())], {frozenset()}, 0
    while queue:
        looked_at += 1
        if looked_at > MAX_SEARCH:
            raise SearchTooLarge
        ids = heapq.heappop(queue)[-1]
        chosen = frozenset(ids)
        if any(bad <= chosen for bad in ruled_out):
            continue
        unhit = next((cover for cover in covers if not cover & chosen), None)
        if unhit is None:
            return ids
        for control in unhit:
            bigger = chosen | {control}
            if bigger not in seen:
                seen.add(bigger)
                heapq.heappush(queue, entry(bigger))
    return None


def optimise(agent: Agent, paths: list[AttackPath], max_options: int = 3) -> OptimiserResult:
    broken_by = {c.id: {p.id for p in paths} - {p.id for p in open_paths(agent, paths, rules_for(agent, [c.id]))}
                 for c in agent.controls}
    covers = [{c for c, broken in broken_by.items() if p.id in broken} for p in paths]
    costs = {c.id: c.cost for c in agent.controls}
    result = OptimiserResult(rounds=[], options=[], scorecards=[],
                             unbreakable=[p.id for p, cover in zip(paths, covers) if not cover])
    required = [w for w in agent.workflows if w.required]
    runnable_before = sum(check_workflow(agent, w, []) is None for w in agent.workflows)

    breaks = _broken_alone(agent, covers, required)
    result.conflicts = _conflicts(paths, covers, breaks)

    ruled_out: list[set[str]] = []
    while len(result.options) < max_options:
        try:
            chosen = cheapest_hitting_set(covers, costs, ruled_out)
        except SearchTooLarge:
            result.exact = False
            if result.options or result.conflicts:
                break
            chosen = _low_cost_set(covers, costs, {c for c, broken in breaks.items() if not broken})
            max_options = 1
        if chosen is None:
            break
        rules = rules_for(agent, chosen)
        broken = [b for w in required if (b := check_workflow(agent, w, rules))]
        cost = sum(costs[c] for c in chosen)
        result.rounds.append(Round(number=len(result.rounds) + 1, controls=chosen, cost=cost,
                                   accepted=not broken, broken=broken))
        # Controls only restrict, so anything that contains the controls Z3 blames for a broken
        # workflow breaks it too. Ruling out just those, and not the whole set, is what keeps
        # the search short when no fix exists.
        if broken:
            ruled_out += [set(b.blocked_by) for b in broken]
            continue
        # A superset of an accepted set works, but only adds controls it does not need.
        ruled_out.append(set(chosen))
        still_open = {p.id for p in open_paths(agent, paths, rules)}
        kept = [w.id for w in agent.workflows if check_workflow(agent, w, rules) is None]
        first = result.options[0].controls if result.options else chosen
        option = FixOption(id=f"option-{len(result.options) + 1}", controls=chosen, total_cost=cost,
                           paths_broken=[p.id for p in paths if p.id not in still_open],
                           workflows_kept=kept, notes=_notes(agent, chosen, first, result.exact))
        result.options.append(option)
        result.scorecards.append(Scorecard(option_id=option.id, attacks_before=len(paths),
                                           attacks_after=len(still_open), tasks_before=runnable_before,
                                           tasks_after=len(kept)))
    return result


def _broken_alone(agent: Agent, covers: list[set[str]], required: list[Workflow]) -> dict[str, list[str]]:
    """The required workflows that each useful control breaks, whatever else is on.

    Rules never depend on each other: each one stops a workflow step, or does not. So a set
    of controls breaks exactly the workflows that its members break alone.
    """
    return {c.id: [w.id for w in required if check_workflow(agent, w, rules_for(agent, [c.id]))]
            for c in agent.controls if any(c.id in cover for cover in covers)}


def _conflicts(paths: list[AttackPath], covers: list[set[str]], breaks: dict[str, list[str]]) -> list[Conflict]:
    """The paths where every control that would close the path breaks a required workflow.
    A fix exists exactly when there are none."""
    return [Conflict(path=p.id, fixes=[CostlyFix(control=c, breaks=breaks[c])
                                       for c in sorted(cover, key=_id_order)])
            for p, cover in zip(paths, covers) if all(breaks[c] for c in cover)]


def _low_cost_set(covers: list[set[str]], costs: dict[str, int], harmless: set[str]) -> list[str]:
    """The greedy fallback: most paths closed per unit of cost, then drop what is not needed.
    Needs a harmless control in every cover, which is the case when there are no conflicts."""
    chosen: set[str] = set()
    while unhit := [cover & harmless for cover in covers if not cover & chosen]:
        chosen.add(min(sorted({c for cover in unhit for c in cover}, key=_id_order),
                       key=lambda c: costs[c] / sum(c in cover for cover in unhit)))
    for control in sorted(chosen, key=lambda c: (-costs[c], _id_order(c))):
        if all(cover & (chosen - {control}) for cover in covers):
            chosen.discard(control)
    return sorted(chosen, key=_id_order)


def _notes(agent: Agent, chosen: list[str], first: list[str], exact: bool) -> str:
    controls = {c.id: c for c in agent.controls}
    asks = [c for c in chosen if controls[c].action == Action.ASK]
    prompts = f"Asks a person: {', '.join(asks) or 'never'}."
    if chosen == first:
        return f"{'Lowest cost' if exact else 'Low cost, not proven lowest'}. {prompts}"
    added = "; ".join(f"{c} ({controls[c].description})" for c in chosen if c not in first)
    dropped = ", ".join(c for c in first if c not in chosen)
    return f"Uses {added} instead of {dropped}. {prompts}"
