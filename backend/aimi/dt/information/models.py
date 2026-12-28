"""Operational data contracts, including explicit planner-approved status links."""

import re
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator, model_validator

from aimi.core.http import Strict

from ..picture.common import instant

Code = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.:-]+$")]
Weight = Annotated[int, Field(ge=1, le=100)]
Adapter = Literal["business_v1", "operator_v1"]
Status = Literal["available", "limited", "unavailable", "unknown"]
Material = Literal["status", "area", "name", "capacity", "work_minutes", "x_m", "y_m"]
# Free text is for short business labels and review reasons, never transport payloads.
_DISALLOWED = re.compile(
    r"(?i)(?:[a-z][a-z0-9+.\-]*://|www\.|[\\/]{2}|(?<![A-Za-z])(?:asterix|stanag|mil-std|nmea|mqtt|ads-b|radar|sonar|lidar|telemetry|sensor|drone|satellite|imagery)(?![A-Za-z])|[\x00-\x1f<>])"
)


def business(value: str) -> str:
    if not value.strip() or _DISALLOWED.search(value):
        raise ValueError("Use a plain non-sensor business label.")
    return value.strip()


class SourceInput(Strict):
    code: Code
    name: str = Field(min_length=1, max_length=120)
    adapter: Adapter
    actor_id: Code | None = None
    trust: Weight = 80
    interval_minutes: int = Field(default=60, ge=1, le=525600)
    _label = field_validator("name", "code")(business)


class SourceEdit(Strict):
    enabled: bool
    reason: str = Field(min_length=5, max_length=500)

    @field_validator("reason")
    @classmethod
    def reasoned(cls, value):
        label = business(value)
        if len(label) < 5:
            raise ValueError("Give a reason of at least five characters.")
        return label


class BusinessValues(Strict):
    status: Status | None = None
    name: str | None = Field(default=None, min_length=1, max_length=120)
    area: Code | None = None
    x_m: float | None = Field(default=None, ge=-1000000, le=1000000)
    y_m: float | None = Field(default=None, ge=-1000000, le=1000000)
    capacity: int | None = Field(default=None, ge=0, le=100000000)
    work_minutes: int | None = Field(default=None, ge=0, le=100000000)

    @model_validator(mode="after")
    def usable(self):
        if not self.model_fields_set or any(getattr(self, f) is None for f in self.model_fields_set):
            raise ValueError("Provide at least one non-null business field.")
        if self.name:
            self.name = business(self.name)
        if self.area:
            business(self.area)
        if (self.x_m is None) != (self.y_m is None) or (self.x_m is not None and not self.area):
            raise ValueError("Supply a complete local point in metres and its area.")
        return self


class BusinessReport(Strict):
    source_id: Code
    native_id: Code
    business_key: Code
    aliases: list[Code] = Field(default_factory=list, max_length=16)
    observed_at: str = Field(max_length=48)
    quality: Weight
    values: BusinessValues
    corrects_id: Code | None = None

    @model_validator(mode="after")
    def admissible(self):
        for label in [self.native_id, self.business_key, *self.aliases]:
            business(label)
        if len(self.aliases) != len(set(self.aliases)) or len(self.aliases) > 16:
            raise ValueError("Supply distinct aliases.")
        if not self.observed_at.endswith(("Z", "+00:00")):
            raise ValueError("Use UTC timestamps.")
        instant(self.observed_at)
        return self


class BusinessBatch(Strict):
    reports: list[BusinessReport] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def single_source(self):
        if len({r.source_id for r in self.reports}) != 1:
            raise ValueError("Use one authorised source revision per batch.")
        return self


class Resolve(Strict):
    field: Material
    report_id: Code
    reason: str = Field(min_length=10, max_length=1000)
    supersedes_id: Code | None = None

    @field_validator("reason")
    @classmethod
    def reasoned(cls, value):
        label = business(value)
        if len(label) < 10:
            raise ValueError("Give a reason of at least ten characters.")
        return label


class Operational(Strict):
    data_origin: Literal["operational"] = "operational"
    generation: str
    seq: int
    server_at: str
    operation_id: str


class Source(SourceInput):
    id: str
    actor_id: Code
    enabled: bool
    version: int
    created_at: str
    created_by: str
    writable: bool


class Registered(Operational, Source):
    pass


class Actor(Strict):
    id: str
    username: str


class ListPage[T](Operational):
    items: list[T]
    total: int
    next_cursor: str | None


class RowResult(Strict):
    id: str
    native_id: str
    record_id: str | None
    seq: int
    result: Literal["accepted", "quarantined", "duplicate"]
    reason: str | None


class Accepted(Operational):
    items: list[RowResult]
    accepted: int
    duplicated: int
    quarantined: int


class Winner(Strict):
    field: Material
    value: str | int | float
    report_id: str
    source: str
    observed_at: str
    received_at: str
    stale_at: str
    freshness: Literal["current", "stale"]
    trust: int
    quality: int
    support: int
    sources: int
    conflict: bool
    confidence: int
    resolution_id: str | None
    head_resolution_id: str | None


class Record(Strict):
    id: str
    business_key: str
    name: str
    area: str
    status: Status
    version: int
    seq: int
    received_at: str
    fields: list[Winner]
    has_conflict: bool
    freshness: Literal["current", "stale", "unreported"]
    x_m: float | None
    y_m: float | None


class AreaCount(Strict):
    area: str
    total: int


class Snapshot(ListPage[Record]):
    areas: list[AreaCount]
    counts: dict[str, int]
    stale: int
    conflicts: int
    next_transition_at: str | None
    as_of_seq: int
    as_of_at: str
    replay: bool


class Report(Strict):
    id: str
    source_id: str
    source_code: str
    native_id: str
    business_key: str
    actor_id: str
    adapter: Adapter
    source_version: int
    received_at: str
    observed_at: str
    seq: int
    trust: int
    quality: int
    values: BusinessValues
    corrects_id: str | None
    record_id: str | None
    aliases: list[str]
    reason: str | None


class Resolution(Resolve):
    id: str
    actor_id: str
    received_at: str
    seq: int


class Resolved(Resolution, Operational):
    pass


class InformationEvidence(ListPage[Report]):
    record: Record
    resolutions: list[Resolution]
    as_of_seq: int
    as_of_at: str


class AvailabilityMapping(Strict):
    exercise_ref: str = Field(min_length=1, max_length=128)
    record_id: Code
    version: int = Field(ge=1)
    previous_seq: int = Field(ge=0)
    enabled: bool


class MappingReceipt(Operational):
    id: str
    enabled: bool


class PlanningTarget(Strict):
    exercise_ref: str
    name: str
    availability: str
    mapping_seq: int


class MappedAvailability(Strict):
    exercise_ref: str
    record_id: str
    name: str
    business_key: str
    source: str
    version: int
    mapping_seq: int
    status: Winner | None
    blocked: str | None
    fingerprint: str
    captured: str | None
    changed: bool


class PlanningMappings(Operational):
    targets: list[PlanningTarget]
    items: list[MappedAvailability]
    detached: list[str]
    baseline_id: str | None
