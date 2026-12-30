"""Read an agent's tools from MCP tool definitions: a JSON file, or a server on this computer.

Everything in a definition was written by whoever wrote the tool. It is data to show and to
search for risk, never an instruction, and nothing here decides that a tool is safe.
"""
import asyncio
import json
import re
import unicodedata
from enum import StrEnum
from typing import Any
from urllib.parse import urlsplit

from .models import ArgKind, Data

MAX_TOOLS = 200
MAX_ARGS = 100
MAX_TEXT = 2000
MAX_JSON = 2_000_000
SECONDS = 15
TOOL_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_./-]{0,127}")
HINTS = {"readOnlyHint": "read_only", "destructiveHint": "destructive", "openWorldHint": "open_world"}
LOCAL = {"localhost", "127.0.0.1", "::1"}


class DefinitionError(ValueError):
    """The definitions cannot be read. The message is safe to show."""


class Holds(StrEnum):
    TEXT = "text"      # a string or a list of strings
    PLAIN = "plain"    # a number or true/false: cannot hold an address
    OPAQUE = "opaque"  # anything else: could hide an address


class DefinedArg(Data):
    name: str
    holds: Holds
    destination: ArgKind | None = None  # what kind of destination it looks like, if any


class ToolDefinition(Data):
    name: str
    server: str
    description: str
    args: list[DefinedArg] = []
    hints: dict[str, bool] = {}  # what the server says about itself: not proof


EMAIL_WORDS = {"to", "cc", "bcc", "recipient", "email", "mailto"}
WEB_WORDS = {"url", "uri", "link", "href", "webhook"}
PLACE_WORDS = {"channel", "phone", "room", "address", "destination", "target", "host", "domain", "endpoint"}
EMAIL_FORMATS, WEB_FORMATS = {"email", "idn-email"}, {"uri", "url", "iri"}


def words(text: str) -> list[str]:
    """Lower-case words of a name or a sentence, roughly in the singular."""
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    found = re.findall(r"[a-z0-9]+", text.lower())
    return [w[:-3] + "y" if len(w) > 4 and w.endswith("ies")
            else w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in found]


def clean(text: object) -> str:
    """Plain visible text: no control, invisible or direction-changing characters."""
    if not isinstance(text, str):
        return ""
    text = " ".join(unicodedata.normalize("NFKC", text[:MAX_TEXT * 4]).split())
    text = "".join(c for c in text if not unicodedata.category(c).startswith("C"))
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT] + "…"


def parse_definitions(text: str, server: str = "file") -> list[ToolDefinition]:
    """A list of tools, a tools/list result, or the whole JSON-RPC reply that holds one."""
    if len(text) > MAX_JSON:
        raise DefinitionError("The file is too large.")
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        raise DefinitionError("This is not valid JSON.") from None
    for key in ("result", "tools"):
        if isinstance(data, dict) and key in data:
            data = data[key]
    if not isinstance(data, list) or not data:
        raise DefinitionError('No tools found. The file needs a list of MCP tools, or {"tools": [...]}.')
    return _definitions(data, server)


def _definitions(raw: list[Any], server: str) -> list[ToolDefinition]:
    if len(raw) > MAX_TOOLS:
        raise DefinitionError(f"There are more than {MAX_TOOLS} tools.")
    tools = [_definition(item, server) for item in raw]
    names = [t.name for t in tools]
    if repeated := sorted({n for n in names if names.count(n) > 1}):
        raise DefinitionError(f"Two tools have the same name: {', '.join(repeated)}.")
    return tools


def _definition(raw: Any, server: str) -> ToolDefinition:
    name = raw.get("name") if isinstance(raw, dict) else None
    if not isinstance(name, str) or not TOOL_NAME.fullmatch(name):
        raise DefinitionError("Every tool needs a name made of letters, digits and _ - . /")
    schema = raw.get("inputSchema", raw.get("input_schema")) or {}
    properties = schema.get("properties") or {} if isinstance(schema, dict) else None
    if not isinstance(properties, dict) or len(properties) > MAX_ARGS:
        raise DefinitionError(f"The input schema of {name} cannot be read.")
    annotations = raw.get("annotations")
    annotations = annotations if isinstance(annotations, dict) else {}
    return ToolDefinition(
        name=name, server=server, description=clean(raw.get("description") or raw.get("title")),
        args=[_arg(name, arg, about) for arg, about in properties.items()],
        hints={ours: annotations[theirs] for theirs, ours in HINTS.items()
               if isinstance(annotations.get(theirs), bool)})


def _arg(tool: str, name: str, schema: Any) -> DefinedArg:
    if clean(name) != name or not 0 < len(name) <= 128:
        raise DefinitionError(f"{tool} has an argument with an unreadable name.")
    holds = _holds(schema)
    return DefinedArg(name=name, holds=holds,
                      destination=_destination(name, schema) if holds == Holds.TEXT else None)


def _holds(schema: Any) -> Holds:
    if not isinstance(schema, dict):
        return Holds.OPAQUE
    options = schema.get("anyOf") or schema.get("oneOf")
    if isinstance(options, list):
        kinds = {_holds(o) for o in options if not (isinstance(o, dict) and o.get("type") == "null")}
        return kinds.pop() if len(kinds) == 1 else Holds.OPAQUE
    kind = schema.get("type")
    if isinstance(kind, list):
        named = [k for k in kind if k != "null"]
        kind = named[0] if len(named) == 1 else None
    if kind == "string":
        return Holds.TEXT
    if kind == "array":
        return _holds(schema.get("items"))
    return Holds.PLAIN if kind in ("number", "integer", "boolean") else Holds.OPAQUE


def _destination(name: str, schema: dict) -> ArgKind | None:
    found, items = set(words(name)), schema.get("items")
    formats = {s.get("format") for s in (schema, items) if isinstance(s, dict)
               and isinstance(s.get("format"), str)}
    if found & WEB_WORDS or formats & WEB_FORMATS:
        return ArgKind.WEB_HOST
    if found & EMAIL_WORDS or formats & EMAIL_FORMATS:
        return ArgKind.EMAIL
    return ArgKind.TEXT if found & PLACE_WORDS else None


# A running server

def from_server(url: str) -> list[ToolDefinition]:
    """Ask a running MCP server on this computer for its list of tools. No tool is called.

    Only a web address is accepted: starting a server from a command would let whoever fills
    in the form run any program.
    """
    try:
        parts = urlsplit(url)
        local = parts.scheme in ("http", "https") and parts.hostname in LOCAL
    except ValueError:
        local = False
    if not local:
        raise DefinitionError("Only a server on this computer can be read, such as http://localhost:8000/mcp")
    try:
        from mcp import Client
    except ImportError:
        raise DefinitionError('Reading a live server needs the MCP SDK: pip install -e ".[mcp]"') from None

    async def ask() -> list[dict]:
        raw, cursor = [], None
        async with Client(url, read_timeout_seconds=SECONDS) as client:
            while True:
                page = await client.list_tools(cursor=cursor)
                raw.extend(t.model_dump(by_alias=True, mode="json", exclude_none=True) for t in page.tools)
                cursor = page.next_cursor
                if cursor is None or len(raw) > MAX_TOOLS:
                    return raw

    try:
        raw = asyncio.run(asyncio.wait_for(ask(), SECONDS))
    except Exception:  # the SDK can wrap a refused connection in a group of errors
        raise DefinitionError("No MCP server answered at that address. Check that it is running.") from None
    if not raw:
        raise DefinitionError("The server answered, but it has no tools.")
    return _definitions(raw, f"{parts.hostname}:{parts.port}" if parts.port else str(parts.hostname))
