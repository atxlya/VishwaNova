"""The Evidence view: three separate results, each with its model, its date and its own counts.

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
