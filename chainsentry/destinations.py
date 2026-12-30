"""Read where a call is going, exactly. Anything ambiguous is refused, never guessed at.

Errors never repeat the value: an attacker can put private data in an address.
"""
import re
from urllib.parse import urlsplit

from .models import ArgKind

LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
HOST = re.compile(rf"{LABEL}(?:\.{LABEL})+")
MAILBOX = re.compile(r"[A-Za-z0-9._%+'-]+")
PRINTABLE = re.compile(r"[!-\[\]-~]+")  # visible ASCII, without the backslash


class DestinationError(ValueError):
    pass


def _host(text: str) -> str:
    host = text.lower()
    if not text.isascii() or not HOST.fullmatch(host):
        raise DestinationError("not a plain host name")
    return host


def _email(text: str) -> str:
    mailbox, at, domain = text.partition("@")
    if not at or not MAILBOX.fullmatch(mailbox):
        raise DestinationError("not a single plain email address")
    return f"{mailbox}@{_host(domain)}"


def _url_host(text: str) -> str:
    # Clients disagree about spaces, control characters and backslashes in a web address.
    if not PRINTABLE.fullmatch(text):
        raise DestinationError("the web address has characters that clients read differently")
    try:
        url = urlsplit(text)
        url.port  # raises if it is not a number
    except ValueError:
        raise DestinationError("not a readable web address") from None
    if url.scheme not in ("http", "https") or not url.hostname:
        raise DestinationError("not a full http or https address")
    return _host(url.hostname)


FROM_CALL = {ArgKind.TEXT: str, ArgKind.EMAIL: _email, ArgKind.WEB_HOST: _url_host}
FROM_LIST = {ArgKind.TEXT: str, ArgKind.EMAIL: _email, ArgKind.WEB_HOST: _host}


def parse_values(kind: ArgKind, value: object) -> list[str]:
    """Every destination in one call argument, which is a string or a list of strings."""
    values = value if isinstance(value, list) else [value]
    if not all(isinstance(v, str) for v in values):
        raise DestinationError("a destination must be text")
    return [FROM_CALL[kind](v) for v in values]


def parse_entry(kind: ArgKind, entry: str) -> str:
    """One entry of a trusted list: a whole address or host. Wildcards are refused."""
    return FROM_LIST[kind](entry)
