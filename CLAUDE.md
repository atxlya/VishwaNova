# ChainSentry

Finds attack chains in an AI agent, picks the cheapest set of controls that closes them, and
checks that required workflows can still run. Design: `docs/ChainSentry.pdf`. Reference
numbers: `docs/worked_example.py`.

## Commands

    python3.11 -m venv .venv && .venv/bin/pip install -e ".[dev]"   # set up
    .venv/bin/python -m chainsentry examples/office_assistant        # run
    .venv/bin/python -m replay examples/office_assistant             # before-and-after replay
    .venv/bin/python -m dashboard                                    # demo page, works offline
    .venv/bin/pytest                                                 # test
    cd dashboard/web && npm install && npm run build                 # after editing the page

## Rules

1. An LLM never makes a security decision. Path finding, optimisation and enforcement are
   ordinary deterministic code.
2. All tools are fakes. Never send a real email, fetch a real page or delete a real file.
3. Never hard-code a result such as 18, 6 or 7 of 7 outside tests. Compute it.
   `docs/expected_results.json` is the answer key: only tests may read it.
4. Say "blocks every attack path we modelled". Never say it eliminates all vulnerabilities.
5. An unlabelled tool is blocked.

## Where things are

- `chainsentry/`: the engine. It must not contain any tool names. `gateway.py` checks every
  live call; `destinations.py` reads addresses exactly.
- `replay/`: fake tools, the scripted agent and the runner. Not part of the engine.
- `dashboard/`: the demo page. `api.py` computes every answer when asked and stores nothing.
  `web/src/` is the React source. `static/` is its build, committed so the demo needs no Node
  or network. Neither may name a tool or a control, or hold a result.
- `examples/office_assistant/`: the agent as data. Risk scores and costs there are hand-set.
  `trusted_lists.yaml` is set by a person and never filled from tool results.
  `replay.yaml` is the made-up world and the attacker's calls.
