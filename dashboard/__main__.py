"""python -m dashboard: start the dashboard and open it in the browser. Works offline."""
import argparse
import sys
import threading
import webbrowser
from pathlib import Path

import uvicorn

from chainsentry.loader import AgentError
from replay.runner import ReplayError

from .api import create_app

EXAMPLE = Path(__file__).resolve().parent.parent / "examples" / "office_assistant"
VARIANTS = sorted(f.parent for f in EXAMPLE.parent.glob("*/variant.yaml"))


def main() -> int:
    parser = argparse.ArgumentParser(prog="dashboard", description=__doc__)
    parser.add_argument("agent", nargs="?", default=EXAMPLE, help="agent folder, with a replay.yaml")
    parser.add_argument("--workspace", default=".chainsentry", help="folder where imported agents are kept")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--pause", type=float, default=1.5, help="seconds to wait after each live call")
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    options = parser.parse_args()
    try:
        app = create_app(options.agent, options.pause, options.workspace,
                         VARIANTS if options.agent == EXAMPLE else [])
    except (AgentError, ReplayError) as error:
        print(error, file=sys.stderr)
        return 2
    url = f"http://127.0.0.1:{options.port}"
    print(f"ChainSentry dashboard: {url}  (Ctrl+C to stop)")
    if not options.no_open:
        threading.Timer(1, webbrowser.open, [url]).start()
    uvicorn.run(app, host="127.0.0.1", port=options.port, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
