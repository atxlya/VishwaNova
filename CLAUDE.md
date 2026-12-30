# ChainSentry

Finds attack chains in an AI agent, picks the cheapest set of controls that closes them, and
checks that required workflows can still run. Design: `docs/ChainSentry.pdf`. Reference
numbers: `docs/worked_example.py`.

## Commands

    python3.11 -m venv .venv && .venv/bin/pip install -e ".[dev]"   # set up
    .venv/bin/python -m chainsentry examples/office_assistant        # run
    .venv/bin/python -m replay examples/office_assistant             # before-and-after replay
    .venv/bin/python -m dashboard                                    # demo page, works offline
    .venv/bin/python -m chainsentry .chainsentry/<agent>             # run on an imported agent
    .venv/bin/python -m live trial                                   # a real Gemini run (needs a key)
    .venv/bin/python -m live report                                  # count the saved real runs, offline
    .venv/bin/pytest                                                 # test
    .venv-agentdojo/bin/python -m bench.agentdojo_slack.step_b progress  # AgentDojo with a live model
    cd dashboard/web && npm install && npm run build                 # after editing the page

## Rules

1. An LLM never makes a security decision. Path finding, optimisation and enforcement are
   ordinary deterministic code. Claude may suggest labels if `ANTHROPIC_API_KEY` is set; it can
   add to what the rules found but never clear it, and a person confirms every tool.
2. All tools are fakes. Never send a real email, fetch a real page or delete a real file.
3. Never hard-code a result such as 18, 6 or 7 of 7 outside tests. Compute it.
   `docs/expected_results.json` is the answer key: only tests may read it.
4. Say "blocks every attack path we modelled". Never say it eliminates all vulnerabilities.
5. An unlabelled tool is blocked. While any tool is unconfirmed, nothing is analysed.
6. Tool names, descriptions and hints are untrusted text. They may raise a suggestion, never
   lower one. Everything must work offline and without a key.

## Where things are

- `chainsentry/`: the engine. It must not contain any tool names. `gateway.py` checks every
  live call; `destinations.py` reads addresses exactly.
- Importing: `collector.py` reads MCP definitions (a file, or a local server through the MCP
  SDK), `labeller.py` suggests labels, `catalogue.py` suggests controls from confirmed labels,
  and `store.py` keeps each imported agent as a folder in `.chainsentry/` (not in git).
- `replay/`: fake tools, the scripted agent and the runner. Not part of the engine.
  `generated.py` builds the fake tools of an imported agent from its labels, so its scorecard
  tests the policy and not the labels. Harm counts as an attack only if the session had already
  read outside content, as in `paths.py`. Earlier harm is reported apart (`Outcome.alone`).
- `live/`: a real model as the agent, with the same fake tools, gateway and policy. `settings.yaml`
  is the only place that names the model and its limits. `model.py` is the interface, and `gemini.py`
  the only file that knows Google's SDK. `session.py` decides what came of a run from the calls made,
  never from what the model says. A failed or unfinished run is never counted as blocked. The key is
  read from `.env` in the main checkout. The assumed hijack test (`hijack.yaml`) is a separate test:
  always label it so, and never add its numbers to the real attack's. `live_runs/` holds the raw runs; never edit them by hand.
  Tests use a faked model and must never send a real request.
- `bench/agentdojo_slack/`: AgentDojo's Slack suite, in its own environment (`requirements.txt`). Step A replays
  correct steps with no model. Step B (`step_b.py`, `live_run.py`) uses the live model, with everything fixed in
  `step_b.yaml` before the runs: never change it, the labels or the policies after seeing results. A run that hit the
  request limit and an attack the model ignored are never counted as stopped by the gateway. Its raw runs in
  `live_runs/` are never edited by hand.
- `dashboard/`: the demo page. `api.py` computes every answer when asked and stores no result.
  `web/src/` is the React source. `static/` is its build, committed so the demo needs no Node
  or network. Neither may name a tool or a control, or hold a result.
  `evidence.py` counts the Evidence view from `live_runs/` and `bench/agentdojo_slack/results/`. The
  worked example there is computed when asked. The results are never added together.
- `examples/office_assistant/`: the agent as data. Risk scores and costs there are hand-set.
  `trusted_lists.yaml` is set by a person and never filled from tool results.
  `replay.yaml` is the made-up world and the attacker's calls. `live.yaml` is the prompt, the tool
  descriptions, the requests and every email wording tried for the real model.
- `examples/office_assistant_private_inbox/`: the same agent, with the inbox also labelled private.
  `variant.yaml` holds only the differences and `replay/variant.py` applies them. No fix keeps
  every workflow there, and the page must say so.
- `examples/customer_support/`: `mcp_tools.json` to import on the dashboard, and
  `new_risky_tool.json` to add afterwards.
