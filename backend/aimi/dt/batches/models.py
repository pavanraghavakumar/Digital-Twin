"""Versioned wire contracts for paired, synthetic readiness studies."""

from typing import Annotated, Literal

from pydantic import Field

from aimi.core.http import Strict

from ..simulation.models import Conditions, Meta, Name, Text

Count = Annotated[int, Field(ge=1, le=2000)]
Seed = Annotated[int, Field(ge=0, le=9_007_199_254_740_991)]


class Change(Strict):
    kind: Literal["duration", "headcount"]
    code: Name | None = None
    minutes: int | None = None
    people: int | None = None


class CaseInput(Strict):
    name: Name
    changes: list[Change] = Field(min_length=1, max_length=32)


class FixedSet(Strict):
    name: Name
    cases: list[CaseInput] = Field(min_length=1, max_length=2000)


class Parameter(Strict):
    kind: Literal["duration", "headcount"]
    code: Name | None = None
    unit: Literal["min", "people"]
    distribution: Literal["fixed", "discrete", "uniform"]
    value: int | None = None
    low: float | None = None
    high: float | None = None
    values: list[int] | None = Field(default=None, max_length=256)
    weights: list[float] | None = Field(default=None, max_length=256)


class SampleInput(Strict):
    name: Name
    count: Count
    seed: Seed
    ranges: list[Parameter] = Field(min_length=1, max_length=32)
    generator_version: Literal["paired-1"] = "paired-1"


class Case(CaseInput):
    id: str
    case_no: int
    sample_id: str


class CaseSet(Strict):
    id: str
    name: str
    version: int
    method: Literal["fixed", "seeded"]
    seed: int | None
    count: int
    generator_version: str | None
    input_sha256: str
    frozen_at: str | None
    ranges: list[Parameter]
    draw_order: list[str]
    rounding: str
    cases: list[Case]


class SetDetail(CaseSet, Meta):
    pass


class BatchInput(Conditions):
    case_set_id: Name
    option_version_ids: list[Name] = Field(min_length=1, max_length=8)


class Cancel(Strict):
    reason: Text


class Counts(Strict):
    total: int
    pending: int
    evaluated: int
    complete: int
    incomplete: int
    failed: int
    cancelled: int
    missing: int
    met: int


class Batch(Counts, Meta):
    id: str
    version: int
    case_set_id: str
    baseline_id: str
    objective_id: str
    horizon_xt: str
    option_version_ids: list[str]
    finished: bool
    created_at: str
    cancelled_at: str | None


class Attempt(Strict):
    id: str
    version: int
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]
    retry_of_run_id: str | None
    error_code: str | None
    input_sha256: str
    result_sha256: str | None


class Cell(Strict):
    case_id: str
    case_no: int
    name: str
    sample_id: str
    changes: list[Change]
    option_version_id: str
    run_id: str
    version: int
    status: str
    objective_met: bool | None
    completion_xt: str | None
    staff_min: int | None
    failure_reasons: list[str]
    retryable: bool
    attempts: list[Attempt]


class FinishRange(Strict):
    activity_code: str | None
    count: int
    earliest_xt: str | None
    latest_xt: str | None
    case_ids: list[str]
    run_ids: list[str]
    message: str | None


class Stats(Strict):
    count: int
    minimum: float | None
    p05: float | None
    median: float | None
    p95: float | None
    maximum: float | None
    mean: float | None
    distribution: list[dict[str, int]]


class Frequency(Strict):
    met: int
    evaluated: int
    label: str
    frequency: float | None
    lower_95: float | None
    upper_95: float | None
    method: str
    limitation: str


class Alternative(Counts):
    option_version_id: str
    name: str
    attainment: Frequency
    plan: FinishRange
    activities: list[FinishRange]
    finish_min: Stats
    effort_staff_min: Stats


class Pair(Strict):
    reference_version_id: str
    option_version_id: str
    evaluated: int
    both_met: int
    only_reference_met: int
    only_option_met: int
    neither_met: int
    case_ids: list[str]
    finish_delta_min: Stats
    effort_delta_staff_min: Stats


class Analysis(Batch):
    case_set: CaseSet
    alternatives: list[Alternative]
    cells: list[Cell]
    pairs: list[Pair]
    exceptions: dict[str, list[str]]
    direction: str
    quantile_method: str
