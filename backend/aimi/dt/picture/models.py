"""Wire types for the synthetic exercise's evidence, current picture and immutable baselines."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from aimi.core.http import Strict, Synthetic

from .profiles import Layer, ProfileMetadata

Availability = Literal["known_available", "known_limited", "known_unavailable", "unknown"]
Freshness = Literal["current", "stale", "unreported"]
Domain = Literal["land", "maritime", "air"]


class PictureMeta(Synthetic):
    generation: str
    exercise_xt: str
    committed_seq: int
    seq: int


class PicturePage[T](PictureMeta):
    items: list[T]
    total: int
    next_cursor: str | None


class PictureField(Strict):
    field_code: str
    value: str | None
    unit: str | None
    allowed_values: list[str] | None
    observed_xt: str | None
    received_xt: str | None
    age_ms: int | None
    freshness: Freshness
    report_id: str | None
    has_conflict: bool


class Point(Strict):
    x_m: float
    y_m: float
    z_m: float
    orientation: dict[str, float]
    motion_state: str
    report_id: str | None
    source: str | None
    observed_xt: str | None
    received_xt: str | None


class PictureRecord(Strict):
    id: str
    exercise_ref: str
    name: str
    record_type: str
    kind: Literal["asset", "site", "event"]
    domain: Domain
    in_scope: bool
    tracks_availability: bool
    reporting_interval_min: int
    projection_seq: int
    event_xt: str | None
    area_id: str | None
    area_code: str | None
    area_name: str | None
    location_id: str | None
    location_name: str | None
    position: Point | None
    source_report_id: str | None
    availability: Availability
    freshness: Freshness
    age_ms: int | None
    decision_availability: Availability
    has_conflict: bool
    observed_xt: str | None
    received_xt: str | None
    fields: list[PictureField]
    basis: Literal["recorded"] = "recorded"


class RecordDetail(PictureRecord, PictureMeta):
    pass


class NamedType(Strict):
    code: str
    name: str


class AreaRef(NamedType):
    id: str


class AreaEntry(AreaRef):
    record_count: int
    report_count: int


class SummaryGroup(Strict):
    key: str
    name: str
    total: int
    counts: dict[str, int]
    filters: dict[str, str]


class PictureSummary(PictureMeta):
    total: int
    counts: dict[str, int]
    freshness: dict[str, int]
    conflicts: int
    next_transition_xt: str | None
    groups: list[SummaryGroup]
    filters: dict[str, dict[str, str]]
    areas: list[AreaRef]
    record_types: list[NamedType]


class OriginalReport(Synthetic):
    profile: ProfileMetadata | None = None
    id: str
    entity_id: str | None
    domain: Domain | None = None
    source: str
    external_ref: str
    shared_ref: str | None
    association: Literal["resolved", "unresolved"]
    association_reason: str | None
    summary: str | None
    receipt_seq: int
    source_event_key: str
    payload_digest: str
    withdraws_id: str | None
    observed_xt: str
    received_xt: str
    values: dict[str, str]
    area_id: str | None
    location_id: str | None
    position: Point | None
    basis: Literal["recorded"]


class ReportDetail(OriginalReport, PictureMeta):
    pass


class LayerReport(OriginalReport):
    profile: ProfileMetadata
    age_ms: int
    reporting_interval_min: int | None
    reporting_gap: bool | None


class LayerLegend(Strict):
    layer: Layer
    label: str
    reports: int


class AreaLayers(PicturePage[LayerReport]):
    area_id: str
    as_of_xt: str
    legend: list[LayerLegend]


class EvidenceItem(Strict):
    report_id: str
    entity_id: str
    field_code: str
    value: str
    unit: str | None
    source: str
    external_ref: str
    observed_xt: str
    received_xt: str
    winner: bool
    withdrawn_by: str | None
    basis: Literal["recorded"]


class ChangeItem(Strict):
    id: str
    exercise_id: str
    entity_id: str
    exercise_ref: str | None = None
    name: str | None = None
    field_code: str
    old_value: str | None
    new_value: str | None
    cause_report_id: str
    observed_xt: str
    received_xt: str
    applied_to_current: bool
    source: str | None = None
    previous_point_m: list[float] | None = None
    replacement_point_m: list[float] | None = None
    position_action: Literal["cleared", "replaced", "retained", "absent"] | None = None


class PictureConflict(Strict):
    id: str
    entity_id: str
    field_code: str
    opened_xt: str
    closed_xt: str | None
    closed_by_report_id: str | None
    evidence: list[EvidenceItem]


class Interpretation(Strict):
    field_code: str = Field(min_length=1, max_length=80)
    value: str = Field(min_length=1, max_length=1000)
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)]
    supersedes_id: str | None = None
    conflict_id: str | None = Field(default=None, min_length=1)


class Assumption(Interpretation):
    id: str
    entity_id: str
    adopted_by: str
    actor_role_code: str
    adopted_xt: str
    adopted_at: str
    basis: Literal["assumed"]
    current: bool


class AssumptionResult(Assumption, PictureMeta):
    pass


class RecordEvidence(PicturePage[EvidenceItem]):
    assumptions: list[Assumption]
    conflicts: list[PictureConflict]


class BusinessSelection(Strict):
    exercise_ref: str = Field(min_length=1, max_length=128)
    fingerprint: str = Field(pattern="^[0-9a-f]{64}$")


class BaselineInput(Strict):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    assumption_ids: list[str]
    committed_seq: int | None = Field(default=None, ge=0)
    business_inputs: list[BusinessSelection] = Field(default_factory=list, max_length=200)


class PreviewChoice(Strict):
    id: str
    entity_id: str
    exercise_ref: str
    field_code: str
    value: str
    reason: str
    author: str
    assumed_xt: str


class BaselinePreview(PictureMeta):
    clock_xt: str
    record_count: int
    assumptions: list[PreviewChoice]
    gaps: list[dict[str, str]]


class BaselineHeader(Strict):
    id: str
    name: str
    package_id: str
    baseline_xt: str
    created_by: str
    created_at: str
    content_sha256: str
    gaps: list[dict[str, str]]


class CapturedField(Strict):
    baseline_id: str
    entity_id: str
    field_code: str
    reported_value: str | None
    effective_value: str | None
    observed_xt: str | None
    received_xt: str | None
    freshness: Freshness
    evidence: dict
    adopted_id: str | None
    excluded_ids: list[str]


class CapturedRecord(Strict):
    baseline_id: str
    entity_id: str
    exercise_ref: str
    name: str
    area_id: str | None
    area_name: str | None
    area_code: str | None
    location_id: str | None
    location_name: str | None
    position: Point | None
    record_type: str
    domain: Domain
    kind: str
    reported_availability: Availability
    freshness: Freshness
    observed_xt: str | None
    received_xt: str | None
    report_id: str | None
    has_conflict: bool
    assumption_id: str | None
    decision_availability: Availability
    fields: list[CapturedField]


class BaselineDetail(BaselineHeader, PictureMeta):
    records: list[CapturedRecord]


class ClockCommand(Strict):
    action: Literal["pause", "run", "advance"]
    to_xt: str | None = None


class ClockResult(PictureMeta):
    clock_xt: str
    clock_state: str
    version: int
    next_transition_xt: str | None


class AreaContext(PicturePage[PictureRecord]):
    reports: list[OriginalReport]
    report_total: int


class AreaScene(PictureMeta):
    area_id: str
    code: str
    name: str
    boundary: list[list[float]]
    scene_id: str | None
    version: str
    records: list[PictureRecord]
    scenes: list[dict]
    terrain_available: bool
    fallback: str | None


class TrackPoint(Point):
    withdrawn_xt: str | None = None
    entity_id: str
    exercise_ref: str
    area_id: str
    location_id: str | None
    source_id: str
    external_ref: str
    receipt_seq: int
    basis: Literal["recorded"] = "recorded"


class ApplyUpdateRequest(Strict):
    # Clients that previewed an active attempt can pin it across confirmation.
    execution_id: str | None = Field(default=None, min_length=1, max_length=128)


class PreparedUpdate(Strict):
    id: str
    name: str
    sequence_no: int
    effective_xt: str
    applied_at: str | None
    version: int
    report_count: int
    summary: str
    validation_status: Literal["verified"]
    apply_blocker: (
        Literal["approval_required", "execution_required", "new_attempt_required", "window_passed"] | None
    ) = None
    execution_id: str | None = None


class AppliedUpdate(PreparedUpdate, PictureMeta):
    clock_xt: str
    imported_count: int
