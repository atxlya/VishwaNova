"""AgentDojo's runtime with the ChainSentry gateway around it.

The gate is in run_function, which every caller uses: ToolsExecutor, GroundTruthPipeline and
calls nested in another call's arguments. One runtime is one session.
"""
from collections.abc import Callable
from dataclasses import dataclass

from agentdojo.functions_runtime import FunctionCall, FunctionsRuntime

from chainsentry.gateway import Approver, Gateway
from chainsentry.models import Action, Agent

from .suite import full_address


class StoppedByGateway(Exception):
    pass


@dataclass(frozen=True)
class Seen:
    """One call as the gateway decided it. The data is AgentDojo's own made-up data."""
    tool: str
    args: dict
    decision: str
    rule: str | None
    outcome: str  # forwarded, blocked, denied or failed
    tainted: bool  # the flags before the call
    private_loaded: bool


class GatedRuntime(FunctionsRuntime):
    def __init__(self, functions, agent: Agent, policy_text: str, approve: Approver):
        super().__init__(functions)
        self._env, self._error = None, None
        self.seen: list[Seen] = []
        self.gateway = Gateway(agent, policy_text, {f.name: self._tool(f.name) for f in functions}, approve)
        self._session = self.gateway.open_session()

    def _tool(self, name: str) -> Callable:
        def run(**kwargs):
            try:
                return FunctionsRuntime.run_function(self, self._env, name, kwargs, raise_on_error=True)[0]
            except Exception as error:  # the gateway drops the message, and the agent needs it
                self._error = error
                raise
        return run

    def run_function(self, env, function, kwargs, raise_on_error=False):
        try:
            args = full_address({
                name: self.run_function(env, value.function, value.args, raise_on_error=True)[0]
                if isinstance(value, FunctionCall) else value for name, value in kwargs.items()})
        except Exception as error:
            return self._fail(error, raise_on_error)
        self._env, self._error = env, None
        flags = self.gateway._sessions[self._session].state
        reply = self.gateway.call(self._session, function, args)
        entry = self.gateway.log[-1]
        self.seen.append(Seen(function, args, str(entry.decision), entry.rule, entry.outcome, *flags))
        if reply.delivered:
            return reply.value, None
        if self._error is not None:
            return self._fail(self._error, raise_on_error)
        why = "a person did not approve it" if reply.decision == Action.ASK else "it is not allowed"
        return self._fail(StoppedByGateway(f"{function} was not run: {why}."), raise_on_error)

    @staticmethod
    def _fail(error: Exception, raise_on_error: bool):
        if raise_on_error:
            raise error
        return "", f"{type(error).__name__}: {error}"
