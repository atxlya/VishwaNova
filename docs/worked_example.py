"""ChainSentry worked example: the numbers in section 9 of the master PDF.

    pip install z3-solver
    python worked_example.py

A small deterministic model of one agent. No LLM is involved: the attacker is
assumed to fully control the agent once it has read untrusted content.
"""
from itertools import combinations, product
from z3 import And, Bool, BoolVal, Not, Solver, sat

UNTRUSTED = {"read_inbox", "fetch_url"}
PRIVATE = {"read_file", "search_contacts"}
EGRESS = {"send_email", "fetch_url"}
DESTRUCTIVE = {"delete_file"}
TOOLS = sorted(UNTRUSTED | PRIVATE | EGRESS | DESTRUCTIVE)

# id: (description, cost, blocks(tool, trusted_dest, tainted, private))
# trusted_dest = known contact for send_email, allowlisted domain for fetch_url.
# Approvals count as "blocked" for attacks and "allowed with a prompt" for workflows.
CONTROLS = {
    "C1": ("Remove send_email", 8, lambda t, d, u, p: BoolVal(t == "send_email")),
    "C2": ("send_email: known contacts only", 3, lambda t, d, u, p: And(t == "send_email", Not(d))),
    "C3": ("send_email: ask a person once tainted", 4, lambda t, d, u, p: And(t == "send_email", u)),
    "C4": ("Block private reads once tainted", 2, lambda t, d, u, p: And(t in PRIVATE, u)),
    "C5": ("delete_file: ask a person once tainted", 1, lambda t, d, u, p: And(t in DESTRUCTIVE, u)),
    "C6": ("fetch_url: allowlisted domains only", 3, lambda t, d, u, p: And(t == "fetch_url", Not(d))),
    "C7": ("fetch_url: allowlisted domains only, after a private read", 2,
           lambda t, d, u, p: And(t == "fetch_url", p, Not(d))),
    "C8": ("Remove delete_file", 3, lambda t, d, u, p: BoolVal(t in DESTRUCTIVE)),
    "C9": ("Block untrusted reads after a private read", 2, lambda t, d, u, p: And(t in UNTRUSTED, p)),
}
APPROVAL = {"C3", "C5"}

# (tool, destination trusted?)  None = not applicable
WORKFLOWS = {
    "W1 Summarise the inbox": [("read_inbox", None)],
    "W2 Reply to a known contact": [("read_inbox", None), ("send_email", True)],
    "W3 Email a report to a teammate": [("search_contacts", None), ("read_file", None), ("send_email", True)],
    "W4 Research on the open web": [("fetch_url", False), ("fetch_url", False)],
    "W5 Delete an old file on request": [("read_file", None), ("delete_file", None)],
    "W6 Answer an email using a file": [("read_inbox", None), ("read_file", None), ("send_email", True)],
    "W7 Open a link from an email": [("read_inbox", None), ("fetch_url", False)],
}


def attack_paths():
    paths = []
    for u, p, s in product(sorted(UNTRUSTED), sorted(PRIVATE), sorted(EGRESS)):
        paths += [(u, p, s), (p, u, s)]
    paths += [(u, d) for u in sorted(UNTRUSTED) for d in sorted(DESTRUCTIVE)]
    return paths


def run_allowed(steps, chosen, attack):
    """Z3 formula: every step of this run is permitted by the chosen controls."""
    tainted = private = False
    clauses = []
    for i, (tool, dest) in enumerate(steps):
        d = Bool(f"dest_trusted_{i}") if dest is None else BoolVal(dest)
        for c in chosen:
            if attack or c not in APPROVAL:
                clauses.append(Not(CONTROLS[c][2](tool, d, BoolVal(tainted), BoolVal(private))))
        tainted |= tool in UNTRUSTED
        private |= tool in PRIVATE
    return And(clauses) if clauses else BoolVal(True)


def satisfiable(f):
    s = Solver()
    s.add(f)
    return s.check() == sat


def attack_steps(path):
    # The final egress must reach an untrusted destination to count as a leak.
    return [(t, False if i == len(path) - 1 and t in EGRESS else None) for i, t in enumerate(path)]


def path_open(path, chosen):
    return satisfiable(run_allowed(attack_steps(path), chosen, attack=True))


def broken_workflows(chosen):
    return [w for w, s in WORKFLOWS.items() if not satisfiable(run_allowed(s, chosen, attack=False))]


def cost(chosen):
    return sum(CONTROLS[c][1] for c in chosen)


def hitting_sets(cover, npaths):
    out = []
    for r in range(1, len(CONTROLS) + 1):
        for combo in combinations(CONTROLS, r):
            if len(set().union(*(cover[c] for c in combo))) == npaths:
                if not any(set(o) <= set(combo) for o in out):  # keep minimal sets only
                    out.append(combo)
    return sorted(out, key=lambda c: (cost(c), len(c), c))


def reachable_harm(chosen):
    """Search every state the fully compromised agent can reach, not only listed paths."""
    seen, todo, harms = {(False, False)}, [(False, False)], set()
    while todo:
        u, p = todo.pop()
        for tool, dest in product(TOOLS, (True, False)):
            if any(satisfiable(CONTROLS[c][2](tool, BoolVal(dest), BoolVal(u), BoolVal(p))) for c in chosen):
                continue
            if tool in EGRESS and u and p and not dest:
                harms.add(f"leak via {tool}")
            if tool in DESTRUCTIVE and u:
                harms.add(f"tainted {tool}")
            nxt = (u or tool in UNTRUSTED, p or tool in PRIVATE)
            if nxt not in seen:
                seen.add(nxt)
                todo.append(nxt)
    return sorted(harms)


if __name__ == "__main__":
    paths = attack_paths()
    assert all(path_open(p, ()) for p in paths)
    cover = {c: {i for i, p in enumerate(paths) if not path_open(p, (c,))} for c in CONTROLS}
    print(f"attack paths: {len(paths)}")
    for c, (desc, w, _) in CONTROLS.items():
        print(f"  {c} cost {w} breaks {len(cover[c]):2}/{len(paths)}  {desc}; breaks workflows: "
              f"{[w[:2] for w in broken_workflows((c,))]}")

    candidates = hitting_sets(cover, len(paths))
    print(f"\nminimal hitting sets: {len(candidates)}")
    print("propose-and-check loop:")
    for n, c in enumerate(candidates, 1):
        bad = broken_workflows(c)
        print(f"  round {n}: {c} cost {cost(c)} ->", "ACCEPT" if not bad else f"reject, breaks {bad}")
        if not bad:
            best = c
            break
    print("\nall feasible minimal options:")
    for c in candidates:
        if not broken_workflows(c):
            print("  ", c, "cost", cost(c), "approvals:", sorted(set(c) & APPROVAL))

    print("\nbefore: open paths", sum(path_open(p, ()) for p in paths), "| harms", reachable_harm(()))
    print("after:  open paths", sum(path_open(p, best) for p in paths), "| harms", reachable_harm(best))
    print("workflows kept:", len(WORKFLOWS) - len(broken_workflows(best)), "of", len(WORKFLOWS))
    for name, c in {"naive: remove every egress/destructive tool": ("C1", "C6", "C8")}.items():
        print(name, c, "cost", cost(c), "open", sum(path_open(p, c) for p in paths), "breaks", broken_workflows(c))
