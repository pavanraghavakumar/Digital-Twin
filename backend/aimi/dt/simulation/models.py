"""Planning wire types. All exercise and wall timestamps leave the API as ISO UTC."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from aimi.core.http import Strict, Synthetic

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Positive = Annotated[int, Field(gt=0, le=2_147_483_647)]


class Meta(Synthetic):
    generation: str
    seq: int


class Page[T](Meta):
    items: list[T]
    total: int
    next_cursor: str | None


class Mode(Strict):
    staff: Positive
    duration_min: Positive


class Template(Strict):
    code: str
    name: str
    modes: list[Mode]
    predecessors: list[str]
    required_refs: list[str]
    accepts_limited: bool


class ObjectiveInput(Strict):
    name: Name
    completion: list[Name] = Field(min_length=1)
    deadline_xt: str
    max_staff_min: Positive | None = None
    max_concurrent_staff: Positive | None = None
    supersedes_id: Name | None = None


class Objective(ObjectiveInput):
    # Unspecified completion rules can occur in imported historical evidence.
    completion: list[Name]
    id: str
    current: bool
    created_at: str
    created_by: str | None


class ObjectiveDetail(Objective, Meta):
    pass


class ObjectivePage(Page[Objective]):
    activity_templates: list[Template]


class Step(Strict):
    code: Name
    staff: Positive
    duration_min: Positive | None = None
    earliest_xt: str | None = None
    required_refs: list[Name] | None = None
    predecessors: list[Name]


class NewPlan(Strict):
    name: Name
    plan: list[Step] = Field(min_length=1)
    reason: Text = "Planner-created alternative."


class Amendment(Strict):
    plan: list[Step] = Field(min_length=1)
    reason: Text


class Rationale(Strict):
    reason: str
    changes: list[str]
    assumptions: list[str]
    reference_version_id: str | None
    delta_min: int | None
    delta_staff_min: int | None
    completion_xt: str | None
    staff_min: int | None


class Conditions(Strict):
    baseline_id: Name
    objective_id: Name
    horizon_xt: str
    max_staff_min: Positive | None = None
    max_concurrent_staff: Positive | None = None
    deadline_xt: str | None = None


class OptionEvidence(Strict):
    generation_id: str
    baseline_id: str
    baseline_sha256: str
    objective_id: str
    reference_version_id: str | None


class OptionVersion(Strict):
    evidence: OptionEvidence | None = None
    generated_inputs: Conditions | None = None
    id: str
    option_id: str
    version_no: int
    plan: list[Step]
    content_sha256: str
    derived_from_id: str | None
    created_at: str
    created_by: str | None
    rationale: Rationale


class VersionDetail(OptionVersion, Meta):
    pass


class Option(Strict):
    id: str
    name: str
    status: Literal["candidate", "dismissed"]
    is_reference: bool
    version: int
    generation_id: str | None
    head: OptionVersion


class OptionDetail(Option, Meta):
    pass


class RunInput(Conditions):
    automatic_study: bool = False
    option_version_id: Name
    case_id: Name | None = None
    injection_id: Name | None = None


class Shortfall(Strict):
    constraint: str
    need: int | None
    available: int | None
    difference: int | None
    blocked_records: list[str]
    message: str
    minimum_verified: bool
    example: list[Step] | None


class Generation(Meta):
    id: str
    result: Literal["feasible", "infeasible", "inconclusive"]
    search_exhaustive: bool
    tested_count: int
    shortfall: Shortfall | None
    options: list[Option]


class Activity(Strict):
    activity_code: str
    activity_name: str | None = Field(
        default=None,
        description="Original package activity label, when verified for this replay.",
        exclude_if=lambda name: name is None,
    )
    status: Literal["completed", "incomplete", "not_started"]
    start_xt: str | None
    end_xt: str | None
    planned_start_xt: str | None
    planned_end_xt: str | None
    delay_cause: str | None
    delay_event_id: str | None
    staff: int
    staff_min: int
    binding: str | None


class Resources(Strict):
    max_concurrent_staff: int | None
    max_staff_min: int | None


class Projection(Strict):
    id: str
    version: int
    status: Literal["queued", "running", "succeeded", "failed"]
    basis: Literal["projected"]
    progress: str
    can_repeat: bool
    run_generation: str
    option_id: str
    option_version_id: str
    version_no: int
    option_name: str
    baseline_id: str
    baseline_xt: str
    baseline_name: str
    objective_id: str
    objective_name: str
    case_id: str | None
    engine_version: str
    input_sha256: str
    conditions_sha256: str
    conditions: dict
    package_id: str
    package_version: str
    scene_id: str | None
    scene_revision: str | None
    artwork_available: bool
    bindings: dict[str, str]
    horizon_xt: str
    deadline_xt: str
    resources: Resources
    assumptions: list[str]
    result_sha256: str | None
    represented_ms: int
    elapsed_us: int | None
    speed_ratio: float | None
    objective_met: bool | None
    staff_min: int | None
    completion_xt: str | None
    failure_reasons: list[str]
    activities: list[Activity]
    error_code: str | None
    created_at: str
    finished_at: str | None


class Run(Projection, Meta):
    pass
