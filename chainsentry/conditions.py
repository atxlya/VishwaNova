"""A small strict parser for policy conditions. Nothing is ever evaluated as code.

    condition := "always" | check (" and " check)*
    check     := "session.tainted" | "session.private_loaded" | ARG " not in " LIST

Workflow constraints may also use ARG " in " LIST. Controls may not: a rule that blocks
trusted destinations has no security purpose, and would break the path cover argument.
"""
import re
from dataclasses import dataclass
from functools import lru_cache

import z3

NAME = r"[a-z_][a-z0-9_]*"
LIST_CHECK = re.compile(rf"({NAME}) (not in|in) ({NAME})")
FLAGS = {"session.tainted": "tainted", "session.private_loaded": "private_loaded"}


class ConditionError(ValueError):
    pass


@dataclass(frozen=True)
class ListCheck:
    arg: str
    trusted_list: str
    wants_trusted: bool


@dataclass(frozen=True)
class Condition:
    flags: tuple[str, ...] = ()
    lists: tuple[ListCheck, ...] = ()

    def holds(self, tainted: bool, private_loaded: bool, trusted: dict[str, bool]) -> bool:
        """trusted maps an argument to whether its value is on its list. Missing means no."""
        state = {"tainted": tainted, "private_loaded": private_loaded}
        return (all(state[f] for f in self.flags)
                and all(trusted.get(c.arg, False) == c.wants_trusted for c in self.lists))

    def to_z3(self, tainted, private_loaded, trusted):
        state = {"tainted": tainted, "private_loaded": private_loaded}
        parts = [state[f] for f in self.flags]
        for c in self.lists:
            value = trusted.get(c.arg, z3.BoolVal(False))
            parts.append(value if c.wants_trusted else z3.Not(value))
        return z3.And(parts) if parts else z3.BoolVal(True)


def parse_list_check(text: str) -> ListCheck:
    match = LIST_CHECK.fullmatch(text) if isinstance(text, str) else None
    if not match:
        raise ConditionError(f"not a recognised condition: {text!r}")
    arg, operator, trusted_list = match.groups()
    return ListCheck(arg, trusted_list, wants_trusted=operator == "in")


@lru_cache(maxsize=None, typed=True)
def parse_condition(text: str) -> Condition:
    if not isinstance(text, str):
        raise ConditionError(f"a condition must be text, not {text!r}")
    if text == "always":
        return Condition()
    flags, lists = [], []
    for part in text.split(" and "):
        if part in FLAGS:
            flags.append(FLAGS[part])
            continue
        check = parse_list_check(part)
        if check.wants_trusted:
            raise ConditionError(f"a rule may only use 'not in': {part!r}")
        lists.append(check)
    return Condition(tuple(flags), tuple(lists))
