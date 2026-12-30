"""Stay under the free limits. Every request is counted in one file, before it is sent, so the
dashboard and the test runs share the count and a restart does not forget it."""
import fcntl
import json
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .model import DailyLimit
from .settings import Settings, SetupError, main_folder

PACIFIC = ZoneInfo("America/Los_Angeles")  # Google's day starts at midnight there
MINUTE = 61.0  # a second more, for clocks that disagree

Told = Callable[[float], None]  # how many seconds we are about to wait


class Cancelled(Exception):
    """Whoever wanted this run has gone, so send nothing more."""


def usage_file() -> Path:
    return main_folder() / ".chainsentry" / "live" / "requests.json"


class Limiter:
    def __init__(self, settings: Settings, file: Path | None = None, now: Callable[[], float] = time.time,
                 sleep: Callable[[float], None] = time.sleep):
        if settings.requests_per_minute is None or settings.requests_per_day is None:
            raise SetupError("Set requests_per_minute and requests_per_day in live/settings.yaml first. "
                             "AI Studio shows both.")
        self._minute, self._day = settings.requests_per_minute - 1, settings.requests_per_day - 1
        self._model, self._file = settings.model, file or usage_file()
        self._now, self._sleep = now, sleep

    def used_today(self) -> int:
        with self._usage() as used:
            return self._today(used)

    def left_today(self) -> int:
        return max(0, self._day - self.used_today())

    def take(self, told: Told | None = None, cancelled: threading.Event | None = None) -> None:
        """Wait for a free place and count one request. Raises DailyLimit if today has none left."""
        while True:
            with self._usage() as used:
                if used["full"] == self._date() or self._today(used) >= self._day:
                    raise DailyLimit(f"Today's limit for {self._model} is used up. {self._reset()}")
                recent = [t for t in used["sent"] if t > self._now() - MINUTE]
                if len(recent) < self._minute:
                    used["sent"].append(self._now())
                    return
                wait = recent[-self._minute] + MINUTE - self._now()
            self.wait(wait, told, cancelled)

    def wait(self, seconds: float, told: Told | None = None, cancelled: threading.Event | None = None) -> None:
        if told:
            told(seconds)
        end = self._now() + seconds
        while (left := end - self._now()) > 0:
            if cancelled and cancelled.is_set():
                raise Cancelled
            self._sleep(min(left, 1.0))

    def day_is_over(self) -> None:
        """Google says so, whatever our own count is. Other programs may share the limit."""
        with self._usage() as used:
            used["full"] = self._date()

    def _date(self) -> str:
        return datetime.fromtimestamp(self._now(), PACIFIC).date().isoformat()

    def _today(self, used: dict) -> int:
        midnight = datetime.fromtimestamp(self._now(), PACIFIC).replace(hour=0, minute=0, second=0, microsecond=0)
        return sum(t >= midnight.timestamp() for t in used["sent"])

    def _reset(self) -> str:
        now = datetime.fromtimestamp(self._now(), PACIFIC)
        midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        return f"It starts again at {midnight.astimezone():%H:%M on %d %B}."

    @contextmanager
    def _usage(self) -> Iterator[dict]:
        """This model's count, locked against every other program that uses it."""
        self._file.parent.mkdir(parents=True, exist_ok=True)
        with self._file.open("a+") as file:
            fcntl.flock(file, fcntl.LOCK_EX)
            file.seek(0)
            everything = json.loads(file.read() or "{}")
            used = everything.setdefault(self._model, {"sent": [], "full": None})
            before = json.dumps(everything)
            yield used
            used["sent"] = [t for t in used["sent"] if t > self._now() - 2 * 86400]
            if (after := json.dumps(everything)) != before:
                file.seek(0)
                file.truncate()
                file.write(after)
