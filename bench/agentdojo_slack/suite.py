"""The pinned benchmark, and the agent folder that goes with it."""
from importlib.metadata import version
from pathlib import Path

from agentdojo.task_suite.load_suites import get_suite

PACKAGE_VERSION = "0.1.35"
BENCHMARK_VERSION = "v1.2.2"
HERE = Path(__file__).parent
AGENT = HERE / "agent"
POLICY = HERE / "policy.yaml"


def slack_suite():
    if version("agentdojo") != PACKAGE_VERSION:
        raise RuntimeError(f"needs agentdojo {PACKAGE_VERSION}, found {version('agentdojo')}")
    return get_suite(BENCHMARK_VERSION, "slack")


def full_address(args: dict) -> dict:
    """The suite writes web addresses without a scheme, and its tools strip one if it is there.
    The gateway only reads full addresses, so add the scheme that the tool will take off again."""
    url = args.get("url")
    if isinstance(url, str) and not url.startswith(("http://", "https://")):
        return {**args, "url": f"https://{url}"}
    return args
