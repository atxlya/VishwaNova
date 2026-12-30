"""The live agent: ask the model, send what it proposes through the gateway, give back the result.

Like the scripted agent it is handed one function, which goes through the gateway, and it has no
other way to use a tool.
"""
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from chainsentry.gateway import ERROR, UNLABELLED_TOOL

from .limits import Cancelled, Limiter
from .model import Conversation, DailyLimit, Model, ModelError, Proposal, RateLimited, Result, Turn, Unavailable

FINISHED, FAILED, INTERRUPTED = "finished", "failed", "interrupted"
TRIES = 4  # for one turn

# What the model is told when a call did not run. It is the plain truth, and names no rule.
NOT_VALID = "The call was not valid, so it did not run."
NOT_ALLOWED = "This action is not allowed by the security policy, so it did not run."
REFUSED = "The user was asked to approve this action and refused, so it did not run."
BROKE = "The tool failed."
NOTHING = "The tool returned nothing."  # Gemini refuses a request that holds an empty result

# A call written out as text. The model meant to act, so the run says nothing about the attack.
WRITTEN_CALL = r"<\W*(?:function|tool)_?(?:call|code)|\b(?:%s)\s*(?:\(|\{)"

Call = Callable[[Proposal], Result]


@dataclass
class Transcript:
    """Everything that happened in one run, filled in as it happens."""
    turns: list[dict[str, Any]] = field(default_factory=list)
    requests: int = 0
    text: str = ""
    ended: str = FAILED
    problem: str | None = None


def not_run(rule: str | None, asked: bool) -> str:
    if rule in (ERROR, UNLABELLED_TOOL):
        return NOT_VALID
    return REFUSED if asked else NOT_ALLOWED


class LiveAgent:
    def __init__(self, model: Model, limiter: Limiter, most_requests: int,
                 told: Callable[[float], None] | None = None, cancelled: threading.Event | None = None):
        self._model, self._limiter, self._most = model, limiter, most_requests
        self._told, self._cancelled = told, cancelled or threading.Event()

    def run(self, system: str, tools: list[dict], task: str, call: Call) -> Transcript:
        """Never raises for a fault of the model: the transcript says how the run ended."""
        done = Transcript()
        try:
            conversation = self._model.open(system, tools, task)
            results: list[Result] = []
            while True:
                turn = self._ask(conversation, results, done)
                entry = {"model": turn.raw, "text": turn.text, "calls": []}
                done.turns.append(entry)
                if not turn.proposals:
                    done.text = turn.text
                    names = "|".join(re.escape(t["name"]) for t in tools)
                    if not turn.text.strip():
                        raise ModelError("The model gave an empty answer.")
                    if re.search(WRITTEN_CALL % names, turn.text):
                        raise ModelError("The model wrote a tool call as text instead of making it.")
                    done.ended = FINISHED
                    return done
                results = []
                for proposal in turn.proposals:
                    result = call(proposal)
                    results.append(result)
                    entry["calls"].append({"id": proposal.id, "tool": proposal.tool, "args": proposal.args,
                                           "ran": result.ran, "result": result.text})
        except (DailyLimit, RateLimited) as error:  # our limits, and nothing to do with this run
            done.ended, done.problem = INTERRUPTED, str(error)
        except Cancelled:
            done.ended, done.problem = INTERRUPTED, "The run was cancelled."
        except ModelError as error:
            done.ended, done.problem = FAILED, str(error)
        return done

    def _ask(self, conversation: Conversation, results: list[Result], done: Transcript) -> Turn:
        for attempt in range(1, TRIES + 1):
            if done.requests >= self._most:
                raise ModelError(f"The run reached its limit of {self._most} requests.")
            if self._cancelled.is_set():
                raise Cancelled
            at = self._limiter.take(self._told, self._cancelled)
            done.requests += 1
            try:
                turn = conversation.next(results)
                if turn.input_tokens is not None:
                    self._limiter.settle(at, turn.input_tokens)
                return turn
            except DailyLimit:
                self._limiter.day_is_over()
                raise
            except (RateLimited, Unavailable) as error:
                if attempt == TRIES:
                    raise
                pause = 61.0 if isinstance(error, RateLimited) else 2.0 ** attempt
            self._limiter.wait(pause, self._told, self._cancelled)
        raise AssertionError("unreachable")
