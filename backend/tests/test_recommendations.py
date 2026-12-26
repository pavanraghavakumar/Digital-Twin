"""Model lineage, deterministic held-out evaluation, authorization and infeasible alternatives."""

import sqlite3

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
    from aimi.dt.simulation.engine import MINUTE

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
