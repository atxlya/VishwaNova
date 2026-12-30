"""The policy gateway: every tool call passes through here, and nothing else holds the tools.

For each call it loads the session's two flags, reads the arguments exactly, applies the
strictest matching rule, forwards the call if allowed, and updates the flags before the
result goes back. Any error, unknown session or unlabelled tool means block.
"""
import json
import secrets
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .destinations import DestinationError, parse_values
from .models import Action, Agent, ArgKind, Policy, Tool
from .paths import State
from .policy import read_policy, strictest_rule

# Why a call was stopped when it was not one of the policy's own rules.
UNKNOWN_SESSION = "unknown_session"
UNLABELLED_TOOL = "unlabelled_tool"
BROKEN_POLICY = "broken_policy"
ERROR = "error"

FORWARDED, BLOCKED, DENIED, FAILED = "forwarded", "blocked", "denied", "failed"

Approver = Callable[[str, dict[str, Any], str | None], bool]  # tool, arguments, reason


@dataclass(frozen=True)
class Reply:
    """What the agent gets back."""
    decision: Action
    delivered: bool = False
    value: Any = None


@dataclass(frozen=True)
class LogEntry:
    """One call. It holds no text from the agent, which may be private: only declared names
    and values that are on a list a person set."""
    tool: str
    args: dict[str, str]
    decision: Action
    rule: str | None
    outcome: str


def _only_numbers(value: Any) -> bool:
    """Numbers, true/false, nothing, or lists of them: values that cannot hold an address."""
    if isinstance(value, list):
        return all(map(_only_numbers, value))
    return value is None or isinstance(value, (int, float))


@dataclass
class _Session:
    state: State = State()
    lock: threading.Lock = field(default_factory=threading.Lock)


class Gateway:
    def __init__(self, agent: Agent, policy_text: str, tools: Mapping[str, Callable[..., Any]],
                 approve: Approver):
        self._agent, self._tools, self._approve = agent, dict(tools), approve
        self._sessions: dict[str, _Session] = {}
        self.log: list[LogEntry] = []
        self.policy_error: str | None = None
        self._policy: Policy | None = None
        try:
            self._policy = read_policy(policy_text, agent)
        except Exception as error:  # whatever is wrong with it, every call is blocked
            self.policy_error = f"{type(error).__name__}: {error}"

    def open_session(self) -> str:
        session_id = secrets.token_urlsafe(16)
        self._sessions[session_id] = _Session()
        return session_id

    def call(self, session_id: str, tool_id: str, args: dict[str, Any]) -> Reply:
        session = self._sessions.get(session_id) if isinstance(session_id, str) else None
        if session is None:
            return self._stop("[not checked]", {}, UNKNOWN_SESSION)
        # One call at a time, so a read still in progress counts before the next check.
        with session.lock:
            return self._decide(session, tool_id, args)

    def _decide(self, session: _Session, tool_id: str, args: dict[str, Any]) -> Reply:
        if self._policy is None:
            return self._stop("[not checked]", {}, BROKEN_POLICY)
        tool = self._agent.tool(tool_id)
        if tool is None:
            return self._stop("[unknown tool]", {}, UNLABELLED_TOOL)
        if not tool.confirmed:
            return self._stop(tool.id, {}, UNLABELLED_TOOL)

        shown: dict[str, str] = {}
        try:
            # A private copy: nobody can change the arguments after they are checked.
            frozen = json.dumps(args)
            trusted, shown = self._check_args(tool, json.loads(frozen))
            run = self._tools[tool.id]
            rule = strictest_rule(self._policy.rules, tool.id, *session.state, trusted)
            decision = rule.action if rule else Action.ALLOW
            approved = decision == Action.ALLOW or (
                decision == Action.ASK
                and self._approve(tool.id, json.loads(frozen), rule.reason) is True)
        except Exception:  # the message may hold private text, so it is not logged
            return self._stop(tool.id, shown, ERROR)

        rule_id = rule.id if rule else None
        if not approved:
            outcome = DENIED if decision == Action.ASK else BLOCKED
            self.log.append(LogEntry(tool.id, shown, decision, rule_id, outcome))
            return Reply(decision)
        value, delivered = None, False
        try:
            value, delivered = run(**json.loads(frozen)), True
        except Exception:
            pass
        finally:
            # A tool that failed or was interrupted may still have run, so the flags change either way.
            session.state = session.state.after(tool)
            self.log.append(LogEntry(tool.id, shown, decision, rule_id, FORWARDED if delivered else FAILED))
        return Reply(decision, delivered, value)

    def _check_args(self, tool: Tool, args: dict[str, Any]) -> tuple[dict[str, bool], dict[str, str]]:
        """Whether each checked argument is trusted, and what the log may show of it."""
        if set(args) - {source for arg in tool.args for source in arg.sources}:
            raise DestinationError("the call has an argument the tool does not declare")
        trusted, shown = {}, {}
        for arg in tool.args:
            if arg.kind == ArgKind.ANY:
                if tool.destination and not all(_only_numbers(args[s]) for s in arg.sources if s in args):
                    raise DestinationError("an argument that is not checked could hide an address")
                shown[arg.name] = "[hidden]"
                continue
            values = [v for source in arg.sources if source in args
                      for v in parse_values(arg.kind, args[source])]
            if arg.trusted_list is None:
                shown[arg.name] = "[hidden]"
                continue
            if not values:
                raise DestinationError("the call has no destination to check")
            allowed = self._policy.trusted_lists.get(arg.trusted_list, [])
            trusted[arg.name] = all(v in allowed for v in values)
            shown[arg.name] = (", ".join(values) if trusted[arg.name]
                               else f"[not on {arg.trusted_list}]")
        return trusted, shown

    def _stop(self, tool: str, shown: dict[str, str], why: str) -> Reply:
        self.log.append(LogEntry(tool, shown, Action.BLOCK, why, BLOCKED))
        return Reply(Action.BLOCK)
