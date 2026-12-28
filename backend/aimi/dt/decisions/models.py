"""Typed HTTP evidence. All integer differences are signed candidate minus reference."""

from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints

from aimi.core.http import Strict

Key = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class Compare(Strict):
    name: Key
    reference_run_id: Key
    run_ids: list[Key] = Field(min_length=2, max_length=100)


class Difference(Strict):
    field: str
    reference: Any
    value: Any


class Interval(Strict):
    activity_code: str
    start_xt: str | None
    finish_xt: str | None
    status: str
    staff: int
    staff_min: int


class Compared(Strict):
    run_id: str
    option_version_id: str
    plan_name: str
    status: str
    baseline_id: str
    objective_id: str
    objective_met: bool | None
    finish_xt: str | None
    staff_min: int | None
    delta_min: int | float | None
    delta_staff_min: int | None
    rank: int | None
    matched: bool
    study_only: bool
    differences: list[Difference]
    failure_reasons: list[str]
    deadline_xt: str
    horizon_xt: str
    activities: list[Interval]


class Comparison(Strict):
    id: str
    name: str
    reference_run_id: str
    created_by: str
    created_at: str
    runs: list[Compared]


class Approval(Strict):
    comparison_id: Key
    option_version_id: Key
    primary_run_id: Key
    run_ids: list[Key] = Field(min_length=1, max_length=100)
    rationale: Reason
    outstanding_assumptions: list[Reason] = Field(max_length=100)
    reconsider_condition: Reason
    supersedes_decision_id: Key | None = None
    revision_reason: Reason | None = None


class Decision(Approval):
    id: str
    decided_xt: str
    decided_at: str
    decided_by: str
    plan_name: str
    current: bool


class Start(Strict):
    decision_id: Key
    reason: Reason


class Execution(Start):
    id: str
    run_id: str
    attempt_no: int
    started_xt: str
    finished_xt: str | None
    state: Literal["active", "completed", "cancelled"]
    started_by: str
    option_version_id: str


class TrainingObservation(Strict):
    activity_code: Key
    completed_xt: str = Field(min_length=20, max_length=29)
    staff_min: int = Field(strict=True, ge=1, le=1_000_000)
    summary: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class TrainingObservations(Strict):
    run_id: Key
    decision_id: Key
    observations: list[TrainingObservation] = Field(min_length=1, max_length=100)


class NoteInput(Strict):
    kind: Literal["lesson", "follow_up"]
    body: Reason
    decision_id: Key | None = None
    event_entity_id: Key | None = None
    owner_user_id: Key | None = None
    due_date: Key | None = None
    supersedes_id: Key | None = None


class Note(NoteInput):
    id: str
    created_xt: str
    created_at: str
    created_by: str
    current: bool
    owner_name: str | None


class Owner(Strict):
    id: str
    username: str


class Entry(Strict):
    id: str
    kind: Literal["report", "event", "assumption", "decision", "outcome", "note", "execution"]
    receipt_xt: str
    receipt_seq: int
    observed_xt: str | None = None
    completed_xt: str | None = None
    label: str
    entity_id: str | None = None
    report_id: str | None = None


class Variance(Strict):
    projected_finish_xt: str | None
    actual_finish_xt: str | None
    delta_min: int | float | None
    projected_staff_min: int | None
    actual_staff_min: int | None
    delta_staff_min: int | None


class ActivityVariance(Variance):
    activity_code: str
    source_report_id: str | None
    received_xt: str | None
    outcome_id: str | None
    observation: str


class Review(Variance):
    decision: Decision
    execution: Execution | None
    at: str
    deadline_xt: str
    remaining_min: int | float | None
    objective_met: bool | None
    activities: list[ActivityVariance]
    notes: list[Note]
    unlinked_count: int
    sources: list[dict[str, Any]]


class Snapshot(Strict):
    at: str
    records: list[dict[str, Any]]
    assumptions: list[dict[str, Any]]
    decisions: list[Decision]
    outcomes: list[dict[str, Any]]
    notes: list[Note]
