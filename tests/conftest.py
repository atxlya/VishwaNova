import json
import shutil
from pathlib import Path

import pytest
import yaml

from chainsentry.loader import load_agent
from chainsentry.optimiser import optimise
from chainsentry.paths import find_paths

ROOT = Path(__file__).resolve().parent.parent
EXAMPLE = ROOT / "examples" / "office_assistant"


@pytest.fixture(scope="session")
def expected():
    return json.loads((ROOT / "docs" / "expected_results.json").read_text())


@pytest.fixture(scope="session")
def agent():
    return load_agent(EXAMPLE)


@pytest.fixture(scope="session")
def paths(agent):
    return find_paths(agent)


@pytest.fixture(scope="session")
def result(agent, paths):
    return optimise(agent, paths)


@pytest.fixture
def edited(tmp_path):
    """Copy the example, apply edits to its data files, and load the copy."""

    def edit(**changes):
        folder = tmp_path / "agent"
        shutil.copytree(EXAMPLE, folder, dirs_exist_ok=True)
        for name, change in changes.items():
            file = folder / f"{name}.yaml"
            data = yaml.safe_load(file.read_text())
            change(data)
            file.write_text(yaml.safe_dump(data))
        return load_agent(folder)

    return edit
