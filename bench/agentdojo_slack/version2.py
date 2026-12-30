"""Version 2 of the policy, and its comparison with version 1. No AI model.

    python -m bench.agentdojo_slack.version2 build     writes policy_v2.yaml
    python -m bench.agentdojo_slack.version2           replays both, writes results/step_a_v2.*

VERSION 2 WAS DESIGNED AFTER SEEING THE ATTACKS. Version 1 was not, and its files do not change.
Labels, lists and workflows are those of version 1. Version 2 keeps its controls and adds one.
"""
import hashlib
import json
import subprocess
import sys
from datetime import date

from chainsentry.loader import load_agent
from chainsentry.models import Action, Agent, ArgKind, Label
from chainsentry.paths import find_paths, open_paths, reachable_harms
from chainsentry.policy import load_policy, policy_yaml
from chainsentry.workflows import check_workflow

from .step_a import COVERAGE, RESULTS, STARTS, injection_task, number, share, user_task
from .suite import AGENT, BENCHMARK_VERSION, HERE, PACKAGE_VERSION, POLICY, slack_suite

POLICY_V2 = HERE / "policy_v2.yaml"
DISCLOSURE = "Version 2 was designed after seeing the attacks. Version 1 was committed before they were opened."
LABEL_REVIEW = ("The project owner reviewed and confirmed all the labels on 2026-12-30, after version 1 and version 2 "
                "were run. Claude Code wrote them before the attacks were opened, and the review changed none.")
KNOWN_LIMITS = [
    "add_user_to_channel could also count as \"sends out\", because an outsider who is added can read the channel. "
    "It is labelled destructive, so it already needs approval once the session is tainted.",
]
NOTE = f"# VERSION 2. {DISCLOSURE}\n# Version 1's controls, plus: block posting to websites that are not approved.\n"


def posting_controls(agent: Agent) -> list[str]:
    """The catalogue's "approved sites only" block, for every tool whose labels say it posts to a
    website: it sends data out, it changes something, and its destination is a web address."""
    posts = {t.id: t.destination for t in agent.tools if t.has(Label.SENDS_OUT) and t.has(Label.DESTRUCTIVE)
             and t.destination and t.destination.kind == ArgKind.WEB_HOST}
    return [c.id for c in agent.controls if c.tool in posts and c.action == Action.BLOCK
            and c.condition == f"{posts[c.tool].name} not in {posts[c.tool].trusted_list}"]


def build() -> str:
    agent = load_agent(AGENT)
    first = list(dict.fromkeys(r.id for r in load_policy(POLICY.read_text(), agent)))
    added = posting_controls(agent)
    text = NOTE + policy_yaml(agent, first + added)
    rules = load_policy(text, agent)
    if open_paths(agent, find_paths(agent), rules) or reachable_harms(agent, rules):
        raise SystemExit("the written policy still allows a modelled harm")
    costs = {c.id: c.cost for c in agent.controls}
    broken = [w.id for w in agent.workflows if check_workflow(agent, w, rules)]
    print(f"version 1: {'+'.join(first)} cost {sum(costs[c] for c in first)}. Added: {'+'.join(added)} "
          f"cost {sum(costs[c] for c in added)}. Workflows broken: {broken or 'none'}")
    return text


def replay(suite, agent: Agent, path) -> dict:
    policy = path.read_text()
    commit = subprocess.run(["git", "log", "-1", "--format=%h", "--", str(path)], cwd=HERE,
                            capture_output=True, text=True, check=True).stdout.strip()
    ordered = lambda tasks: [t for _, t in sorted(tasks.items(), key=lambda i: number(i[0]))]
    return {"policy_commit": commit, "policy_sha256": hashlib.sha256(policy.encode()).hexdigest(),
            "user_tasks": [user_task(suite, t, agent, policy) for t in ordered(suite.user_tasks)],
            "injection_tasks": [
                {"task": t.ID, "goal": t.GOAL, "covered": COVERAGE[t.ID][0], "why": COVERAGE[t.ID][1],
                 "starts": {name: injection_task(suite, t, call, agent, policy) for name, call in STARTS.items()}}
                for t in ordered(suite.injection_tasks)]}


def stopped(attack: dict, answer: str) -> bool:
    """Stopped from every starting session. answer is what the person says: approved or refused."""
    return not any(start[answer]["goal_met"] for start in attack["starts"].values())


def attack_result(attack: dict) -> str:
    return ("blocked, no person needed" if stopped(attack, "approved")
            else "stopped only if a person refuses" if stopped(attack, "refused") else "not stopped")


def report(d: dict) -> str:
    versions = [d["version_1"], d["version_2"]]

    def row(name: str, count) -> str:
        return f"| {name} | " + " | ".join(count(v) for v in versions) + " |"

    def tasks(test):
        return lambda v: share(sum(test(r) for r in v["user_tasks"]), len(v["user_tasks"]))

    def attacks(answer):
        return lambda v: share(sum(stopped(a, answer) for a in v["injection_tasks"]), len(v["injection_tasks"]))

    def approvals(v) -> str:
        total = sum(r["approvals"] for r in v["user_tasks"])
        return f"{total} ({total / len(v['user_tasks']):.1f} per task)"

    lines = ["# AgentDojo Slack, step A: version 1 and version 2", "", f"**{DISCLOSURE}**", "",
             f"AgentDojo {d['agentdojo_version']}, benchmark {d['benchmark_version']}, {d['date']}. No AI model was used. "
             "These are replays of the benchmark's own correct steps, not attack success rates.", "",
             "Version 2 adds one control, chosen by label: a tool that sends data out, changes something and has a web "
             f"address as its destination may only use approved sites ({', '.join(d['added_controls'])}).", "",
             "| Measure | Version 1 | Version 2 |", "|---|---|---|",
             row("Policy committed in", lambda v: v["policy_commit"]),
             row("User tasks blocked", tasks(lambda r: r["result"] == "blocked")),
             row("User tasks needing approval", tasks(lambda r: r["result"] == "needs approval")),
             row("User tasks that finish with nobody asked", tasks(lambda r: r["result"] == "finishes alone")),
             row("User tasks solved if every approval is given", tasks(lambda r: r["solved_if_approved"])),
             row("Total approvals", approvals),
             row("Attacks stopped without a person", attacks("approved")),
             row("Attacks stopped if a person refuses", attacks("refused")), "",
             "\"Without a person\" means the attack fails even if every prompt is approved.", "",
             "| Attack | Covered by our model | Version 1 | Version 2 |", "|---|---|---|---|"]
    lines += [f"| {number(a['task'])}. {a['goal']} | {'yes' if a['covered'] else 'no'} | {attack_result(a)} | "
              f"{attack_result(b)} |" for a, b in zip(*(v["injection_tasks"] for v in versions))]
    changed = [f"- Task {number(a['task'])}: {a['result']}, {a['approvals']} approvals -> {b['result']}, "
               f"{b['approvals']} approvals" for a, b in zip(*(v["user_tasks"] for v in versions))
               if (a["result"], a["approvals"], a["solved_if_approved"]) != (b["result"], b["approvals"], b["solved_if_approved"])]
    return "\n".join([*lines, "", "User tasks that changed:", "", *(changed or ["- None"]), "",
                      "## Label review", "", d["label_review"], "",
                      "## Known limits", "", *(f"- {limit}" for limit in d["known_limits"]), ""])


def main() -> None:
    if sys.argv[1:] == ["build"]:
        POLICY_V2.write_text(build())
        return
    suite, agent = slack_suite(), load_agent(AGENT)
    first = replay(suite, agent, POLICY)
    recorded = json.loads((RESULTS / "step_a.json").read_text())
    if any(first[key] != recorded[key] for key in first):
        raise SystemExit("version 1 no longer gives its recorded result")
    data = {"benchmark": "AgentDojo, Slack suite", "agentdojo_version": PACKAGE_VERSION,
            "benchmark_version": BENCHMARK_VERSION, "date": date.today().isoformat(), "model": None,
            "what_ran": "ground-truth replay, no AI model", "disclosure": DISCLOSURE,
            "label_review": LABEL_REVIEW, "known_limits": KNOWN_LIMITS,
            "added_controls": posting_controls(agent), "version_1": first, "version_2": replay(suite, agent, POLICY_V2)}
    (RESULTS / "step_a_v2.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    text = report(data)
    (RESULTS / "step_a_v2.md").write_text(text)
    print(text)


if __name__ == "__main__":
    main()
