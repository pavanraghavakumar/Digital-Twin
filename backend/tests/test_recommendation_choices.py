"""Check the recommendation path separately from candidate classification accuracy."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

import check_recommendation_choices as choices  # noqa: E402


def test_all_published_pairs_reproduce_choices_and_reconcile_misses():
    report = choices.run()
    assert report == json.loads((ROOT / "docs/measurements/recommendation-choices.json").read_bytes())
    assert report["origin"] == "synthetic_qa" and report["validation_status"] == "Unvalidated"
    assert report["release"] == "hold" and not report["independent_validation"]
    assert set(report["results"]) == {"all", "readiness", "allocation", "service"}
    assert report["results"]["all"]["groups"] == 4320
    for row in report["results"].values():
        issued = row["recommended"]
        assert row["zero_eligible"] + issued["n"] == row["groups"]
        assert row["one_eligible"] + row["two_eligible"] == row["coverage"]["issued"] == issued["n"]
        for key in ("met", "missed", "n"):
            assert row["below_0_5"][key] + row["at_least_0_5"][key] == issued[key]
        assert issued["missed"] == (
            row["misses_neither_plan_met"]
            + row["misses_ineligible_alternative_met"]
            + row["avoidable_misses"]
        )
        comparison = row["two_eligible_comparison"]
        assert comparison["n"] == row["two_eligible"]
        assert comparison["model_met"] + row["one_eligible_attainment"]["met"] == issued["met"]
        assert comparison["model_only_met"] - comparison["least_effort_only_met"] == (
            comparison["model_met"] - comparison["least_effort_met"]
        )
    example = report["diagnostic"]
    assert example["winner_index"] == 1 and example["scores"][1] > example["scores"][0]
    assert example["met"] == [50, 32] and example["draws"] == 125


def test_abstentions_ineligible_successes_and_the_score_boundary_stay_distinct():
    row = choices.summary(
        [
            choices.Choice(0, 1, None, None, None),
            choices.Choice(1, 1, 0.49, False, False),
            choices.Choice(2, 1, 0.5, False, True),
            choices.Choice(2, 0, 0.2, False, False),
        ]
    )
    assert row["abstained_with_success"] == row["misses_ineligible_alternative_met"] == 1
    assert row["avoidable_misses"] == row["misses_neither_plan_met"] == 1
    assert row["below_0_5"]["missed"] == 2 and row["at_least_0_5"]["missed"] == 1
    assert row["two_eligible_comparison"]["paired_gain"] == -0.5
    empty = choices.summary([choices.Choice(0, 0, None, None, None)])
    assert empty["recommended"]["fraction"] is empty["recommended"]["wilson_95"] is None
    assert empty["two_eligible_comparison"]["paired_gain"] is None


def test_replaying_different_hidden_delays_leaves_the_nominal_pair_and_ranking_unchanged():
    seed, group = choices.DIAGNOSTIC
    _, _, plans, conditions, availability, _ = next(
        row for row in choices.learned.scenario_pairs(seed) if row[0] == group
    )
    inputs = plans, conditions, availability
    original = choices.checksum(inputs)
    model = choices.advice.model()
    ranked = choices.rank_pair(*inputs, model)
    assert choices.outcomes(*inputs, [0, 0, 0]) == [True, True]
    assert choices.outcomes(*inputs, [4, 4, 4]) == [False, False]
    assert choices.checksum(inputs) == original
    assert choices.rank_pair(*inputs, model) == ranked
