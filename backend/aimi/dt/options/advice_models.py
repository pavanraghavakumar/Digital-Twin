"""Saved decision support, separate from generated options and human approval."""

from aimi.core.http import Strict

from ..batches.models import Frequency
from ..simulation.models import Meta


class ResourceSlot(Strict):
    activity_code: str
    start_xt: str | None
    end_xt: str | None
    staff: int
    staff_min: int
    status: str
    required_refs: list[str]
    delay_cause: str | None


class PairedOutlook(Strict):
    attainment: Frequency
    distinct_inputs: int
    finished: int
    median_effort: float
    seed: int
    generator_version: str
    sample_sha256: str


class Prediction(Strict):
    option_version_id: str
    name: str
    score: float
    score_min: float
    score_max: float
    feasible: bool
    support: str
    limitations: list[str]
    features: dict[str, float]
    contributions: dict[str, float]
    timeline: list[ResourceSlot]
    completion_xt: str | None
    staff_min: int
    deadline_margin_min: float | None
    staff_margin_min: int | None
    reasons: list[str]
    outlook: PairedOutlook | None = None


class Validation(Strict):
    metric: str
    baseline: str
    brier: float
    baseline_brier: float
    lower_95: float
    upper_95: float
    training_count: int
    held_out_count: int
    exclusions: int
    outliers: int
    domains: dict[str, dict[str, float]]
    uncertainty: str
    criterion: str


class ModelEvidence(Strict):
    name: str
    version: str
    seed: int
    data_sha256: str
    target: str
    preprocessing: str
    training_groups: list[int]
    held_out_groups: list[int]
    coefficients: dict[str, float]
    validation: Validation


class Recommendation(Meta):
    id: str
    baseline_id: str
    objective_id: str
    horizon_xt: str
    deadline_xt: str
    max_staff_min: int | None
    max_concurrent_staff: int | None
    case_set_id: str
    case_count: int
    model: ModelEvidence
    model_sha256: str
    input_sha256: str
    result_sha256: str
    created_at: str
    candidates: list[Prediction]
    recommended_option_version_id: str | None
    explanation: str
    validation_state: str
    assumptions: list[str]
    baseline_sha256: str
    case_set_sha256: str
    approval_required: bool
