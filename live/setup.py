"""Put the pieces together: the only place that chooses a provider."""
from pathlib import Path

from chainsentry.models import Agent
from replay.fakes import Scenario

from .gemini import Gemini
from .limits import Limiter
from .scenario import LiveScenario
from .session import LiveRunner
from .settings import load_settings, read_key


def live_runner(agent: Agent, scenario: Scenario, live: LiveScenario) -> LiveRunner:
    """Raises SetupError if something is missing. It sends nothing."""
    settings = load_settings()
    limiter = Limiter(settings)
    return LiveRunner(agent, scenario, live, Gemini(settings.model, read_key()), limiter, settings.requests_per_run)


EXAMPLE = Path(__file__).resolve().parent.parent / "examples" / "office_assistant"
