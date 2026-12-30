"""python -m chainsentry <agent folder>: paths, optimiser rounds, fix options and policies."""
import argparse
import sys

from .loader import AgentError, load_agent
from .models import HAND_SET
from .optimiser import optimise
from .paths import find_paths, open_paths, reachable_harms
from .policy import load_policy, policy_yaml


def heading(text: str) -> None:
    print(f"\n{text}\n{'-' * len(text)}")


def main() -> int:
    parser = argparse.ArgumentParser(prog="chainsentry", description=__doc__)
    parser.add_argument("agent", help="folder with tools, workflows, controls and risk YAML files")
    try:
        agent = load_agent(parser.parse_args().agent)
    except AgentError as error:
        print(error, file=sys.stderr)
        return 2

    print(f"ChainSentry: {agent.id} ({len(agent.tools)} tools, {len(agent.workflows)} workflows, "
          f"{len(agent.controls)} controls)")
    if blocked := [t.id for t in agent.tools if not t.confirmed]:
        print(f"Blocked until a person confirms their labels: {', '.join(blocked)}")
        print("Nothing is analysed until then, because a tool nobody has checked could look safe.")
        return 1

    paths = find_paths(agent)
    counts = ", ".join(f"{sum(p.harm == h for p in paths)} {h.replace('_', ' ')}"
                       for h in dict.fromkeys(p.harm for p in paths))
    heading(f"ATTACK PATHS: {len(paths)} minimal" + (f" ({counts})" if counts else ""))
    basis = ", or ".join(dict.fromkeys(p.score_basis for p in paths)) or HAND_SET
    print(f"Risk = likelihood x damage. Both are {basis}, not measured.\n")
    for p in paths:
        print(f"{p.id:>4}  risk {p.risk:>2} ({p.likelihood} x {p.damage})  {' -> '.join(p.steps)}")
        print(f"      {p.explanation}")

    result = optimise(agent, paths)
    heading("OPTIMISER ROUNDS")
    print(f"The hitting set proposes the cheapest set; Z3 checks the workflows. Costs are {HAND_SET}.\n")
    for r in result.rounds:
        verdict = "ACCEPTED: every required workflow can run" if r.accepted else "REJECTED"
        print(f"Round {r.number}: {' + '.join(r.controls) or 'no controls'}, cost {r.cost} -> {verdict}")
        for b in r.broken:
            print(f"         {b.workflow} ({b.name}) can no longer run: {b.reason}")

    heading(f"FIX OPTIONS: {len(result.options)}")
    if result.unbreakable:
        print(f"No available control breaks: {', '.join(result.unbreakable)}")
    if not result.options:
        print("No set of the available controls closes every path and keeps every required workflow.")
        for c in result.conflicts:
            ways = "; ".join(f"{f.control} breaks {', '.join(f.breaks)}" for f in c.fixes)
            print(f"  {c.path}: {ways or 'nothing available closes it'}")
        return 1
    policies = {}
    for option, card in zip(result.options, result.scorecards):
        # Check the policy file itself, as written, and not only the controls behind it.
        policies[option.id] = policy_yaml(agent, option.controls)
        rules = load_policy(policies[option.id], agent)
        if open_paths(agent, paths, rules) or (harms := reachable_harms(agent, rules)):
            print(f"{option.id}: the written policy still allows harm; not offered", file=sys.stderr)
            return 1
        print(f"{option.id}: {' + '.join(option.controls)}, cost {option.total_cost}")
        print(f"  {option.notes}")
        print(f"  Open attack paths: {card.attacks_before} before, {card.attacks_after} after. "
              f"Workflows that can run: {card.tasks_before} before, {card.tasks_after} after.")
        print(f"  Search of every reachable state: {len(harms)} harms. "
              "Blocks every attack path we modelled.")

    for option_id, text in policies.items():
        heading(f"POLICY for {option_id}")
        print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
