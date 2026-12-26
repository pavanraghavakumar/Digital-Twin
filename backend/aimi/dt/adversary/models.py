"""AI-01 wire types. Only the immutable snapshot and bounded queue parameters are accepted."""

from typing import Literal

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


class AdversaryCatalogue(AdversaryMeta):
    model: ContentionPackage | None
    issue: str | None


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
