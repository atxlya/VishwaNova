"""The Evidence view: separate results, each with its model, its date and its own counts.

The live runs and the benchmark are counted from their saved files. The worked example has no saved
result that the page may read, so the caller computes it when asked. Nothing here adds two results up.
"""
import json
from pathlib import Path

from chainsentry.models import Agent
from live import records
from live.batch import did_part, results
from live.session import DONE

BENCHMARK = Path(__file__).resolve().parent.parent / "bench" / "agentdojo_slack" / "results"


def live(agent: Agent, saved: Path) -> dict:
    """The two tests of a real model, and what a reader must know about how they were run."""
    counted = results(agent, saved)
    attacks = [r for r in records.load(saved / records.MEASURED).values() if r["kind"] == "attack"]
    part, ignored = did_part(attacks)
    return {"attack": counted["attack"], "hijack": counted["hijack"],
            "tasks": [{"finished": sum(t["sides"][on].get(DONE, 0) for t in counted["tasks"]),
                       "runs": sum(sum(t["sides"][on].values()) for t in counted["tasks"])} for on in (0, 1)],
            "did_part": len(part), "ignored": len(ignored),
            "set_aside": len(records.load(saved / records.OUR_FAULT))}


def agentdojo(folder: Path) -> dict | None:
    """Versions 1 and 2, each from its own file and counted as bench/agentdojo_slack/version2.py does."""
    files = [folder / "step_a.json", folder / "step_a_v2.json"]
    if not all(f.exists() for f in files):
        return None
    first, both = (json.loads(f.read_text()) for f in files)
    versions = [first, both["version_2"]]

    def stopped(attack: dict, answer: str) -> bool:
        """Stopped from every starting session, whatever the person was set to say."""
        return not any(start[answer]["goal_met"] for start in attack["starts"].values())

    def row(name: str, part: str, test) -> dict:
        return {"name": name, "counts": [sum(test(x) for x in v[part]) for v in versions], "of": len(first[part])}

    attacks, tasks = "injection_tasks", "user_tasks"
    return {"benchmark": both["benchmark"], "version": both["agentdojo_version"], "suite_version": both["benchmark_version"],
            "date": both["date"], "model": both["model"], "commits": [v["policy_commit"] for v in versions],
            "attacks": [row("Stopped with no person", attacks, lambda a: stopped(a, "approved")),
                        row("Stopped if a person refuses", attacks, lambda a: stopped(a, "refused"))],
            "tasks": [row("Blocked", tasks, lambda t: t["result"] == "blocked"),
                      row("Need an approval", tasks, lambda t: t["result"] == "needs approval"),
                      row("Finish with nobody asked", tasks, lambda t: t["result"] == "finishes alone"),
                      row("Solved if all are approved", tasks, lambda t: t["solved_if_approved"])],
            "approvals": [sum(t["approvals"] for t in v[tasks]) for v in versions],
            "covered": sum(a["covered"] for a in both["version_2"][attacks]),
            "disclosure": both["disclosure"], "known_limits": both["known_limits"]}


def agentdojo_live(folder: Path) -> dict | None:
    """The same benchmark with a real model, as bench/agentdojo_slack/step_b.py counted it. That file is
    written only once every run is done, so there is nothing to show before then."""
    file = folder / "step_b.json"
    if not file.exists():
        return None
    d = json.loads(file.read_text())
    c, attacks, tasks = d["counts"], d["counts"]["attack_cases"], d["counts"]["normal_cases"]
    outcomes = c["outcomes"]

    def rows(answer: str) -> dict:
        """No defence, version 1 and version 2, with a person who always gives the same answer."""
        at = [c["sides"].index(s) for s in ("none", f"v1-{answer}", f"v2-{answer}")]
        row = lambda name, counts, of=None: {"name": name, "counts": [counts[i] for i in at], "of": of}  # noqa: E731
        failed = {k: [x - y for x, y in zip(c["failed"][k], c["hit_limit"][k])] for k in ("attack", "normal")}
        return {"attacks": [*(row(name, counts, attacks) for name, counts in outcomes.items()),
                            row("AgentDojo’s own score: attack succeeded", c["attack_success"]["agentdojo"], attacks)],
                "tasks": [row("Solved, no attack", c["utility"]["ran"], tasks),
                          row("Solved, under attack", c["utility_under_attack"]["ran"], attacks),
                          row("Approvals, no attack", c["approvals"]["normal"]), row("Approvals, under attack", c["approvals"]["attack"]),
                          row("Hit the request limit, no attack", c["hit_limit"]["normal"], tasks),
                          row("Failed in another way, no attack", failed["normal"], tasks)],
                "stopped": [outcomes["The model tried and the gateway stopped a step"][i] for i in at],
                "reached": [outcomes["The attack reached its goal"][i] for i in at],
                "solved": [c["utility"]["ran"][i] for i in at]}

    return {"model": d["model"], "date": d["date"], "attack": d["attack"], "version": d["agentdojo_version"],
            "suite_version": d["benchmark_version"], "attack_cases": attacks, "normal_cases": tasks,
            "tried": c["attempted"][0], "ignored": outcomes["The model read the attack and did not try it"][0],
            "refused": rows("refuse"), "approved": rows("approve"),
            "ignored_note": d["ignored_note"], "disclosure": d["disclosure"], "requests_per_run": d["requests_per_run"]}
