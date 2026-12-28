"""Regression checks for the synthetic service desk QA tool and its independent accounting."""

import sys
from pathlib import Path

import pytest

from aimi.dt.adversary import model
from aimi.dt.picture.common import checksum

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools"))
import check_queue_scenarios as qa  # noqa: E402


def test_same_seed_repeats_without_claiming_approval_or_accuracy():
    report = qa.run(count=32)
    assert qa.run(count=32) == report
    assert report["origin"] == "synthetic_qa" and report["release"] == "hold"
    assert report["validation_status"] == "Unvalidated" and not report["independent_validation"]
    assert report["paired_cases"] == 32
    assert 0 < report["pairs_with_distinct_actions"] < 32
    assert set(report["versions"]) == {"1.0.0", "1.1.0"}
    for version, summary in report["versions"].items():
        assert summary["model_sha256"] == model.PINS[version]
        assert summary["worker_runs"] == summary["matching_replays"] == 32
        assert summary["steps"] == sum(summary["actions"].values())
        assert set(summary["actions"]) == {"idle", "wait", "submit_one", "submit_pair"}
    counts = report["observation_counts"]
    assert all(counts[key] > 0 for key in ("conflicted", "unreported", "delayed_receipt", "expires_at_capture"))
    assert list(qa.scenarios(1, 8)) != list(qa.scenarios(2, 8))


def test_pair_boundary_expiry_and_arrivals_are_explicit():
    maximum, empty, two, three = qa.scenarios(1, 4)
    for version, served in [("1.0.0", [2, 0, 0]), ("1.1.0", [1, 1, 0])]:
        package = model.load(version).metadata()
        traces = []
        for case in (maximum, empty, two, three):
            data = dict(case, model=package)
            output = model.simulate(data)
            qa.check_trace(data, output)
            traces.append(output["trace"])
        full, idle, pair, later = traces
        assert len(full) == 60 and full[-1]["remaining"] == 1000 + 59 * 100 - 1
        assert [row["action"] for row in idle] == ["idle"]
        assert [row["available"] for row in pair] == [2, 2, 0]
        assert [row["served"] for row in pair] == served
        assert [row["action"] for row in later] == ["idle", "submit_pair", "submit_pair", "wait"]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("action", "idle"),
        ("remaining", 4),
        ("available", 3),
        ("excluded", 1),
        ("basis", "recorded"),
        ("instant_xt", "2026-01-01T00:00:00Z"),
        ("reason", "  "),
    ],
)
def test_oracle_detects_inconsistent_steps_even_with_a_matching_digest(field, value):
    data = dict(list(qa.scenarios(1, 4))[2], model=model.load("1.1.0").metadata())
    output = model.simulate(data)
    output["trace"][0][field] = value
    output["result_sha256"] = checksum(output["trace"])
    with pytest.raises(ValueError, match="mismatch at minute 0"):
        qa.check_trace(data, output)


def test_worker_replay_disagreement_stops_report(monkeypatch):
    evaluate = qa.jobs.evaluate

    def changed(frozen):
        result = evaluate(frozen)
        result["trace"].pop()
        return result

    monkeypatch.setattr(qa.jobs, "evaluate", changed)
    with pytest.raises(ValueError, match="Worker and replay disagree"):
        qa.run(count=4)
