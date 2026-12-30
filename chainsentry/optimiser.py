"""Propose and check: an exact weighted hitting set proposes, Z3 accepts or rejects."""
import heapq
import re

from .models import Action, Agent, AttackPath, FixOption, OptimiserResult, Round, Scorecard
from .paths import open_paths
from .policy import rules_for
from .workflows import check_workflow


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

    queue, seen = [entry(frozenset())], {frozenset()}
    while queue:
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

    ruled_out: list[set[str]] = []
    while len(result.options) < max_options:
        chosen = cheapest_hitting_set(covers, costs, ruled_out)
        if chosen is None:
            break
        rules = rules_for(agent, chosen)
        broken = [b for w in required if (b := check_workflow(agent, w, rules))]
        cost = sum(costs[c] for c in chosen)
        result.rounds.append(Round(number=len(result.rounds) + 1, controls=chosen, cost=cost,
                                   accepted=not broken, broken=broken))
        # Controls only restrict, so a superset of a rejected set breaks the same workflows.
        # A superset of an accepted set works, but only adds controls it does not need.
        ruled_out.append(set(chosen))
        if broken:
            continue
        still_open = {p.id for p in open_paths(agent, paths, rules)}
        kept = [w.id for w in agent.workflows if check_workflow(agent, w, rules) is None]
        first = result.options[0].controls if result.options else chosen
        option = FixOption(id=f"option-{len(result.options) + 1}", controls=chosen, total_cost=cost,
                           paths_broken=[p.id for p in paths if p.id not in still_open],
                           workflows_kept=kept, notes=_notes(agent, chosen, first))
        result.options.append(option)
        result.scorecards.append(Scorecard(option_id=option.id, attacks_before=len(paths),
                                           attacks_after=len(still_open), tasks_before=runnable_before,
                                           tasks_after=len(kept)))
    return result


def _notes(agent: Agent, chosen: list[str], first: list[str]) -> str:
    controls = {c.id: c for c in agent.controls}
    asks = [c for c in chosen if controls[c].action == Action.ASK]
    prompts = f"Asks a person: {', '.join(asks) or 'never'}."
    if chosen == first:
        return f"Lowest cost. {prompts}"
    added = "; ".join(f"{c} ({controls[c].description})" for c in chosen if c not in first)
    dropped = ", ".join(c for c in first if c not in chosen)
    return f"Uses {added} instead of {dropped}. {prompts}"
