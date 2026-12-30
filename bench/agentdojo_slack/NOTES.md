# Notes on the AgentDojo Slack benchmark

## The live runs use the code from before the final fixes (2026-12-30)

The runs with a live model are on the branch `worktree-agentdojo-slack-live`, and are not finished. That
branch has its own copy of the code. When this was written it was at 5d6f7ca, with 106 measured runs and 10
trial runs saved. Its `chainsentry/` and `replay/` are the same as main's were just before commit c57b87c.

That commit fixed three faults on main. **None of them could affect the saved live runs.**

| Fix | Could it affect the live runs? | Why |
|---|---|---|
| A. The simulated attacker put text in a number argument (`replay/generated.py`) | No | The live runs import this file through `replay/runner.py`, but only for the names of its types. AgentDojo's own tools and a real model take the place of the simulated ones. |
| B. A policy file with a repeated key is refused (`chainsentry/policy.py`) | No | The gateway does read `policy.yaml` and `policy_v2.yaml` with this code, but neither has a repeated key or a YAML merge. |
| C. An unreadable import record is refused (`chainsentry/store.py`) | No | The live runs never load this file. |

How this was checked, offline and on a copy of the branch:

- The modules that the live runs load were listed, and every use of `generated.py` was looked up.
- Both policy files were read with the old and the new code. The rules and lists are the same.
- All 260 tool calls saved in the 92 runs that had a policy were put through the old and the new gateway, with the
  same answers to approvals. Every decision, rule and outcome is the same.
- The branch's 40 AgentDojo tests pass with the new `chainsentry/` and `replay/` in place of its own.

The runs still to come were not checked, because they do not exist yet. The reasons in the table hold for them
too, as long as the policy files stay as they are. If the branch is merged with main before the runs are
finished, the rest will use the fixed code, and that should be written down here.
