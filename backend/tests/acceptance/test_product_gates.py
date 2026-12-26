"""Validator fixtures only. Never publish these as observed performance or a review."""

from copy import deepcopy

import pytest

from aimi.core.verification.product import PHASES, validate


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
            dict(
                implemented_by="a",
                approved=True,
                authorised_holdout=True,
                held_out=3,
                validation="validated",
                model_sha256="a" * 64,
                evaluation_sha256="b" * 64,
            ),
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
