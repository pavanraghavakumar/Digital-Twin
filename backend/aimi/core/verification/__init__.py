"""Test-round evidence, synthetic fixtures and criteria mapped by the source plan.

The validator is an evidence check. The release decision remains with the reviewers.
"""

import hashlib
import json
import re
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import product

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures" / "acceptance"
DEPENDENCIES = {
    "DT-F01": (),
    "DT-F02": (1,),
    "DT-F03": (2,),
    "DT-F04": (1, 2),
    "DT-F05": (4,),
    "DT-F06": (4, 5),
    "DT-F07": (1, 4, 6),
    "DT-F08": (1, 2, 3, 4, 5, 6, 7),
    "DT-F09": (4, 6),
    "DT-F10": (4, 6),
    "DT-F11": (2,),
}
CRITERIA = {f"DT-F{f:02d}.A{n}" for f in range(1, 12) for n in range(1, 3 if f <= 9 else 2)}
REGRESSIONS = {f"R{i}" for i in range(1, 6)}
DEMO_CHECKS = {
    f"DR-{number:02}.T{test}"
    for number, count in {2: 5, 3: 1, 5: 2, **{i: 1 for i in range(10, 22)}, 14: 4}.items()
    for test in range(1, count + 1)
}
SCREENS = {
    f"{name}PageComponent"
    for name in (
        "ExerciseList",
        "Picture",
        "UnresolvedReports",
        "Geography",
        "BaselineList",
        "OptionList",
        "OptionEditor",
        "RunResult",
        "Comparison",
        "DecisionList",
        "DecisionDetail",
        "BatchResult",
        "Rehearsal",
        "Review",
        "UserAdmin",
        "Settings",
        "Audit",
    )
} | {
    "Sign-in and password change",
    "Feed controls",
    "Live screens",
    "Synthetic labels",
    "Demo story",
    "Second run",
}


def digest(file: Path) -> str:
    return hashlib.sha256(file.read_bytes()).hexdigest()


def pins(root: Path = FIXTURES) -> dict[str, str]:
    return {file: digest(root / file) for file in ("inputs.json", "expected.json", "registry.json")}


def _unique_fields(pairs):
    data = {}
    for name, value in pairs:
        if name in data:
            raise ValueError(f"Duplicate JSON field {name!r}")
        data[name] = value
    return data


def _json(path: Path, expected_hash: str | None = None) -> dict:
    # Hash the exact bytes being parsed. Do not reopen the file after verifying it.
    raw = path.read_bytes()
    if expected_hash is not None and hashlib.sha256(raw).hexdigest() != expected_hash:
        raise ValueError(f"{path.name} evidence missing or changed")
    value = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_fields)
    if not isinstance(value, dict):
        raise ValueError(f"{path.name} must be a JSON object")
    # Python's JSON decoder otherwise permits nonfinite numbers such as NaN
    # and numeric overflow to infinity. Neither represents a measured result.
    json.dumps(value, allow_nan=False)
    return value


def _populated(rows: object, identifiers: set[str]) -> bool:
    return (
        isinstance(rows, dict)
        and rows.keys() == identifiers
        and all(isinstance(item, dict) and item for item in rows.values())
    )


def _text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def registry(root: Path = FIXTURES) -> dict:
    spec = _json(root / "registry.json")
    if (
        not _populated(spec.get("criteria"), CRITERIA)
        or not _populated(_json(root / "inputs.json").get("inputs"), CRITERIA)
        or not _populated(_json(root / "expected.json"), CRITERIA)
    ):
        raise ValueError("A criterion, input or expected observation is missing")
    if not _populated(spec.get("demo_and_regression"), REGRESSIONS | DEMO_CHECKS):
        raise ValueError("Demo and regression coverage is incomplete")
    for identifier, item in spec["demo_and_regression"].items():
        owners = item.get("owners")
        if (
            not _text(item.get("expected"))
            or not isinstance(owners, list)
            or not owners
            or any(type(owner) is not int or owner < 1 for owner in owners)
        ):
            raise ValueError(f"Missing expected result or owner for {identifier}")
    if not _populated(spec.get("screens"), SCREENS) or any(
        not _text(entries.get("checks")) or not _text(entries.get("reviewers"))
        for entries in spec["screens"].values()
    ):
        raise ValueError("A screen or reviewer assignment is missing")
    for identifier, item in spec["criteria"].items():
        if (
            item.get("test") != "test_" + identifier.lower().replace("-", "_").replace(".", "_")
            or type(item.get("owner")) is not int
            or item["owner"] < 1
            or not _text(item.get("expected"))
        ):
            raise ValueError(f"Invalid test mapping for {identifier}")
    return spec


def affected(feature: str) -> set[str]:
    if feature not in DEPENDENCIES:
        raise ValueError("Unknown feature")
    scope = {feature}
    for child, parents in DEPENDENCIES.items():
        if any(f"DT-F{n:02d}" in scope for n in parents):
            scope.add(child)
    return scope


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, str_min_length=1, strict=True)


class Observation(Record):
    status: Literal["untested", "blocked", "flaky", "failed", "passed"]
    reviewer: str
    role: str
    generation: str
    preconditions: str
    action: str
    reason: str | None = None
    artifact: str | None = None
    sha256: str | None = None

    @model_validator(mode="after")
    def required_fields(self):
        if self.status == "passed" and not (self.artifact and self.sha256):
            raise ValueError("Passing observations require a capture and digest")
        if self.status != "passed" and not self.reason:
            raise ValueError("Non-passing observations require a reason")
        return self


class Closure(Record):
    failing_regression: str
    reproduced_at: int
    root_cause: str
    fix_revision: str
    fixed_at: int
    developer: str
    retested_at: int
    independent_reviewer: str
    retest_evidence: str
    rerun_features: list[str]

    @model_validator(mode="after")
    def independent(self):
        if not self.reproduced_at < self.fixed_at < self.retested_at:
            raise ValueError("Reproduce first, fix next and retest last")
        if self.independent_reviewer.casefold() == self.developer.casefold():
            raise ValueError("An independent reviewer must retest the fix")
        return self


class Finding(Record):
    ticket: str
    feature: str
    screen_or_requirement: str
    steps: list[str] = Field(min_length=1)
    expected: str
    actual: str
    screenshot_or_reason: str
    correlation_id: str
    reviewer: str
    severity: Literal["Critical", "High", "Medium", "Low"]
    opened_at: int
    closure: Closure | None = None

    @model_validator(mode="after")
    def check_rerun(self):
        if self.closure:
            required = affected(self.feature) if self.feature in DEPENDENCIES else {self.feature}
            if not required.issubset(self.closure.rerun_features):
                raise ValueError("Rerun the affected feature and all dependent features")
            if self.closure.reproduced_at < self.opened_at:
                raise ValueError("A regression must be recorded after the finding opens")
        return self


class ScopeRequest(Record):
    request: str
    reviewer: str
    owner: Literal["product owner"]


class Round(Record):
    build: str
    phase: int = Field(ge=0, le=6)
    started_at: int
    package_version: str
    package_sha256: str = Field(pattern="^[a-f0-9]{64}$")
    fixture_hashes: dict[str, str]
    reviewers: list[str] = Field(min_length=1)
    observations: dict[str, Observation]
    findings: list[Finding]
    change_requests: list[ScopeRequest]
    regressions_added: list[str]
    required_checks: list[str] = Field(min_length=1)


def read_round(path: Path) -> tuple[Round, Path]:
    report = Round.model_validate(_json(path))
    if (
        report.fixture_hashes != pins()
        or report.package_version != _json(FIXTURES / "inputs.json")["version"]
    ):
        raise ValueError("Fixture or expected snapshot revision changed. Start a new round.")
    return report, path.parent.resolve()


def verify_observation(capture: tuple[Round, Path], criterion: str) -> None:
    """Compare a build-scoped, independently captured result to the locked fixture."""
    report, root = capture
    row = report.observations.get(criterion)
    if not row or row.status != "passed":
        raise ValueError(f"{criterion} has no passing capture")
    if row.reviewer not in report.reviewers:
        raise ValueError(f"{criterion} reviewer is absent from this round")
    if not row.artifact or not row.sha256 or Path(row.artifact).anchor:
        raise ValueError(f"{criterion} requires a relative artifact path and digest")
    file = (root / row.artifact).resolve()
    if not file.is_relative_to(root) or not file.is_file():
        raise ValueError(f"{criterion} evidence missing or changed")
    artifact = _json(file, row.sha256)
    captured_at = artifact.get("captured_at")
    if report.phase == 6 or criterion in product.PHASES.get(report.phase, ()) or "captured_at" in artifact:
        if type(captured_at) is not int or captured_at < report.started_at:
            raise ValueError(f"{criterion} requires captured_at within this round")
    for name, expected in {
        "build": report.build,
        "criterion": criterion,
        "generation": row.generation,
        "package_sha256": report.package_sha256,
        "data_origin": "redacted-review" if criterion in product.INDEPENDENT else "synthetic",
    }.items():
        if artifact.get(name) != expected:
            raise ValueError(f"{criterion} has mismatched {name}")
    observed = artifact.get("observed")
    if not isinstance(observed, dict) or not observed:
        raise ValueError(f"{criterion} needs observed values")
    if criterion not in CRITERIA:
        if observed.get("result") != "passed" or not _text(observed.get("evidence")):
            raise ValueError(f"{criterion} needs a passing reviewer result and evidence reference")
        product.validate(criterion, row.reviewer, observed)
        return
    expected = _json(FIXTURES / "expected.json", report.fixture_hashes["expected.json"])[criterion]
    if criterion == "DT-F04.A1":
        times = observed.pop("queue_inclusive_ms", [])
        repeats = observed.pop("result_sha256", [])
        if (
            not isinstance(times, list)
            or len(times) != 2
            or any(type(t) is not int or not 0 <= t <= 60000 for t in times)
        ):
            raise ValueError("Timing must include submission, queue and persistence for both runs")
        if (
            not isinstance(repeats, list)
            or len(repeats) != 2
            or repeats[0] != repeats[1]
            or not isinstance(repeats[0], str)
            or not re.fullmatch("[a-f0-9]{64}", repeats[0])
        ):
            raise ValueError("Repeat run digests must match")
    if json.dumps(expected, sort_keys=True) != json.dumps(observed, sort_keys=True):
        raise ValueError(f"{criterion} snapshot mismatch. Expected {expected!r}, observed {observed!r}")


def blockers(capture: tuple[Round, Path]) -> list[str]:
    report, _ = capture
    spec = registry()
    full = report.phase == 6
    checks = set(report.required_checks)
    checks.update(product.PHASES.get(report.phase, ()))
    if full:
        checks.update(CRITERIA)
        checks.update(spec["demo_and_regression"])
        checks.update(spec["screens"])
        checks.update(DEPENDENCIES)
        checks.update(("offline-laptop", "restart", "walkthrough-and-reset", "full-clean-repeat"))
    errors = []
    for identifier in sorted(checks | set(report.observations)):
        try:
            verify_observation(capture, identifier)
        except (ValueError, OSError) as exc:
            errors.append(str(exc))
    for item in report.findings:
        if item.closure is None:
            if item.severity == "Critical":
                errors.append(f"{item.ticket} stop work on {item.feature}")
            elif item.severity != "Low" or full:
                errors.append(f"{item.ticket} must close before exit")
        elif item.closure.failing_regression not in report.regressions_added:
            errors.append(f"{item.ticket} missing regression in report")
        if full and (
            item.opened_at >= report.started_at
            or (item.closure and item.closure.retested_at >= report.started_at)
        ):
            errors.append(f"{item.ticket} requires a new full round")
    return errors
