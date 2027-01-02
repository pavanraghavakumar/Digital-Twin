"""Wire contracts. Operational summaries never appear in management projections."""

from typing import Literal

from pydantic import Field, field_validator

from aimi.core.http import Strict, Synthetic

from .creator.schema import StoredBrief


class Pending(Strict):
    id: str
    from_xt: str
    to_xt: str
    missing_parts: list[int]


class FeedStatus(Synthetic):
    generation: str
    version: int
    state: Literal["paused", "running", "pausing", "awaiting_confirmation", "blocked"]
    speed: Literal[1, 2, 4]
    pause_points_on: bool
    clock_xt: str
    calendar_offset_ms: int | None = None
    next_pause_xt: str | None = None
    last_contact_at: str | None
    last_confirmed_at: str | None
    items_sent: int
    batch_no: int
    not_responding: bool
    pending_id: str | None
    pending: Pending | None
    error: str | None
    seq: int


class PackageReceipt(Synthetic):
    id: str
    generation: str
    name: str
    code: str
    version: int
    status: Literal["open", "closed"]
    package_version: str
    duplicate: bool
    imported_count: int


class ManagementExercise(Synthetic):
    id: str
    generation: str
    code: str
    name: str
    version: int
    package_version: str
    status: Literal["open", "closed"]
    clock_xt: str
    clock_state: Literal["paused", "running", "feed"]
    feed: FeedStatus
    seq: int


class ExerciseStatus(ManagementExercise):
    views: list[str]
    connectivity: str
    latest_report_xt: str | None
    stale: int
    unreported: int


class PlanningTotals(Strict):
    plans: int
    completed_runs: int
    studies: int
    recommendations: int
    comparisons: int
    rehearsals: int


class AssignedExercise(ExerciseStatus):
    planning: PlanningTotals | None = None
    brief: StoredBrief | None = None
    brief_unavailable: bool = False


class Speed(Strict):
    speed: Literal[1, 2, 4]

    @field_validator("speed", mode="before")
    @classmethod
    def integer_only(cls, value):
        # Literal equality alone also accepts True and 1.0 as 1.
        if type(value) is not int:
            raise ValueError("Select an integer feed speed.")
        return value


class PausePoints(Strict):
    enabled: bool


class LeaseProof(Strict):
    attempt: int = Field(ge=1)
    lease_token: str = Field(min_length=1, max_length=128)
    digest: str = Field(min_length=64, max_length=64)


class Cancel(LeaseProof):
    reason: str = Field(min_length=1, max_length=250)


class Part(LeaseProof):
    batch_id: str = Field(min_length=1, max_length=64)
    part_no: int = Field(ge=1, le=100000)
    event_ids: list[str] = Field(max_length=1000)
    checksum: str = Field(min_length=64, max_length=64)
    reports: list[dict] = Field(max_length=1000)


class Ordinary(Strict):
    reports: list[object] = Field(min_length=1, max_length=1000)
    data_origin: Literal["synthetic"] = "synthetic"


class Assignment(Strict):
    id: str
    generation: str
    pending_id: str | None
    state: str
    batch_no: int


class Assignments(Synthetic):
    items: list[Assignment]


class Batch(Synthetic):
    id: str
    state: str
    generation: str
    batch_no: int
    attempt: int
    digest: str
    from_xt: str
    to_xt: str
    lease_token: str | None
    lease_until_at: str
    missing_parts: list[int]
    manifest: dict
    receipt: dict | None


class Confirmation(Synthetic):
    id: str
    generation: str
    batch_no: int
    count: int
    clock_xt: str
    state: str
    seq: int


class AcceptedReport(Strict):
    external_ref: str
    report_id: str
    reason: str | None


class RejectedReport(Strict):
    external_ref: str | None
    reason: str


class ReportImport(Synthetic):
    generation: str
    import_id: str
    seq: int
    committed_seq: int
    accepted: list[AcceptedReport]
    unresolved: list[AcceptedReport]
    rejected: list[RejectedReport]


class StagedPart(Synthetic):
    generation: str
    batch_id: str
    staged: int
    missing_parts: list[int]
