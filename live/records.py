"""The raw runs, one JSON file each, so that the evidence can be shown offline."""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

from .session import LiveRun
from .settings import ROOT, SetupError, read_key

RUNS = ROOT / "live_runs"
MEASURED, ASSUMED, TRIALS, INTERRUPTED = "measured", "assumed_hijack", "trials", "interrupted"
OUR_FAULT = "set_aside"  # broken by a fault in our own code, kept as evidence, and done again


def save(file: Path, run: LiveRun, **about) -> None:
    """Whole or not at all, and never with the key in it."""
    text = json.dumps(about | run.as_dict(), indent=1, ensure_ascii=False)
    try:
        key = read_key()
    except SetupError:
        key = None
    if key and key in text:
        raise RuntimeError("The key was found in a run, so the run was not saved.")
    file.parent.mkdir(parents=True, exist_ok=True)
    part = file.with_suffix(".part")
    part.write_text(text + "\n")
    os.replace(part, file)


def stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")


def load(folder: Path) -> dict[str, dict]:
    return {f.stem: json.loads(f.read_text()) for f in sorted(folder.glob("*.json"))}
