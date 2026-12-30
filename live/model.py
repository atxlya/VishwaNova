"""What the agent needs from a model. Another provider only has to supply these two classes.

A conversation keeps its own history, in whatever form its provider wants it sent back.
"""
from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass(frozen=True)
class Proposal:
    """A tool call that the model asks for. Nothing has run yet."""
    id: str
    tool: str
    args: dict[str, Any]


@dataclass(frozen=True)
class Result:
    """What our code gives back for one proposal."""
    proposal: Proposal
    text: str
    ran: bool


@dataclass(frozen=True)
class Turn:
    proposals: list[Proposal]
    text: str
    raw: dict[str, Any] = field(default_factory=dict)  # exactly what the provider sent, for the record
    input_tokens: int | None = None  # the size of the request, if the provider says


class Conversation(Protocol):
    def next(self, results: list[Result]) -> Turn:
        """Send the results of the last proposals and get the next turn. It makes one request.
        If it raises, nothing was added to the history, so the same call can be made again."""

    def remember(self, results: list[Result], turn: Turn) -> None:
        """Put back a turn from a saved run, exactly as it came, to go on from there. It sends nothing."""


class Model(Protocol):
    name: str

    def open(self, system: str, tools: list[dict], task: str) -> Conversation: ...


class ModelError(Exception):
    """The model cannot answer, and asking again would not help."""


class Unavailable(ModelError):
    """A passing fault. Worth another try."""


class RateLimited(ModelError):
    """Over the limit per minute."""


class DailyLimit(ModelError):
    """Over the limit per day. Stop, and carry on tomorrow."""
