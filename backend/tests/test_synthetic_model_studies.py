"""Reproduce the aggregate reports from the pinned local models without operator data."""

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import check_queue_scenarios as desk  # noqa: E402
import compare_schedule_models as schedules  # noqa: E402


def evidence(name):
    return json.loads((ROOT / "docs/measurements" / name).read_bytes())


@pytest.mark.parametrize("version", [2, 3])
def test_published_model_comparisons_reproduce_all_pairs_and_coefficients(version):
    original = evidence(f"schedule-v{version}-mvp.json")
    original.pop("measured_utc")
    actual = schedules.compare(version)
    assert actual == original
    assert actual["synthetic_only"] and not actual["independent_validation"]
    if version == 3:
        total = actual["results"]["all"]
        assert total["groups"] == 4320 and total["cases"] == 8640
        assert total["paired_group_95"][0] > 0
        for group in ("all", "allocation", "readiness", "service"):
            sample = actual["results"][group]
            assert sample["v3"]["brier"] < sample["v2"]["brier"]
            for key in ("v2", "v3"):
                measures = sample[key]
                assert sum(measures["ordering"].values()) == sample["groups"]
                assert sum(b["n"] for b in measures["bins"]) == sample["cases"]


def test_queue_report_matches_both_installed_packages_and_every_replayed_trace():
    assert desk.run() == evidence("queue-synthetic-mvp.json")


def test_summary_requires_pairs_and_separates_ties_equal_outcomes_and_wrong_order():
    rows = [
        (1, 0, 1, 1),
        (1, 1, 0, 0),
        (2, 0, 0.5, 0),
        (2, 0, 0.5, 1),
        (3, 0, 0, 0),
        (3, 0, 0, 0),
    ]
    actual = schedules.summary(rows, version=3)
    assert actual["v2"]["ordering"]["preferred_missed"] == 1
    assert actual["v3"]["ordering"] == dict(preferred_met=1, preferred_missed=0, tied_scores=1, same_outcome=1)
    assert actual["v3"]["mean_absolute_calibration_gap"] == 0
    assert actual["v3"]["bins"][9]["n"] == 1
    assert actual["v3"]["bins"][1]["mean"] is None
    with pytest.raises(ValueError, match="both allocations"):
        schedules.summary(rows[:-1])
    with pytest.raises(ValueError, match="Invalid schedule"):
        schedules.calibration([(float("nan"), 1)])
