"""AI-01 wire types. Only the immutable snapshot and bounded queue parameters are accepted."""

from typing import Annotated, Literal

from pydantic import Field

from aimi.core.http import Strict, Synthetic

Status = Literal["queued", "running", "succeeded", "failed", "cancelled"]
Action = Literal["idle", "wait", "submit_one", "submit_pair"]


class ContentionConfig(Strict):
    waiting: int = Field(ge=0, le=1000)
    arrivals_per_minute: int = Field(ge=0, le=100)
    duration_min: int = Field(ge=1, le=60)


class AdversaryInput(Strict):
    baseline_id: str = Field(min_length=1, max_length=128)
    model_version: str = Field(min_length=1, max_length=32)
    model_sha256: str = Field(pattern="^[a-f0-9]{64}$")
    config: ContentionConfig


class AdversaryMeta(Synthetic):
    generation: str
    seq: int


class ContentionPackage(Strict):
    name: str
    model_version: str
    model_sha256: str
    engine_version: str
    method: Literal["behaviour_tree"]
    origin: str
    usage_rights: str
    limitations: str
    validation_status: Literal["Unvalidated"]
    seed: None


Score = Annotated[float, Field(ge=0, le=1)]
Difference = Annotated[float, Field(ge=-1, le=1)]
ReviewTime = Annotated[
    str, Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,3})?Z$")
]


class QueueReviewSummary(Strict):
    episodes: int = Field(ge=120, le=5000)
    macro_f1: Score
    macro_f1_low: Score
    macro_f1_high: Score
    better_baseline: Score
    improvement: Difference
    improvement_low: Difference
    improvement_high: Difference
    min_recall: Score
    statistical_thresholds_met: bool
    reviewed_at: ReviewTime
    expires_at: ReviewTime
    model_version: str
    model_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    engine_version: str


class QueueHistoricalReview(Strict):
    state: Literal["missing", "unavailable", "reviewed"]
    summary: QueueReviewSummary | None


class AdversaryCatalogue(AdversaryMeta):
    model: ContentionPackage | None
    issue: str | None
    historical_review: QueueHistoricalReview


class AdversaryStatus(Strict):
    id: str
    baseline_id: str
    model_version: str
    model_sha256: str
    engine_version: str
    input_sha256: str
    result_sha256: str | None
    status: Status
    error_code: str | None
    validation_status: Literal["Unvalidated"]
    version: int
    created_at: str
    finished_at: str | None


class AdversaryRun(AdversaryStatus, AdversaryMeta):
    pass


class AdversaryPage(AdversaryMeta):
    items: list[AdversaryStatus]
    total: int
    next_cursor: str | None


class ContentionObservation(Strict):
    exercise_ref: str
    availability: Literal["known_available", "known_limited", "known_unavailable", "unknown"]
    observed_xt: str | None
    received_xt: str | None
    expires_xt: str | None
    receipt_seq: int | None
    conflicting: bool
    basis: Literal["recorded"]


class ContentionStep(Strict):
    instant_xt: str
    waiting: int
    available: int
    excluded: int
    action: Action
    served: int
    remaining: int
    reason: str
    basis: Literal["ai_simulation"]


class AdversaryResult(AdversaryRun):
    model: ContentionPackage
    config: ContentionConfig
    baseline_xt: str
    baseline_sha256: str
    observations: list[ContentionObservation]
    trace: list[ContentionStep]
    recorded_outcome: None


class AdversaryCancel(Strict):
    version: int = Field(ge=1)
