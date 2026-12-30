"""Settings, and where the key and the request count are kept."""
from pathlib import Path

import yaml
from pydantic import Field

from chainsentry.models import Data

ROOT = Path(__file__).resolve().parent.parent
KEY = "GEMINI_API_KEY"


class SetupError(ValueError):
    """The live agent cannot start. The message says what a person must do."""


class Settings(Data):
    model: str
    requests_per_minute: int | None = Field(default=None, ge=2)
    tokens_per_minute: int | None = Field(default=None, ge=1)
    requests_per_day: int | None = Field(default=None, ge=2)
    use_percent: int = Field(default=80, ge=1, le=100)
    requests_per_run: int = Field(ge=1, le=50)

    def share(self, limit: int) -> int:
        """The part of a limit that we allow ourselves."""
        return max(1, limit * self.use_percent // 100)


def load_settings() -> Settings:
    return Settings.model_validate(yaml.safe_load((Path(__file__).parent / "settings.yaml").read_text()))


def main_folder(root: Path = ROOT) -> Path:
    """The main checkout, even from a separate git worktree. The key and the count live there."""
    pointer = root / ".git"
    if pointer.is_file():
        git_dir = (root / pointer.read_text().removeprefix("gitdir:").strip()).resolve()
        if git_dir.parent.name == "worktrees":
            return git_dir.parent.parent.parent
    return root


def read_key(folder: Path | None = None) -> str:
    file = (folder or main_folder()) / ".env"
    for line in file.read_text().splitlines() if file.exists() else []:
        name, _, value = line.strip().removeprefix("export ").partition("=")
        if name.strip() == KEY and (value := value.strip().strip("\"'")):
            return value
    raise SetupError(f"There is no {KEY} in the .env file of the main chainsentry folder.")
