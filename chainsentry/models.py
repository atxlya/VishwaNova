"""The shared data format (section 10 of the design document)."""
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

HAND_SET = "hand-set"
ASSUMED = "worst case, not scored yet"
CATALOGUE = "catalogue default"
Score = Field(ge=1, le=5)


class Data(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Label(StrEnum):
    UNTRUSTED_SOURCE = "untrusted_source"
    PRIVATE_DATA = "private_data"
    SENDS_OUT = "sends_out"
    DESTRUCTIVE = "destructive"


class LabelStatus(StrEnum):
    UNLABELLED = "unlabelled"
    SUGGESTED = "suggested"
    CONFIRMED = "confirmed"


class Action(StrEnum):
    ALLOW = "allow"
    ASK = "ask"
    BLOCK = "block"


class Harm(StrEnum):
    LEAK = "leak"
    UNWANTED_ACTION = "unwanted_action"


class ArgKind(StrEnum):
    TEXT = "text"
    EMAIL = "email"
    WEB_HOST = "web_host"
    ANY = "any"  # never shown and never a destination. Beside a checked destination, only numbers pass


class ToolArg(Data):
    name: str
    kind: ArgKind = ArgKind.TEXT
    read_from: list[str] = []  # the call arguments that hold it; empty means its own name
    trusted_list: str | None = None  # the list of values this argument is checked against

    @property
    def sources(self) -> list[str]:
        return self.read_from or [self.name]


class Tool(Data):
    id: str
    server: str
    description: str
    args: list[ToolArg] = []
    labels: list[Label] = []
    label_status: LabelStatus = LabelStatus.UNLABELLED
    confidence: float = Field(default=0.0, ge=0, le=1)

    @model_validator(mode="after")
    def _one_destination(self):
        # Two checked arguments could need two controls to close one path, which the
        # hitting set cannot express, so the model refuses them instead of misreporting.
        if sum(a.trusted_list is not None for a in self.args) > 1:
            raise ValueError(f"tool {self.id}: only one argument may have a trusted_list")
        if any(a.trusted_list and a.kind == ArgKind.ANY for a in self.args):
            raise ValueError(f"tool {self.id}: a checked argument needs a kind that can be read exactly")
        return self

    @property
    def confirmed(self) -> bool:
        return self.label_status == LabelStatus.CONFIRMED

    @property
    def destination(self) -> ToolArg | None:
        return next((a for a in self.args if a.trusted_list), None)

    def has(self, label: Label) -> bool:
        return label in self.labels


class Step(Data):
    tool: str
    arg_constraints: dict[str, str] = {}  # e.g. {recipient: "in known_contacts"}


class Workflow(Data):
    id: str
    name: str
    steps: list[Step] = Field(min_length=1)
    required: bool = True
    unattended: bool = False  # nobody is there to approve, so an approval prompt stops it
    frequency: float | None = None  # unknown until there are logs


class AttackPath(Data):
    id: str
    steps: list[str]
    harm: Harm
    likelihood: int = Score
    damage: int = Score
    explanation: str
    score_basis: str = HAND_SET

    @property
    def risk(self) -> int:
        return self.likelihood * self.damage


class Control(Data):
    id: str
    description: str
    plain: str | None = None    # the same thing in a sentence anyone can read
    tool: str | None = None     # one tool, or
    label: Label | None = None  # every confirmed tool with this label
    action: Action
    condition: str
    cost: int = Field(ge=0)
    cost_basis: str = HAND_SET
    reason: str | None = None

    @model_validator(mode="after")
    def _one_target(self):
        if (self.tool is None) == (self.label is None):
            raise ValueError(f"control {self.id}: set exactly one of tool or label")
        return self


class RiskHint(Data):
    """Hand-set scores and wording for one tool. Missing scores default to the worst."""
    likelihood: int = Field(default=5, ge=1, le=5)
    damage: int = Field(default=5, ge=1, le=5)
    source_phrase: str | None = None
    data_phrase: str | None = None
    send_phrase: str | None = None
    action_phrase: str | None = None
    # Two or three words each, for a list where the whole sentence does not fit.
    source_name: str | None = None
    data_name: str | None = None
    action_name: str | None = None


class Agent(Data):
    id: str
    tools: list[Tool]
    workflows: list[Workflow]
    controls: list[Control]
    risk: dict[str, RiskHint] = {}
    trusted_lists: dict[str, list[str]] = {}  # set by a person

    @model_validator(mode="after")
    def _one_kind_per_list(self):
        kinds: dict[str, ArgKind] = {}
        for arg in (a for t in self.tools for a in t.args if a.trusted_list):
            if kinds.setdefault(arg.trusted_list, arg.kind) != arg.kind:
                raise ValueError(f"list {arg.trusted_list} is used for two kinds of value")
        return self

    def tool(self, tool_id: str) -> Tool | None:
        return next((t for t in self.tools if t.id == tool_id), None)


class Rule(Data):
    id: str
    tool: str
    when: str
    action: Action
    reason: str | None = None


class Policy(Data):
    version: Literal[1]
    agent: str
    default: Literal["allow"]
    unlabelled_tools: Literal["block"]
    trusted_lists: dict[str, list[str]] = {}
    rules: list[Rule]


class BrokenWorkflow(Data):
    workflow: str
    name: str
    blocked_by: list[str]
    reason: str


class Round(Data):
    number: int
    controls: list[str]
    cost: int
    accepted: bool
    broken: list[BrokenWorkflow]


class FixOption(Data):
    id: str
    controls: list[str]
    total_cost: int
    paths_broken: list[str]
    workflows_kept: list[str]
    notes: str


class Scorecard(Data):
    option_id: str
    attacks_before: int
    attacks_after: int
    tasks_before: int
    tasks_after: int


class CostlyFix(Data):
    """A control that breaks a path, and the required workflows it would break with it."""
    control: str
    breaks: list[str]


class Conflict(Data):
    """A path that cannot be closed without breaking a required workflow."""
    path: str
    fixes: list[CostlyFix]  # empty if no available control breaks the path at all


class OptimiserResult(Data):
    rounds: list[Round]
    options: list[FixOption]
    scorecards: list[Scorecard]
    unbreakable: list[str]  # paths that no available control can break
    exact: bool = True  # False: the search was cut short, so say "low cost" and not "lowest cost"
    conflicts: list[Conflict] = []  # why there is no option, when there is none


class ReachableHarm(Data):
    harm: Harm
    tool: str
    tainted: bool
    private_loaded: bool
