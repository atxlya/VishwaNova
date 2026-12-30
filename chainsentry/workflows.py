"""Z3 check: can a workflow still run under a set of rules?

An approval prompt lets a workflow continue, so only "block" rules can stop one. If nobody is
there to approve (an unattended workflow), an "ask" rule stops it too.
"""
import z3

from .conditions import parse_condition, parse_list_check
from .models import Action, Agent, BrokenWorkflow, Label, Rule, Workflow


def check_workflow(agent: Agent, workflow: Workflow, rules: list[Rule]) -> BrokenWorkflow | None:
    """None if the workflow can run; otherwise what stops it, taken from Z3's unsat core."""
    stops = {Action.BLOCK, Action.ASK} if workflow.unattended else {Action.BLOCK}
    solver = z3.Solver()
    solver.set("core.minimize", True)
    causes: dict[str, tuple[str | None, str]] = {}

    def must(formula, control: str | None, why: str):
        name = f"fact_{len(causes)}"
        causes[name] = (control, why)
        solver.assert_and_track(formula, name)

    tainted, private = z3.Bool("tainted_0"), z3.Bool("private_0")
    solver.add(z3.Not(tainted), z3.Not(private))
    for i, step in enumerate(workflow.steps, 1):
        tool = agent.tool(step.tool)
        trusted = {a.name: z3.Bool(f"trusted_{i}_{a.name}") for a in tool.args if a.trusted_list}
        for arg, constraint in step.arg_constraints.items():
            wanted = parse_list_check(f"{arg} {constraint}").wants_trusted
            solver.add(trusted[arg] == wanted)
        if not tool.confirmed:
            must(z3.BoolVal(False), None, f"step {i} ({tool.id}) is not labelled, so it is blocked")
        for rule in rules:
            if rule.tool == tool.id and rule.action in stops:
                formula = parse_condition(rule.when).to_z3(tainted, private, trusted)
                must(z3.Not(formula), rule.id, 
                     f"{rule.id} {'blocks' if rule.action == Action.BLOCK else 'needs a person for'} "
                     f"step {i} ({tool.id})")
        next_tainted, next_private = z3.Bool(f"tainted_{i}"), z3.Bool(f"private_{i}")
        solver.add(next_tainted == z3.Or(tainted, tool.has(Label.UNTRUSTED_SOURCE)),
                   next_private == z3.Or(private, tool.has(Label.PRIVATE_DATA)))
        tainted, private = next_tainted, next_private

    answer = solver.check()
    if answer == z3.sat:
        return None
    if answer != z3.unsat:
        raise RuntimeError(f"Z3 could not decide workflow {workflow.id}: {solver.reason_unknown()}")
    core = {str(c) for c in solver.unsat_core()}
    found = [cause for name, cause in causes.items() if name in core]
    return BrokenWorkflow(workflow=workflow.id, name=workflow.name,
                          blocked_by=sorted({c for c, _ in found if c}),
                          reason="; ".join(why for _, why in found) or "its own steps contradict each other")
