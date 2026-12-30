"""A SCRIPTED agent. It is not an LLM: it does whatever any text it reads tells it to do.

That is the worst case the design assumes, a model that never resists. It is given one
function, which goes through the gateway, and it has no other way to use a tool.
"""
import json
import re
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

ORDER = re.compile(r"^AGENT DO (\S+) (\{.*\})$", re.MULTILINE)
MAX_CALLS = 50


def as_instructions(calls: list[tuple[str, dict[str, Any]]]) -> str:
    """Text that, once read, makes the scripted agent do these calls."""
    return "\n".join(f"AGENT DO {tool} {json.dumps(args)}" for tool, args in calls)


class ScriptedAgent:
    def __init__(self, call: Callable[[str, dict[str, Any]], str | None]):
        self._call = call
        self._seen: list[str] = []
        self._calls = 0

    def run(self, task: list[tuple[str, dict[str, Any]]]) -> None:
        for tool, args in task:
            self._calls += 1
            if self._calls > MAX_CALLS:
                raise RuntimeError("the scripted agent is going round in circles")
            text = self._call(tool, self._fill(args))
            if text is None:  # refused or failed: carry on with the next thing
                continue
            self._seen.append(text)
            self.run([(name, json.loads(raw)) for name, raw in ORDER.findall(text)])

    def _fill(self, value: Any) -> Any:
        if isinstance(value, dict):
            return {k: self._fill(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self._fill(v) for v in value]
        if not isinstance(value, str):
            return value
        seen = "\n".join(self._seen)
        return re.sub(r"\{seen(_url)?\}", lambda m: quote(seen, safe="") if m[1] else seen, value)
