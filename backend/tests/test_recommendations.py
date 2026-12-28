"""Model lineage, deterministic held-out evaluation, authorization and infeasible alternatives."""

import json
import sqlite3
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

import pytest
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_batches import candidates
from test_picture import stamp
from test_simulation_support import planning as planning

from aimi.core.http import Problem
from aimi.dt.options import learned
from aimi.dt.options.advice import model
from aimi.dt.options.advice_models import ModelEvidence
from aimi.dt.simulation.engine import MINUTE


def test_delay_buffer_counts_staff_waits_without_access_to_realised_delays(monkeypatch):
    steps = [dict(code=k, duration_min=5, staff=2, predecessors=[]) for k in "ABC"]
    conditions = dict(
        baseline_xt=9 * MINUTE,
        horizon_xt=69 * MINUTE,
        deadline_xt=30 * MINUTE,
        completion=list("ABC"),
        max_concurrent_staff=6,
        max_staff_min=100,
    )
    original = deepcopy((steps, conditions))
    simulate = learned.simulate
    projected = []

    def timetable_only(data):
        projected.append(data)
        # Deliberately omit the outcome, reasons, evidence and elapsed effort.
        return {"activities": simulate(data)["activities"]}

    monkeypatch.setattr(learned, "simulate", timetable_only)

    def buffer(*changes, **overrides):
        row = learned.features(steps, dict(conditions, **overrides), {}, changes)
        return dict(zip(learned.FEATURES, row, strict=True))["delay_buffer"]

    assert buffer() == 2 and not projected
    cap = dict(kind="headcount", people=3)
    assert buffer(cap) == 0.5  # 6 spare minutes over three sequential slots, centred at 1.5
    assert buffer(cap, dict(kind="duration", code="B", minutes=3)) == -0.5
    assert projected[-1]["conditions"]["changes"] == []
    assert [step["duration_min"] for step in projected[-1]["plan"]] == [5, 8, 5]
    assert buffer(dict(kind="headcount", people=4), deadline_xt=21 * MINUTE) == -0.5
    assert buffer(max_staff_min=36) == -0.5
    assert buffer(max_concurrent_staff=1) == -2
    assert buffer(horizon_xt=13 * MINUTE) == -2
    assert (steps, conditions) == original


def test_delay_buffer_uses_known_resource_state_and_declared_deadlines():
    steps = [
        dict(code="A", duration_min=5, staff=2, predecessors=[], required_refs=["desk"], accepts_limited=True),
        dict(code="B", duration_min=5, staff=1, predecessors=["A"]),
        dict(code="C", duration_min=9, staff=1, predecessors=["B"]),
    ]
    c = dict(
        baseline_xt=0,
        horizon_xt=60 * MINUTE,
        deadline_xt=14 * MINUTE,
        completion=["B"],
        max_concurrent_staff=6,
        max_staff_min=None,
    )
    index = learned.FEATURES.index("delay_buffer")
    assert learned.features(steps, c, {"desk": "known_limited"})[index] == 0.5
    assert learned.features(steps, c, {"desk": "unknown"})[index] == -2
    assert learned.features(steps, c, {"desk": "known_unavailable"})[index] == -2
    assert learned.features(steps, dict(c, horizon_xt=22 * MINUTE), {"desk": "known_available"})[index] == -0.5


def test_previous_saved_recommendation_survives_model_change(planning, monkeypatch):
    from aimi.dt.options import advice

    x = planning
    body = candidates(x)
    file = Path(__file__).resolve().parents[2] / "docs/measurements/schedule-v2-mvp.json"
    previous = json.loads(file.read_bytes())
    features = learned.features
    with monkeypatch.context() as old:
        # Reproduce the prior deployed package and its eight input columns.
        old.setattr(learned, "VERSION", previous["model"]["version"])
        old.setattr(learned, "fitted", lambda: deepcopy(previous["model"]))
        old.setattr(learned, "FEATURES", learned.FEATURES[:-1])
        old.setattr(learned, "features", lambda *args: features(*args)[:-1])
        old.setattr(advice, "MODEL_SHA256", previous["model_sha256"])
        old.setattr(advice, "_feature_bounds", advice._feature_bounds.__wrapped__)
        historic = x.request("/recommendations", body)
    current = x.request("/recommendations", body)
    assert historic["model"]["version"] == "schedule-logit-2"
    assert current["model"]["version"] == "schedule-logit-3"
    assert historic["input_sha256"] == current["input_sha256"]
    assert historic["model_sha256"] != current["model_sha256"]
    assert "delay_buffer" not in historic["candidates"][0]["features"]
    assert "delay_buffer" in current["candidates"][0]["contributions"]
    # The response envelope tracks the exercise, while the saved evidence
    # (including the old winner and scores) stays fixed.
    assert current["seq"] == historic["seq"] + 1
    assert x.request("/recommendations/" + historic["id"]) == {**historic, "seq": current["seq"]}
    assert x.request("/recommendations/" + current["id"]) == current
    assert x.request("/decisions")["total"] == 0


def test_cutoff_margin_counts_shared_required_work_once_and_reacts_to_shortages():

    # A precedes B and C, but D only needs to fit the overall horizon.
    steps = [
        dict(code=code, duration_min=10, staff=2, predecessors=prior)
        for code, prior in [("A", []), ("B", ["A"]), ("C", ["A"]), ("D", [])]
    ]
    constraints = dict(
        baseline_xt=3 * MINUTE,
        horizon_xt=83 * MINUTE,
        deadline_xt=33 * MINUTE,
        completion=["B", "C"],
        max_concurrent_staff=2,
        max_staff_min=160,
    )

    def margin(changes=()):
        row = learned.features(steps, constraints, {}, changes)
        return dict(zip(learned.FEATURES, row, strict=True))["tightest_margin"]

    assert margin() == 0  # all 60 available staff-minutes needed before the deadline
    assert margin([dict(kind="headcount", people=1)]) == -0.5
    assert margin([dict(kind="duration", code="D", minutes=20)]) == 0
    assert margin([dict(kind="duration", code="A", minutes=10)]) == -0.25
    assert margin() == 0
    assert all(step["duration_min"] == 10 for step in steps)


def test_advice_lineage_and_support(planning, monkeypatch):
    x = planning
    body = candidates(x)
    path = "/recommendations"
    result = x.request(path, body)
    assert result["recommended_option_version_id"] in body["option_version_ids"]
    assert result["approval_required"] and "Unvalidated" in result["validation_state"]
    saved = x.request(path + "/" + result["id"])
    assert saved == result
    assert saved["case_count"] == 5
    assert x.request(path)["items"][0]["id"] == result["id"]
    assert x.request(path, body)["result_sha256"] == saved["result_sha256"]
    fast, lean = result["candidates"]
    assert fast["staff_margin_min"] == 30 and lean["staff_margin_min"] == 75
    assert fast["score"] != lean["score"] and fast["score_min"] < fast["score_max"]
    assert "mean model score" in result["explanation"]
    assert "staff-minutes of budget" in result["explanation"]
    assert "mean log-odds contributions" in result["explanation"]
    assert "lowest and highest case scores" in result["explanation"]
    assert sum(r["staff_min"] for r in fast["timeline"]) == 120
    assert fast["contributions"].keys() == fast["features"].keys()
    assert len(saved["baseline_sha256"]) == len(saved["case_set_sha256"]) == 64
    with pytest.raises(sqlite3.IntegrityError, match="IMMUTABLE_ANALYSIS"):
        x.db.execute("UPDATE dt_recommendation SET model_json='{}' WHERE id=?", (result["id"],))
    lower = x.request(path, dict(body, max_staff_min=90))
    assert lower["recommended_option_version_id"] == lean["option_version_id"]
    assert not lower["candidates"][0]["feasible"]
    assert lower["candidates"][0]["score"] != fast["score"]
    low_staff = x.request(path, dict(body, max_concurrent_staff=3))
    assert low_staff["candidates"][0]["score"] != fast["score"]
    assert low_staff["recommended_option_version_id"] == lean["option_version_id"]
    earlier = x.request(path, dict(body, deadline_xt=stamp(50)))
    assert earlier["recommended_option_version_id"] == fast["option_version_id"]
    assert earlier["candidates"][1]["score"] != lean["score"]
    unsupported = x.request(path, dict(body, deadline_xt=stamp(110)))
    assert unsupported["recommended_option_version_id"] is None
    assert all(v["limitations"] and v["support"] == "insufficient_support" for v in unsupported["candidates"])
    restricted = x.request(path, dict(body, baseline_id=x.restricted["id"]))
    assert restricted["recommended_option_version_id"] is None
    assert all(not v["feasible"] for v in restricted["candidates"])
    assert restricted["candidates"][0]["features"]["unavailable"] == 1
    x.request(path, dict(body, option_version_ids=[lean["option_version_id"]]), 422)
    x.request(path, dict(body, option_version_ids=["foreign", lean["option_version_id"]]), 404)
    x.request(path, body, 409, headers={"X-Generation": "old"})
    x.client.cookies.set("aimi_session", "owner")
    x.request(path, body, 403)
    x.client.cookies.set("aimi_session", "author")
    monkeypatch.setattr(learned, "fitted", lambda: {"invalid": True})
    assert x.request(path, body, 503)["code"] == "MODEL_UNAVAILABLE"
    assert x.request(path + "/" + result["id"])["model_sha256"] == result["model_sha256"]
    x.db.execute("UPDATE dt_exercise SET clock_xt=0 WHERE id=?", (x.g,))
    x.request(path, body, 422)


def test_recommendation_replay_checks_ordered_links_without_retraining(planning, monkeypatch):
    from aimi.core.recovery.generations import Candidate
    from aimi.dt.options.advice import saved

    x = planning
    body = candidates(x)
    result = x.request("/recommendations", body)
    monkeypatch.setattr(learned, "fitted", lambda: pytest.fail("Archived replay must use its saved model"))
    # A real restore changes operational primary keys. The frozen plan and
    # scores must still match each replacement link in the restored scope.
    archive = Candidate.stage(x.db, x.xid, x.g)
    with x.db:
        x.db.execute("BEGIN IMMEDIATE")
        x.db.execute("PRAGMA defer_foreign_keys=ON")
        archive.insert(x.db)
    restored = saved(x.db, archive.generation, archive.tables["dt_recommendation"][0]["id"])
    assert restored["result_sha256"] == result["result_sha256"]
    assert restored["recommended_option_version_id"] not in body["option_version_ids"]
    assert [row["score"] for row in restored["candidates"]] == [row["score"] for row in result["candidates"]]
    # Simulate a damaged set of archive links without disabling immutability
    # or changing the genuine recommendation or any of its three digests.
    bad = str(uuid4())
    x.db.execute(
        """INSERT INTO dt_recommendation
           SELECT ?,exercise_id,baseline_id,objective_id,case_set_id,inputs_json,result_json,model_json,
                  model_sha256,input_sha256,result_sha256,created_by,created_at,data_origin
           FROM dt_recommendation WHERE id=?""",
        (bad, result["id"]),
    )
    x.db.execute(
        """INSERT INTO dt_recommendation_option SELECT ?,option_version_id,1-ordinal
           FROM dt_recommendation_option WHERE recommendation_id=?""",
        (bad, result["id"]),
    )
    assert x.request("/recommendations/" + bad, expected=409)["code"] == "ADVICE_INTEGRITY"
    assert x.request("/recommendations/" + result["id"])["result_sha256"] == result["result_sha256"]
    assert x.request("/decisions")["total"] == 0


def test_grouped_evaluation_and_model_validation(monkeypatch):
    data = model()
    training = set(data["training_groups"])
    test = set(data["held_out_groups"])
    assert not training & test and len(training | test) == learned.GROUPS
    stats = data["validation"]
    assert stats["held_out_count"] == 144 and stats["training_count"] == 576
    assert stats["lower_95"] < stats["brier"] < stats["upper_95"] < stats["baseline_brier"]
    assert all(v["n"] == 48 and v["brier"] < v["baseline_brier"] for v in stats["domains"].values())
    assert data == ModelEvidence.model_validate(learned.fitted.__wrapped__()).model_dump()
    monkeypatch.setattr(learned, "fitted", lambda: dict(data, held_out_groups=[1]))
    with pytest.raises(Problem):
        model()


@pytest.mark.parametrize(
    "change",
    [
        lambda m: m.update(seed=0),
        lambda m: m.update(data_sha256="unidentified"),
        lambda m: m.update(data_sha256="0" * 64),
        lambda m: m.update(preprocessing="Unverified prediction features"),
        lambda m: m["coefficients"].update(intercept=m["coefficients"]["intercept"] + 1),
        lambda m: m["validation"].update(outliers=m["validation"]["outliers"] + 1),
        lambda m: m["training_groups"].append(m["training_groups"][0]),
        lambda m: m["held_out_groups"].pop(),
        lambda m: m["validation"].update(held_out_count=1),
        lambda m: m["validation"].update(upper_95=0.0),
        lambda m: m["validation"].update(outliers=-1),
        lambda m: m["validation"]["domains"].pop("allocation"),
        lambda m: m["validation"]["domains"]["service"].update(n=0),
        lambda m: m["validation"]["domains"]["service"].update(brier=0.0),
        lambda m: m["coefficients"].update(intercept=float("nan")),
    ],
)
def test_inconsistent_schedule_model_metadata_fails_closed(monkeypatch, change):
    # model() returns a detached representation. Never modify the training cache.
    candidate = model()
    change(candidate)
    monkeypatch.setattr(learned, "fitted", lambda: candidate)
    with pytest.raises(Problem) as error:
        model()
    assert error.value.status == 503 and error.value.code == "MODEL_UNAVAILABLE"


def test_out_of_support_schedule_cannot_win_nominal_partial_success():
    from aimi.dt.options.advice import rank

    cases = dict(count=1, input_sha256="1" * 64, cases=[dict(changes=[dict(kind="headcount", people=2)])])
    plans = [
        dict(
            option_name="Unfinished optional service",
            assumptions=[],
            availability={},
            conditions=dict(
                baseline_xt=0,
                horizon_xt=30 * MINUTE,
                deadline_xt=30 * MINUTE,
                completion=["A"],
                max_concurrent_staff=2,
                max_staff_min=None,
                baseline_sha256="2" * 64,
            ),
            plan=[
                dict(code="A", staff=1, duration_min=5, predecessors=[], required_refs=[]),
                dict(code="B", staff=1, duration_min=50, predecessors=[], required_refs=[]),
            ],
        )
    ]
    compared = rank(plans, cases, model())
    assert compared["winner"] is None
    row = compared["candidates"][0]
    assert row["reasons"] == ["incomplete_activity"] and not row["feasible"]
    assert len(row["limitations"]) == 4


def test_nominal_success_cannot_hide_unsupported_case_features_or_horizon():
    from aimi.dt.options.advice import rank

    plan = dict(
        option_name="Service",
        assumptions=[],
        availability={},
        conditions=dict(
            baseline_xt=0,
            horizon_xt=60 * MINUTE,
            deadline_xt=40 * MINUTE,
            completion=["C"],
            max_concurrent_staff=6,
            max_staff_min=150,
            baseline_sha256="2" * 64,
        ),
        plan=[
            dict(code=code, staff=2, duration_min=10, predecessors=prior, required_refs=[])
            for code, prior in [("A", []), ("B", ["A"]), ("C", ["B"])]
        ],
    )
    dataset = dict(count=2, input_sha256="1" * 64, cases=[dict(changes=[]), dict(changes=[])])
    fitted = model()
    supported = rank([plan, dict(plan, option_name="Identical")], dataset, fitted)
    assert supported["winner"] == 0 and "submission order" in supported["explanation"]
    for change, term in [
        (dict(kind="duration", code="A", minutes=500), "deadline slack"),
        (dict(kind="headcount", people=1), "concurrent staff"),
    ]:
        dataset["cases"][1]["changes"] = [change]
        result = rank([plan], dataset, fitted)
        row = result["candidates"][0]
        assert result["winner"] is None and result["approval_required"]
        assert row["feasible"] and row["support"] == "insufficient_support"
        assert "1 of 2" in row["limitations"][0] and term in row["limitations"][0]
        assert row["score_min"] < row["score_max"]
    dataset["cases"][1]["changes"] = []
    plan["conditions"]["horizon_xt"] = 106 * MINUTE
    result = rank([plan], dataset, fitted)
    assert result["winner"] is None
    assert "horizon" in result["candidates"][0]["limitations"][0]
