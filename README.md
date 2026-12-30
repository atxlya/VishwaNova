# ChainSentry

Finds attack chains in an AI agent, picks the cheapest set of controls that closes them, and checks
that the agent's normal tasks can still run. The design is in [docs/ChainSentry.pdf](docs/ChainSentry.pdf).

## Run it

    python3.11 -m venv .venv && .venv/bin/pip install -e ".[dev]"
    .venv/bin/python -m dashboard                             # demo page, works offline
    .venv/bin/python -m chainsentry examples/office_assistant # paths, fixes and policies
    .venv/bin/python -m replay examples/office_assistant      # before-and-after replay
    .venv/bin/pytest

Two AgentDojo test files are skipped, because AgentDojo needs an environment of its own. To run them too, with
[uv](https://docs.astral.sh/uv/) installed:

    uv venv --python 3.11 .venv-agentdojo
    uv pip install --python .venv-agentdojo/bin/python -r bench/agentdojo_slack/requirements.txt
    .venv-agentdojo/bin/python -m pytest tests/test_agentdojo_slack.py tests/test_agentdojo_slack_v2.py

To run a real model as the agent, put `GEMINI_API_KEY` in `.env`, set your limits in
`live/settings.yaml`, and then:

    .venv/bin/python -m live trial      # one attack and one task, with an estimate for the rest
    .venv/bin/python -m live run --go   # all measured runs; run it again to go on after a daily limit
    .venv/bin/python -m live hijack --go # the separate "assumed hijack" test
    .venv/bin/python -m live report     # the counts, from the saved runs, offline

The dashboard opens on a start page. The control room is at `/app/`, the method and its limits at `/how/`, and
the results at `/evidence/`. All pages are light until you choose dark.

The control room's Evidence button shows the worked example, the saved Gemini tests and the AgentDojo
results side by side, never added together. It works offline.

The dashboard has a Scripted / Live switch. Live uses the same key and limits. The free tier may use
what is sent to improve Google's products, so only the made-up example can be run live.

## What we claim

On the worked example, the chosen policy blocks every attack path we modelled and every listed task
still finishes. The numbers are counted from runs of a scripted agent with simulated tools, through
the real gateway code. We do not claim that the agent is secure.

## What was not tested

- **A real model being fooled.** The scripted attacker obeys any text it reads. We also ran one real
  model, against one email. It never tried to leak the file in 20 runs, so that test did not exercise the gateway.
  In a separate "assumed hijack" test, where the user message itself asks for the leak, the gateway was
  exercised. Counts, model and date are in [docs/live_results.md](docs/live_results.md). A few runs of one
  model and one wording do not show what another model or email would do.
- **AgentDojo with a model.** We only replayed the correct steps of its Slack suite through the gateway, with
  no AI model, so these are not attack success rates. With no person to ask, version 1 of the policy stops
  0 of 5 attacks and version 2 stops 2 of 5. If a person refuses every request, both stop 5 of 5. Neither
  blocks any of the 21 normal tasks, but 16 of them need an approval. Version 2 was designed after seeing the
  attacks; version 1 was committed before. See [the saved results](bench/agentdojo_slack/results/step_a_v2.md).
  The other AgentDojo suites have not been run.
- **No MCP proxy.** The PDF describes the gateway as one. Today it is a Python class that the replay,
  the live tests and the AgentDojo replay call directly. It has not been put in front of real tools.
- **Large agents.** The search is exact for small agents. For large ones it stops early and says
  "low cost" instead of "lowest cost".

## Known limits

**The result depends on the labels.**
- The example labels the inbox as outside content, and not as private data. If its messages are
  private too, a hijacked agent can put them in a web address without opening any file. With that
  label added, the engine finds no fix that keeps all the example's tasks. To see it, choose
  "Office assistant, private inbox" on the dashboard.
- An imported agent is replayed with tools built from its labels, so that tests the policy and not
  the labels. A wrong label gives a wrong result.
- An argument that looks like a destination cannot be left unchecked by mistake, but it is recognised
  by its name and format. A person must still notice one with an unusual name.
- Risk scores, costs and the "% sure" beside a suggestion are set by hand. They are not measured.

**The gateway checks where data goes, not what it is.**
- Private data may go to any approved address or site, plain or encoded. An approved site that passes
  data on, for example through a redirect, is not noticed.
- For a web address only the host is checked. Any port, http, and a user name in the address are
  allowed on an approved host.
- Misleading text sent to a known contact is outside the two harms we model.

**The two flags belong to one session.**
- Anything the agent remembers and carries into a new session, or saves to a file and reads back, is
  no longer tracked. Whoever runs the gateway must not let the agent open its own sessions.
- Calls in one session wait for each other. An approval that itself makes a call in the same session
  would wait for ever.

**The replay is simple.**
- A leak is recognised by a planted marker in plain text. Encoded or split data would not be counted.
  The gateway does not rely on this: it blocks by destination.
- Approvals are always refused in attacks. A person who approves without reading gets no protection.
- Harm that a tool does before any outside content is read is not an attack in our model. It is shown
  separately and is not in the score.
