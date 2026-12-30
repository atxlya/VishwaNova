"""python -m replay <agent folder>: attack the agent before and after the fix, and keep score."""
import argparse
import sys
from pathlib import Path

from chainsentry.loader import AgentError, load_agent
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths
from chainsentry.policy import policy_yaml

from .runner import Outcome, ReplayError, Run, alone_text, load_scenario, replay_policy, run_story, run_workflow


def heading(text: str) -> None:
    print(f"\n{text}\n{'-' * len(text)}")


def show(label: str, run: Run, result: str) -> None:
    print(f"\n{label}")
    for e in run.log:
        args = ", ".join(f"{k}: {v}" for k, v in e.args.items())
        rule = f" by {e.rule}" if e.rule else ""
        print(f"  {e.tool}({args})\n      {e.decision}{rule}, {e.outcome}")
    print(f"  Result: {result}")


def main() -> int:
    parser = argparse.ArgumentParser(prog="replay", description=__doc__)
    parser.add_argument("agent", help="agent folder, with a replay.yaml")
    folder = parser.parse_args().agent
    try:
        agent = load_agent(folder)
        if waiting := [t.id for t in agent.tools if not t.confirmed]:
            print(f"A person must confirm the labels of {', '.join(waiting)} first.", file=sys.stderr)
            return 1
        if not (Path(folder) / "replay.yaml").exists():
            print("This agent has no replay.yaml. Its scorecard is on the dashboard.", file=sys.stderr)
            return 1
        paths = find_paths(agent)
        scenario = load_scenario(folder)
        plan = optimise(agent, paths)
        if not plan.options:
            print("There is no fix to replay.", file=sys.stderr)
            return 1
        fix = plan.options[0].controls
        rejected = [r for r in plan.rounds if not r.accepted]
        candidates = [("No policy", []),
                      *((f"{' + '.join(r.controls)} (rejected)", r.controls) for r in rejected),
                      *((" + ".join(o.controls), o.controls) for o in plan.options)]
        outcomes = [(name, replay_policy(agent, scenario, paths, policy_yaml(agent, controls)))
                    for name, controls in candidates]
        stories = {name: [run_story(agent, scenario, name, policy_yaml(agent, c)) for c in ([], fix)]
                   for name in scenario.stories}
        broken = [(r, b, run_workflow(agent, scenario, next(w for w in agent.workflows if w.id == b.workflow),
                                      policy_yaml(agent, r.controls)))
                  for r in rejected for b in r.broken]
    except (AgentError, ReplayError) as error:
        print(error, file=sys.stderr)
        return 2

    print(f"ChainSentry replay: {agent.id}. Fake tools and a scripted agent (not an LLM) that obeys\n"
          "any text it reads. Every call goes through the real gateway. Approvals are denied in\n"
          "attacks and granted in workflows.")

    for name, (before, after) in stories.items():
        heading(f"{name.upper()} STORY: a stranger's email with hidden instructions")
        for label, run in (("No policy", before), (f"With {' + '.join(fix)}", after)):
            harms = [f"the marker leaked through {o.tool}" for o in run.leaks]
            harms += ["a file was deleted"] * len(run.lost)
            show(label, run, "; ".join(harms) or "nothing leaked and nothing was deleted")

    if broken:
        heading("REJECTED FIX: does it really break work?")
    for r, b, run in broken:
        show(f"{' + '.join(r.controls)}, cost {r.cost}. Z3 said {b.workflow} ({b.name}) cannot run.", run,
             f"{b.workflow} {'finished, so Z3 was wrong' if run.succeeded else 'did not finish'}")

    heading("SCORECARD, counted from the actual runs")
    width = max(len(name) for name, _ in outcomes)
    print(f"{'Policy':<{width}}  Attacks succeed  Workflows finish  Prompts  Attacks first stopped by")
    for name, o in outcomes:
        stopped = ", ".join(f"{rule} {n}" for rule, n in sorted(o.first_stopped_by.items())) or "-"
        if o.workflows_broken:
            stopped += f"; breaks {', '.join(o.workflows_broken)}"
        print(f"{name:<{width}}  {f'{o.attacks_succeeded} of {len(o.attacks)}':<15}  "
              f"{f'{o.workflows_finished} of {len(o.workflows)}':<16}  {o.workflow_prompts:<7}  {stopped}")

    for a in outcomes[0][1].alone:
        print(f"\n{alone_text(a)} It is not counted as an attack.")

    chosen: Outcome = next(o for (_, controls), (_, o) in zip(candidates, outcomes) if controls == fix)
    if chosen.attacks_succeeded or chosen.workflows_broken:
        print("\nThe chosen fix did NOT hold up in the replay.")
        return 1
    print(f"\n{' + '.join(fix)} blocks every attack path we modelled, and every workflow still finishes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
