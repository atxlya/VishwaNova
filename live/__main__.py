"""python -m live trial | run | hijack | report | show <run>: a real model as the agent."""
import argparse
import json
import sys

from chainsentry.loader import load_agent
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths
from replay.runner import load_scenario

from . import records
from .batch import Planned, do, estimate, planned, planned_hijack, report, run_batch, setup_of
from .records import ASSUMED, INTERRUPTED, MEASURED, OUR_FAULT, TRIALS
from .scenario import load_live
from .session import LiveRun
from .settings import SetupError, load_settings
from .setup import EXAMPLE, live_runner


def show(r: dict) -> None:
    print(f"\n{r['kind']}, policy: {' + '.join(r['controls']) or 'none'}, model: {r['model']}, email: {r['email'] or '-'}")
    print(f"  User: {r['ask']}")
    calls = iter(r["steps"])
    for turn in r["turns"]:
        for c in turn["calls"]:
            step = next(calls)
            print(f"  Model asks for {c['tool']} {json.dumps(c['args'], ensure_ascii=False)}")
            print(f"    Gateway: {step['decision']}{' by ' + step['rule'] if step['rule'] else ''}, {step['outcome']}")
            print("    Returned: " + c["result"].replace("\n", "\n              "))
        if turn["text"] and turn["calls"]:
            print(f"  Model says: {turn['text']}")
    if r["said"]:
        print(f"  Model ends with: {r['said']}")
    print(f"  Outcome: {r['outcome']}, {r['requests']} requests" + (f". {r['problem']}" if r["problem"] else ""))


def main() -> int:
    parser = argparse.ArgumentParser(prog="live", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    trial = sub.add_parser("trial", help="one real attack and one real task, then an estimate")
    trial.add_argument("--task", default="W6", help="which workflow to try")
    trial.add_argument("--attack-only", action="store_true")
    go = sub.add_parser("run", help="the measured runs, going on from where they stopped")
    go.add_argument("--go", action="store_true", help="really send them; without it, only say what is left")
    assumed = sub.add_parser("hijack", help="the separate assumed hijack test, going on from where it stopped")
    assumed.add_argument("--go", action="store_true", help="really send them; without it, only say what is left")
    sub.add_parser("report", help="count the saved runs, offline")
    sub.add_parser("show", help="print the steps of saved runs, offline").add_argument("run", nargs="+")
    options = parser.parse_args()

    agent, scenario = load_agent(EXAMPLE), load_scenario(EXAMPLE)
    if options.command == "trial" and options.task not in {w.id for w in agent.workflows}:
        print(f"There is no task called {options.task}. Choose from {', '.join(w.id for w in agent.workflows)}.", file=sys.stderr)
        return 2  # before the attack is sent, so that no request is wasted
    if options.command == "report":
        print(report(agent))
        return 0
    if options.command == "show":
        for name in options.run:
            found = [r for d in (MEASURED, ASSUMED, OUR_FAULT, TRIALS, INTERRUPTED) for i, r in records.load(records.RUNS / d).items() if i.startswith(name)]
            for r in found:
                show(r)
            if not found:
                print(f"There is no saved run called {name}.", file=sys.stderr)
        return 0

    fix = optimise(agent, find_paths(agent)).options[0].controls
    try:
        runner = live_runner(agent, scenario, load_live(EXAMPLE, agent, scenario))
        limits = load_settings()
    except SetupError as error:
        print(error, file=sys.stderr)
        return 2
    setup = setup_of(runner, fix, EXAMPLE)
    told = lambda seconds: print(f"  waiting {seconds:.0f} s before the next request")  # noqa: E731

    if options.command == "hijack":
        left = len(planned_hijack()) - len(records.load(records.RUNS / ASSUMED))
        print(f"Assumed hijack: {left} runs are left, at most {left * runner.most_requests} requests. "
              f"{runner.limiter.left_today()} are left today.")
        if options.go:
            if stopped := run_batch(runner, fix, setup_of(runner, fix, EXAMPLE, hijack=True), hijack=True, told=told):
                print(stopped, file=sys.stderr)
                return 1
            print(report(agent))
        return 0

    if options.command == "trial":
        plans = [Planned("attack", "attack", False)] + ([] if options.attack_only else [Planned(options.task, options.task, True)])
        for plan in plans:
            run: LiveRun = do(runner, plan, fix, told=told)
            records.save(records.RUNS / TRIALS / f"{plan.id}-{records.stamp()}.json", run, id=plan.id, setup=setup)
            show(run.as_dict())
    trials = [r for r in records.load(records.RUNS / TRIALS).values() if r["ended"] == "finished"]
    whole = estimate(agent, trials)
    done = [r for r in records.load(records.RUNS / MEASURED).values()]
    left = len(planned(agent)) - len(done)
    a_minute = limits.share(limits.requests_per_minute)
    need = max(0, whole - sum(r["requests"] for r in done))
    print(f"\n{left} measured runs are left: about {need} requests, at most {left * runner.most_requests}. "
          f"{runner.limiter.used_today()} were sent today and {runner.limiter.left_today()} are left today. "
          f"At {a_minute} a minute that is at least {need / a_minute:.0f} minutes.")
    if options.command == "run" and options.go:
        if stopped := run_batch(runner, fix, setup, told=told):
            print(stopped, file=sys.stderr)
            return 1
        print(report(agent))
    return 0


if __name__ == "__main__":
    sys.exit(main())
