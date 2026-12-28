"""Exercise the actual signed-in app, independent owner, service feed, worker and review."""

from collections import Counter
from contextlib import ExitStack
from copy import deepcopy
from pathlib import Path

import pytest
import test_wave3
from test_decision_path import complete, control, simulate, speed

from aimi.dt.packages import build_package, seed_examples, unpack
from aimi.dt.training import APPROVED_SERVICE, validate_training
from aimi.dt.yard import bounds, digest, indexes, levels, pose
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish

ROOT = Path(__file__).resolve().parents[2] / "fixtures"


@pytest.fixture
def trial(tmp_path, monkeypatch):
    def training(path):
        return seed_examples(path, include_training=True)[-2:]

    monkeypatch.setattr(test_wave3, "seed_examples", training)
    with ExitStack() as stack:
        d = test_wave3.Demo(stack, tmp_path / "aimi.sqlite")
        d.air = d.north
        d.port = d.yard
        yield d


def freeze(d, name, *, automatic_study=False):
    snap = d.call("/baselines", dict(name=name, assumption_ids=[]))
    objective = d.call("/objectives")["items"][0]
    horizon = "2026-12-25T" + ("14:30:00Z" if d.north == d.air else "11:45:00Z")
    return [
        simulate(
            d,
            dict(
                baseline_id=snap["id"],
                objective_id=objective["id"],
                option_version_id=opt["head"]["id"],
                horizon_xt=horizon,
                automatic_study=automatic_study,
            ),
        )
        for opt in d.call("/options")["items"]
    ]


def test_cloud_receipt_window_and_frozen_runs(trial):
    d = trial
    speed(d, 4)

    def check(t, state):
        control(d)
        complete(d, "14:" + t)
        area = d.call("/areas")["items"][0]
        row = next(
            r for r in d.call("/areas/" + area["id"] + "/scene")["records"] if r["exercise_ref"] == "POST-01"
        )
        assert row["freshness"] == state
        return row

    assert check("05", "current")["age_ms"] == 300000
    assert check("06", "stale")["age_ms"] == 360000
    assert check("07", "stale")["observed_xt"].endswith("14:00:00.000Z")
    before = freeze(d, "Blocked at 14:07")
    assert len(before) == 2
    assert all(r["completion_xt"] is None and not r["objective_met"] for r in before)
    row = check("08", "current")
    assert row["received_xt"].endswith("14:08:00.000Z") and row["age_ms"] == 120000
    after, rapid = sorted(
        freeze(d, "Received at 14:08", automatic_study=True), key=lambda r: r["staff_min"], reverse=True
    )
    assert after["objective_met"] and after["completion_xt"].endswith("14:10:00.000Z")
    assert rapid["objective_met"] and rapid["completion_xt"].endswith("14:09:00.000Z")
    assert (after["staff_min"], rapid["staff_min"]) == (2, 1)
    for original in before:
        assert d.call("/runs/" + original["id"])["completion_xt"] is None
    path = "/runs/" + after["id"] + "/automatic-study"
    analysis = d.call(path)
    assert analysis["state"] == "running" and analysis["pending"] == analysis["total"] == 48
    assert set(analysis["run_ids"]) == {rapid["id"], after["id"]}
    jobs = Counter()
    while job := claim(d.db, now=lambda: d.stamp + 100):
        jobs[job.kind] += 1
        result = evaluate(job.kind, job.payload_json)
        assert finish(d.db, job, result, now=lambda: d.stamp + 101) == "succeeded"
    assert jobs == {"dt.run": 48, "dt.advice": 1}
    done = d.call(path)
    assert done["state"] == "complete" and done["evaluated"] == 48 and done["recommendation_id"]
    past = d.call(
        "/scenes/cloud-field/tracks?from_xt=2026-12-25T14:00:00Z&to_xt=2026-12-25T14:08:00Z&at_xt=2026-12-25T14:07:00Z&limit=200"
    )
    assert [r["observed_xt"][-13:] for r in past["items"] if r["exercise_ref"] == "POST-01"] == [
        "14:00:00.000Z"
    ]
    assert d.call("/status", exercise=d.port)["clock_xt"].endswith("11:00:00.000Z")


def test_port_decision_bound_to_four_staff_only(trial):
    d = trial
    d.north = d.port
    late, early = sorted(freeze(d, "Berth available"), key=lambda r: r["staff_min"], reverse=True)
    assert (
        late["staff_min"] == 84
        and late["completion_xt"].endswith("11:28:00.000Z")
        and not late["objective_met"]
    )
    assert (
        early["staff_min"] == 80
        and early["completion_xt"].endswith("11:20:00.000Z")
        and early["objective_met"]
    )
    ids = [late["id"], early["id"]]
    comparison = d.call(
        "/comparisons", dict(name="Same berth and horizon", reference_run_id=late["id"], run_ids=ids)
    )
    owner = d.client("demo-owner")

    def approval(run):
        return dict(
            comparison_id=comparison["id"],
            primary_run_id=run["id"],
            option_version_id=run["option_version_id"],
            run_ids=ids,
            rationale="Service before the deadline within both caps.",
            outstanding_assumptions=[],
            reconsider_condition="Reconsider if berth is unavailable.",
        )

    wrong = d.call("/decisions", approval(late), client=owner)
    assert control(d, code=409)["code"] == "EXECUTION_UNAVAILABLE"
    approved = d.call(
        "/decisions",
        approval(early)
        | dict(supersedes_decision_id=wrong["id"], revision_reason="Use the four person option."),
        client=owner,
    )
    speed(d, 4)
    control(d)
    assert not d.db.execute("SELECT 1 FROM dt_outcome").fetchone()
    complete(d, "11:22")
    path = "/decisions/" + approved["id"]
    (attempt,) = d.call(path + "/executions")["items"]
    result = d.call(path + "/review?execution_id=" + attempt["id"])
    assert attempt["run_id"] == early["id"] and attempt["state"] == "completed"
    assert (
        result["delta_min"],
        result["delta_staff_min"],
        result["actual_staff_min"],
        result["remaining_min"],
    ) == (2, 8, 88, 3)
    assert result["objective_met"] and result["actual_finish_xt"].endswith("11:22:00.000Z")
    assert result["activities"][0]["source_report_id"]
    assert not d.call("/decisions/" + wrong["id"] + "/executions")["items"]
    assert d.call("/status", exercise=d.air)["clock_xt"].endswith("14:00:00.000Z")


@pytest.mark.parametrize("code", ["EX-AIR-01", "EX-PORT-01"])
def test_historical_training_package_remains_exact(code, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT.parent / "tools"))
    from training_build import package

    historical = package(code == "EX-AIR-01", version="1.0.0")
    manifest = dict(format_version="2.4", files=[name + ".json" for name in historical])
    validate_training(historical["scene"], historical, manifest)
    historical["exercise"]["version"] = "1.1.0"
    with pytest.raises(ValueError):
        validate_training(historical["scene"], historical, manifest)


@pytest.mark.parametrize("code", ["EX-AIR-01", "EX-PORT-01"])
def test_training_inventory_clips_attachments_and_tampering(code):
    package = unpack(build_package(ROOT / code))
    data = package.content
    scene = data["scene"]
    actors, models = indexes(scene)
    assert len(actors) == len(scene["actors"]) and len(models) == len(scene["families"])
    assert sum(models[a["model_key"]]["category"] == "person" for a in actors.values()) == 8
    assert sum(models[a["model_key"]]["category"] == "vehicle" for a in actors.values()) == (
        8 if code == "EX-AIR-01" else 9
    )
    assert {a["exercise_ref"] for a in actors.values() if a["basis"] == "recorded"} == {
        r["exercise_ref"] for r in data["records"]
    }
    count = Counter(a["model_key"] for a in actors.values())
    if code == "EX-AIR-01":
        assert count == {
            "airfield": 1,
            "runway": 1,
            "apron": 1,
            "taxiways": 2,
            "hangar": 2,
            "helipad": 2,
            "drone-pad": 1,
            "control": 1,
            "weather": 1,
            "cart": 1,
            "radar": 1,
            "panel": 1,
            "communications": 2,
            "dish": 1,
            "post": 2,
            "sensor": 3,
            "console": 2,
            "jet": 2,
            "transport": 1,
            "utility": 1,
            "rescue": 1,
            "survey": 1,
            "quad": 2,
            "person": 8,
            "annotation": 1,
        }
        extension = scene["return_track"]
        assert extension[0]["at"] == 90 and extension[0]["start"] == actors["LIFT"]["states"][-1]["end"]
        assert extension[-1]["end"] == actors["LIFT"]["states"][0]["start"]
        assert extension[-1]["at"] + extension[-1]["duration"] == 130
        assert all(
            s["end"] == t["start"] and s["at"] + s["duration"] == t["at"]
            for s, t in zip(extension, extension[1:])
        )
        assert all(pose(actors, models, k, t)[2] >= 0 for k in actors for t in (0, 9, 14, 37, 56, 85, 90))
        for key in ["PILOT-1", "PILOT-2", "PILOT-3"]:
            transfer = actors[key]["states"][-1]
            assert transfer["attachment"] == "cockpit"
            assert pose(actors, models, transfer["parent"], transfer["at"])[2] == 0
        annotations = [r for u in data["updates"] for r in u["reports"] if r["shared_ref"] == "IMAGERY"]
        assert {r["source"] for r in annotations} == {"SAT", "AERIAL"}
        assert {r["received_xt"] for r in annotations} == {"2026-12-25T14:21:30Z"}
    else:
        assert count == {
            "pier": 2,
            "coast": 1,
            "base": 1,
            "office": 1,
            "warehouse": 1,
            "dry-dock": 1,
            "lighthouse": 1,
            "observation": 1,
            "buoy": 4,
            "support": 1,
            "tug": 1,
            "training-ship": 1,
            "patrol": 2,
            "cargo": 1,
            "carrier-deck": 1,
            "jet": 1,
            "submarine": 1,
            "crane": 1,
            "sling": 1,
            "container": 1,
            "person": 8,
            "console": 1,
        }
        assert data["updates"][0]["approved_service"] == APPROVED_SERVICE
        assert [s["parent"] for s in actors["LOAD"]["states"]] == ["SUPPORT", "SLING", None]
        assert [pose(actors, models, "SUB", t)[2] for t in (22, 34, 44, 56)] == [0, -7, -9, 0]
        assert actors["DECK-PLANE"]["states"][0]["parent"] == "CARRIER"
        assert pose(actors, models, "SUPPORT", 40) == pose(actors, models, "SUPPORT", 47)
    near = sum(models[a["model_key"]]["levels"]["near"]["triangles"] for a in actors.values())
    assert near == (9264 if code == "EX-AIR-01" else 6824)
    for model in models.values():
        assert model["approval"] == "pending" and model["usage_rights"] == "original-local-trial"
        assert levels(model["parts"]) == model["levels"] and bounds(model["parts"]) == model["bounds"]
        assert digest({k: v for k, v in model.items() if k != "sha256"}) == model["sha256"]
    for key, a in actors.items():
        states = a["states"]
        assert states[0]["at"] == 0 and states[-1]["at"] + states[-1]["duration"] == 90
        for prior, s in zip(states, states[1:]):
            assert s["at"] == prior["at"] + prior["duration"] and s["caption"] and s["still"]
            old = pose(actors, models, key, s["at"] - 0.00001)
            current = pose(actors, models, key, s["at"])
            assert current[:3] == pytest.approx(old[:3], abs=0.001), (key, s["at"], old, current)
            assert abs((current[3] - old[3] + 180) % 360 - 180) < 0.001, (key, s["at"], old, current)
    modified = deepcopy(scene)
    modified["actors"][0]["states"][0]["caption"] = "Replaced"
    with pytest.raises(ValueError):
        validate_training(modified, data, package.manifest)
    edited = deepcopy(data)
    edited["updates"][0]["reports"][0]["external_ref"] = "replacement"
    with pytest.raises(ValueError):
        validate_training(scene, edited, package.manifest)
