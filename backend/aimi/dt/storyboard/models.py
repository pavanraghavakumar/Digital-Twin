"""Strict wire evidence. The art payload is separately digest-pinned UTF-8 JSON."""

from typing import Literal

from aimi.core.http import Strict, Synthetic


class LanternIdentity(Synthetic):
    generation: str
    exercise: Literal["EX-LANTERN-01"]
    package_id: str
    package_version: Literal["1.0.0", "1.1.0"]
    scene_id: Literal["lantern-basin"]
    scene_revision: Literal["1.0.0", "1.1.0"]
    scene_sha256: str
    manifest_sha256: str
    content_review: Literal["original-local-inventory-v1"]
    baseline_id: str
    objective_id: str
    baseline_xt: str
    deadline_xt: str
    horizon_xt: str


class LanternRuns(LanternIdentity):
    story_a: str
    story_b: str
    changed_a: str


class LanternMilestone(Strict):
    team: Literal["Luma", "Vale"]
    activity_code: Literal["LUMA", "VALE"]
    status: Literal["completed", "incomplete"]
    started_min: int
    completed_min: int | None
    start_xt: str
    end_xt: str | None
    staff_min: int


class LanternEvidence(LanternIdentity):
    story: Literal["A", "B"]
    run_id: str
    option_version_id: str
    engine_version: str
    input_sha256: str
    result_sha256: str
    status: Literal["succeeded"]
    milestones: list[LanternMilestone]


class LanternStoryboard(LanternEvidence):
    handoff_s: int
    reveal_s: int
    deadline_s: int
    duration_s: int
    script_json: str
    script_sha256: str


class LanternTeamPose(Strict):
    team: Literal["Luma", "Vale"]
    x_m: float
    y_m: float
    label: Literal["Lantern Hall", "Glass Yard", "In transit"]


class LanternEnding(LanternEvidence):
    instant_xt: str
    count: int
    attained: bool
    projected: list[LanternTeamPose]
    scripted_damage: list[str]
    scripted_verdict: str


class LanternPair(LanternIdentity):
    left: LanternEnding
    right: LanternEnding
