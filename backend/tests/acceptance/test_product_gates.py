"""Validator fixtures only. Never publish these as observed performance or a review."""

import json
from copy import deepcopy
from hashlib import sha256
from statistics import fmean

import pytest
from test_registry import capture

from aimi.core.verification import digest, product, verify_observation
from aimi.core.verification.product import PHASES, validate
from aimi.dt.adversary import model
from aimi.dt.options import advice, learned
from aimi.dt.picture.common import checksum


def model_control(queue):
    # Toy aggregate arithmetic. No data, review, signing or publication.
    counts = dict(idle=30, wait=30, submit_one=30, submit_pair=30) if queue else dict(met=90, missed=90)
    score = 1.0 if queue else 0.25
    baseline = 2 / 3 if queue else ((5 / 24) ** 2 + (19 / 24) ** 2) / 2
    return dict(
        result="passed",
        evidence="validator-only",
        implemented_by="a",
        approved=True,
        authorised_holdout=True,
        validation="validated",
        model="queue" if queue else "schedule",
        model_version=model.ACTIVE_VERSION if queue else learned.VERSION,
        model_sha256=model.PINS[model.ACTIVE_VERSION] if queue else advice.MODEL_SHA256,
        evaluation_sha256=sha256(b"validator-only").hexdigest(),
        held_out=sum(counts.values()),
        all_reported_slices_supported=True,
        missing_domains=[],
        metric="macro_f1" if queue else "brier",
        comparator="better_of_majority_and_single" if queue else "constant_training_rate",
        thresholds=dict(
            minimum_per_outcome=30,
            minimum_macro_f1=0.75 if queue else None,
            minimum_recall=0.60 if queue else None,
            minimum_improvement=0.1 if queue else 0.05,
            positive_lower_improvement_bound_required=True,
        ),
        overall=dict(
            n=sum(counts.values()),
            counts=counts,
            sufficient_support=True,
            statistical_thresholds_met=True,
            score=score,
            improvement=score - baseline if queue else baseline - score,
            improvement_95=[0.32, 0.36] if queue else [0.03, 0.14],
            **(dict(majority=0.1, single=baseline, min_recall=1.0) if queue else dict(constant=baseline)),
        ),
    )


def test_ordered_phase_requirements():
    assert {"#65", "DT-F06.A2"} <= PHASES[3]
    assert {"#76", "#80", "DR-05.T2", "DR-14.T4"} <= PHASES[4]
    assert {"#102", "AI-01.T5", "AI-01.independent"} <= PHASES[5]
    assert {"security.independent", "advice.independent", "#106", "#118"} <= PHASES[6]
    with pytest.raises(ValueError):
        validate("#65", "reviewer", {"result": "passed"})
    validate("#65", "reviewer", {"approved": True})


@pytest.mark.parametrize(
    "criterion,evidence,invalid",
    [
        (
            "day-speed",
            dict(simulated_seconds=86400, queue_to_read_seconds=900, identical_replays=True),
            [dict(queue_to_read_seconds=900.01), dict(identical_replays=False), dict(simulated_seconds=8640)],
        ),
        (
            "entities",
            dict(entities=100000, reconciled_after_restart=True),
            [dict(entities=99999), dict(reconciled_after_restart=False)],
        ),
        (
            "throughput",
            dict(seconds=30, sustained=True, durable=3000000, offered=3000000, rejected=0, missing=0),
            [dict(seconds=31), dict(missing=1), dict(offered=4000000), dict(sustained=False)],
        ),
        ("monte-carlo", dict(cases=1000, reproducible=True), [dict(cases=True), dict(cases=999)]),
        (
            "AI-01.independent",
            model_control(True),
            [
                dict(implemented_by=" B "),
                dict(validation="unvalidated"),
                dict(authorised_holdout=False),
                dict(held_out=0),
            ],
        ),
    ],
)
def test_gate_boundaries(criterion, evidence, invalid):
    validate(criterion, "b", evidence)
    for change in invalid:
        with pytest.raises(ValueError):
            validate(criterion, "b", evidence | change)


def test_acceptance_pins_match_the_installed_candidates():
    active = model.load()
    schedule = advice.model()
    assert product.MODEL_PINS == {
        "AI-01.independent": (active.model_version, active.model_sha256),
        "advice.independent": (schedule["version"], checksum(schedule)),
    }
    assert product.SCHEDULE_TRAINING_RATE == fmean(y for g, _, _, y in learned._scenarios() if g % 5)
    assert len(learned.DOMAINS) == 3


@pytest.mark.parametrize("queue", [True, False])
def test_model_round_requires_redacted_review_and_rechecks_the_aggregate(tmp_path, queue):
    criterion = "AI-01.independent" if queue else "advice.independent"
    report = capture(tmp_path, criterion)
    report.phase = 6
    path = tmp_path / "capture.json"
    body = json.loads(path.read_bytes())
    body.update(captured_at=report.started_at, observed=model_control(queue))

    def verify():
        path.write_text(json.dumps(body), encoding="utf-8")
        report.observations[criterion].sha256 = digest(path)
        verify_observation((report, tmp_path), criterion)

    with pytest.raises(ValueError, match="data_origin"):
        verify()
    body["data_origin"] = "redacted-review"
    verify()
    body["observed"]["overall"]["improvement_95"][0] = 0
    with pytest.raises(ValueError, match="product evidence"):
        verify()


@pytest.mark.parametrize("queue", [True, False])
def test_model_evidence_must_match_reviewer_candidate_and_held_out_population(queue):
    criterion = "AI-01.independent" if queue else "advice.independent"
    data = model_control(queue)
    validate(criterion, "b", data)
    for reviewer in ("", " ", " A ", None):
        with pytest.raises(ValueError):
            validate(criterion, reviewer, data)
    for field in ("model", "model_sha256", "model_version", "metric", "comparator"):
        with pytest.raises(ValueError):
            validate(criterion, "b", data | {field: model_control(not queue)[field]})
    for change in (
        dict(result="blocked"),
        dict(evidence=" "),
        dict(implemented_by=" "),
        dict(approved=1),
        dict(authorised_holdout=1),
        dict(held_out=1),
        dict(held_out=True),
        dict(model_sha256="0" * 64),
        dict(evaluation_sha256="a" * 64),
        dict(evaluation_sha256=data["model_sha256"]),
        dict(missing_domains=["allocation"]),
        dict(all_reported_slices_supported=False),
        dict(labels=[]),
    ):
        with pytest.raises(ValueError):
            validate(criterion, "b", data | change)
    for field in ("overall", "thresholds"):
        for key in data[field]:
            altered = deepcopy(data)
            del altered[field][key]
            with pytest.raises(ValueError):
                validate(criterion, "b", altered)


@pytest.mark.parametrize("queue", [True, False])
def test_passing_flags_cannot_replace_actual_support_and_paired_improvement(queue):
    criterion = "AI-01.independent" if queue else "advice.independent"
    data = model_control(queue)
    overall = data["overall"]
    counts = overall["counts"]
    first = next(iter(counts))
    for change in (
        dict(n=overall["n"] + 1),
        dict(counts=counts | {first: True}),
        dict(counts=counts | {first: counts[first] + 1}),
        dict(counts=counts | {"other": 0}),
        dict(counts={k: v for k, v in counts.items() if k != first}),
        dict(score=True),
        dict(score=float("nan")),
        dict(score=-0.01),
        dict(score=1.01),
        dict(improvement=0.15),
        dict(improvement_95=[0, 0.9]),
        dict(improvement_95=[0.2, 0.1]),
        dict(improvement_95=[0.3, float("inf")]),
        dict(improvement_95=None),
        dict(sufficient_support=False),
        dict(statistical_thresholds_met=False),
    ):
        with pytest.raises(ValueError):
            validate(criterion, "b", data | dict(overall=overall | change))
    for change in (
        dict(positive_lower_improvement_bound_required=1),
        dict(minimum_improvement=0.6),
        dict(minimum_per_outcome=True),
        dict(minimum_per_outcome=0),
        dict(minimum_per_outcome=counts[first] + 1),
    ):
        with pytest.raises(ValueError):
            validate(criterion, "b", data | dict(thresholds=data["thresholds"] | change))
    # Keep the overall total correct while one action or domain lacks support.
    overall["counts"] = (
        dict(idle=29, wait=31, submit_one=30, submit_pair=30) if queue else dict(met=89, missed=91)
    )
    with pytest.raises(ValueError):
        validate(criterion, "b", data)


def test_queue_and_schedule_thresholds_and_comparator_directions_differ():
    queue = model_control(True)
    for field, value in (
        ("minimum_macro_f1", 0.74),
        ("minimum_recall", 0.59),
        ("minimum_per_outcome", 29),
        ("minimum_improvement", 0.09),
    ):
        with pytest.raises(ValueError):
            validate("AI-01.independent", "b", queue | dict(thresholds=queue["thresholds"] | {field: value}))
    for change in (
        dict(majority=0.9),
        dict(majority=0.2),
        dict(min_recall=0.59),
        dict(min_recall=0.61),
        dict(min_recall=0.9),
        dict(score=0.74, min_recall=0.70, single=0.5, improvement=0.24),
    ):
        with pytest.raises(ValueError):
            validate("AI-01.independent", "b", queue | dict(overall=queue["overall"] | change))
    schedule = model_control(False)
    schedule["overall"].update(score=0.25, constant=0.5, improvement=0.25)
    with pytest.raises(ValueError):
        validate("advice.independent", "b", schedule)
    schedule["overall"].update(score=0.5, constant=0.25, improvement=0.25)
    with pytest.raises(ValueError):
        validate("advice.independent", "b", schedule)


def test_analysis_majority_may_be_a_minority_on_the_held_out_queue():
    data = model_control(True)
    # The constant chose idle on the analysis split. Held-out wait is more common.
    data["held_out"] = 150
    data["overall"].update(
        n=150,
        counts=dict(idle=30, wait=60, submit_one=30, submit_pair=30),
        majority=30 / (2 * (150 + 30)),
    )
    validate("AI-01.independent", "b", data)
    # A minimum recall of 0.6 caps even the strongest possible aggregate below 0.95.
    data["overall"].update(min_recall=0.6, score=0.95, improvement=0.95 - data["overall"]["single"])
    with pytest.raises(ValueError):
        validate("AI-01.independent", "b", data)


def test_five_session_accounting_is_strict():
    backend = ("ingestion", "processing", "persistence")
    stages = {
        s: dict(count=2 if s in backend else 10, median=1, p95=2, p99=4, maximum=99.9)
        for s in (*backend, "delivery", "visible", "total")
    }
    data = dict(summary=stages, sessions=5, missing=0, duplicates=0, breaches=0)
    validate("sync-latency", "b", data)
    for stage, field, value in (
        ("processing", "count", 1),
        ("total", "count", 5),
        ("delivery", "count", 0),
        ("visible", "p95", float("nan")),
        ("total", "maximum", 100),
        ("total", "median", 5),
    ):
        broken = deepcopy(data)
        broken["summary"][stage][field] = value
        with pytest.raises(ValueError):
            validate("sync-latency", "b", broken)
    with pytest.raises(ValueError):
        validate("sync-latency", "b", data | {"breaches": 1})
