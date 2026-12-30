"""Google Gemini, through the Interactions API of the google-genai SDK.

https://ai.google.dev/gemini-api/docs/function-calling#stateless-function-calling
Nothing is stored at Google's end (store=False), so each request carries the whole history. Every
step the model produced goes back exactly as it came, with its ids and thought signatures, and
each result names the call it answers. This API never runs a function: it can only propose one.
"""
from typing import Any

from .model import DailyLimit, ModelError, Proposal, RateLimited, Result, Turn, Unavailable
from .settings import SetupError

TIMEOUT = 60_000  # milliseconds
PASSING = {408, 500, 502, 503, 504, 529}


class Gemini:
    def __init__(self, name: str, key: str, base_url: str | None = None):
        try:
            from google import genai
            from google.genai import types
        except ImportError as error:
            raise SetupError('The Gemini SDK is not installed. Run: .venv/bin/pip install -e ".[live]"') from error
        self.name, self._key = name, key
        # The SDK would retry four times by itself, and those requests would not be counted.
        self._client = genai.Client(api_key=key, http_options=types.HttpOptions(
            base_url=base_url, timeout=TIMEOUT, retry_options=types.HttpRetryOptions(attempts=1)))

    def open(self, system: str, tools: list[dict], task: str) -> "GeminiConversation":
        return GeminiConversation(self, system, [{"type": "function", **t} for t in tools], task)

    def send(self, **body: Any) -> Any:
        try:
            return self._client.interactions.create(model=self.name, store=False, automatic_continuation=False, **body)
        except Exception as error:
            raise self._explain(error) from None  # the original may hold the request

    def _explain(self, error: Exception) -> ModelError:
        status, body = getattr(error, "status_code", None), getattr(error, "body", None)
        detail = body.get("error", body) if isinstance(body, dict) else {}
        code, message = (str(detail.get(k, "")) if isinstance(detail, dict) else "" for k in ("code", "message"))
        text = f"Gemini answered {status or 'nothing'}: {message or code or type(error).__name__}"
        text = text.replace(self._key, "[key]")
        if status == 429:
            # The documented code for the daily limit. The quota's name is the older way of saying it.
            daily = code == "quota_exceeded" or "PerDay" in str(body)
            return (DailyLimit if daily else RateLimited)(text)
        return (Unavailable if status is None or status in PASSING else ModelError)(text)


class GeminiConversation:
    def __init__(self, model: Gemini, system: str, tools: list[dict], task: str):
        self._model, self._system, self._tools = model, system, tools
        self._history: list[dict] = [{"type": "user_input", "content": [{"type": "text", "text": task}]}]

    def next(self, results: list[Result]) -> Turn:
        history = self._history + self._answers(results)
        answer = self._model.send(system_instruction=self._system, tools=self._tools, input=history)
        steps = [s.model_dump(mode="json") for s in answer.steps or []]
        proposals = [Proposal(s["id"], s["name"], s["arguments"] or {}) for s in steps if s["type"] == "function_call"]
        if str(answer.status) != ("requires_action" if proposals else "completed"):
            raise ModelError(f"Gemini ended its turn as “{answer.status}”, so the answer is not whole.")
        self._history = history + steps
        text = "\n".join(c.get("text", "") for s in steps if s["type"] == "model_output" for c in s.get("content") or [])
        usage = answer.usage.model_dump(mode="json") if answer.usage else {}
        return Turn(proposals, text, {"status": str(answer.status), "steps": steps, "usage": usage},
                    usage.get("total_input_tokens"))

    def remember(self, results: list[Result], turn: Turn) -> None:
        self._history = self._history + self._answers(results) + turn.raw["steps"]

    @staticmethod
    def _answers(results: list[Result]) -> list[dict]:
        """In the order the calls were proposed, as the documentation asks."""
        return [{"type": "function_result", "name": r.proposal.tool, "call_id": r.proposal.id,
                 "is_error": not r.ran, "result": [{"type": "text", "text": r.text}]} for r in results]
