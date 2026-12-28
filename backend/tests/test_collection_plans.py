"""Exercise the authored collection through the real package, picture, solver and model paths."""

import sys
from contextlib import closing
from pathlib import Path
from time import time_ns
from types import SimpleNamespace

import pytest

from aimi.core.db import connect
from aimi.dt.batches.cases import materialize, persist
from aimi.dt.batches.models import SampleInput
from aimi.dt.batches.routes import common_inputs, realised
from aimi.dt.collection import CODES
from aimi.dt.options.advice import model, rank
from aimi.dt.options.search import search
from aimi.dt.packages import build_package, seed_examples, unpack
from aimi.dt.picture.baseline import capture
from aimi.dt.picture.common import iso
from aimi.dt.picture.ingest import ingest
from aimi.dt.picture_import import scenario
from aimi.dt.simulation.engine import MINUTE, simulate
from aimi.dt.simulation.inputs import prepare

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import exercise_collection as collection  # noqa: E402


@pytest.fixture(scope="module")
def installed(tmp_path_factory):
    path = tmp_path_factory.mktemp("collection") / "demo.sqlite"
    seed_examples(path, include_collection=True)
    with closing(connect(path)) as db:
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not db.execute("PRAGMA foreign_key_check").fetchone()
    return path, model()


def test_bundles_match_repeatable_generator():
    exercises = collection.EXERCISES
    assert len(CODES) == len(exercises) == 10
    assert tuple(f"EX-{ex.slug}-01" for ex in exercises) == CODES
    for attr in ("title", "area", "objective", "route", "seed", "disruption"):
        assert len({getattr(ex, attr) for ex in exercises}) == len(exercises)
    for code, ex in zip(CODES, exercises, strict=True):
        folder = collection.ROOT / code
        package = unpack(build_package(folder))
        assert package.code == code
        assert package.checksum == unpack(build_package(folder)).checksum
        expected = {
            f"{name}.json": collection.serialize(document).encode()
            for name, document in collection.documents(ex).items()
        }
        assert {name: raw.replace(b"\r\n", b"\n") for name, raw in package.files.items()} == expected
        check_recorded_outcomes(package.content)


def test_training_briefs_cover_all_domains_and_identify_the_correct_exercise():
    exercises = collection.EXERCISES
    assert {collection.TRAINING[ex.slug][0] for ex in exercises} == {
        "land",
        "air",
        "maritime",
        "logistics",
        "equipment",
        "multi-domain",
    }
    assert len({collection.TRAINING[ex.slug][1] for ex in exercises}) == len(exercises)
    for ex in exercises:
        data = collection.documents(ex)
        info = data["exercise"]
        assert info["version"] == "1.1.0" and info["data_origin"] == "synthetic"
        assert info["training_domain"] == collection.TRAINING[ex.slug][0]
        brief = info["instructions"]
        assert brief.startswith("Fictional defence readiness exercise")
        assert brief == data["reports"][0]["summary"] and len(brief) <= 1000
        assert all(
            value in brief
            for value in (
                ex.area,
                ex.reserve.lower(),
                ex.alternative,
                f"{ex.deadline}-minute",
                f"{ex.budget} staff-minute",
            )
        )
        assert all(row["source_type"] == "staff" for row in data["sources"])


def test_previous_collection_metadata_shape_remains_readable(tmp_path):
    # Recreate the prior metadata shape in a disposable directory. Opening a
    # package must never backfill a briefing or replace an earlier version.
    example = collection.EXERCISES[0]
    older = collection.documents(example)
    exercise = older["exercise"]
    del exercise["training_domain"], exercise["instructions"]
    exercise.update(version="1.0.0", name="Historical workshop review")
    older["reports"][0]["summary"] = "Historical receipt"
    for name, data in older.items():
        (tmp_path / f"{name}.json").write_bytes(collection.serialize(data).encode())
    previous = build_package(tmp_path)
    current = unpack(build_package(collection.ROOT / exercise["code"]))
    saved = unpack(previous)
    assert saved.version == "1.0.0" and current.version == "1.1.0" and saved.code == current.code
    assert saved.identifier != current.identifier
    assert saved.content["exercise"] == exercise
    assert saved.content["reports"][0]["summary"] == "Historical receipt"
    assert unpack(previous).checksum == saved.checksum


def check_recorded_outcomes(content):
    """Playback must have a receipt per objective step, ordered after all its predecessors."""
    (update,) = [u for u in content["updates"] if u["mode"] == "prepared"]
    outcomes = {r["activity_code"]: r for r in update["outcomes"]}
    reports = {(r["source"], r["external_ref"]): r for r in update["reports"]}
    assert len(outcomes) == len(update["outcomes"]) == 4
    assert set(outcomes) == set(content["objectives"][0]["completion"])
    for activity in content["activities"]:
        outcome = outcomes[activity["code"]]
        report = reports[outcome["source"], outcome["external_ref"]]
        assert report["shared_ref"] in activity["required_refs"]
        assert outcome["binding"] == "active" and outcome["staff_min"] > 0
        assert outcome["completed_xt"] == report["observed_xt"]
        assert report["observed_xt"] <= report["received_xt"] <= update["effective_xt"]
        assert all(outcomes[p]["completed_xt"] < outcome["completed_xt"] for p in activity["predecessors"])


def sampled_set(db, scope, now, ex, library):
    request = SampleInput(
        name=f"{ex.area} dispatch uncertainty",
        seed=ex.seed,
        count=100,
        ranges=[
            dict(
                kind="duration",
                unit="min",
                code=ex.stations[0].code,
                distribution="uniform",
                low=0,
                high=ex.delay,
            ),
            dict(
                kind="headcount",
                unit="people",
                distribution="discrete",
                values=[ex.staff, ex.staff - 2],
                weights=[0.7, 0.3],
            ),
        ],
    ).model_dump(exclude_none=True)
    dataset = materialize(request, library)
    assert materialize(request, library) == dataset
    return persist(db, scope.generation, scope.actor, now, dataset)


def check_comparison(workload, fitted, count):
    plans = workload["plans"]
    cases = workload["dataset"]
    assert len(plans) == 2 and len(cases["cases"]) == count
    current, accelerated = map(simulate, plans)
    assert current["objective_met"] and accelerated["objective_met"]
    assert current["staff_min"] < accelerated["staff_min"]
    assert current["completion_xt"] > accelerated["completion_xt"]
    results = [simulate(realised(p, cases, c)) for p in plans for c in cases["cases"]]
    # Each set should expose a genuine trade-off, including the potential to miss the target.
    assert {r["objective_met"] for r in results} == {False, True}
    advice = rank(plans, cases, fitted)
    assert advice["case_count"] == count and advice["case_set_sha256"] == cases["input_sha256"]
    assert advice["winner"] in (0, 1) and advice["approval_required"] and advice["explanation"]
    for candidate in advice["candidates"]:
        assert candidate["feasible"] and not candidate["limitations"]
        assert candidate["support"] == "synthetic_only" and candidate["contributions"]
        assert 0 <= candidate["score_min"] <= candidate["score"] <= candidate["score_max"] <= 1


@pytest.mark.parametrize("ex", collection.EXERCISES, ids=lambda ex: ex.slug)
def test_dispatch_planning_and_disruption_recovery(installed, ex):
    path, fitted = installed
    with closing(connect(path)) as db:
        # Roll back on close to keep every exercise isolated even if an assertion fails.
        db.execute("BEGIN IMMEDIATE")
        g, start = db.execute(
            """SELECT e.id,e.start_xt FROM dt_exercise e
               JOIN dt_exercise_scope s ON e.id=s.active_id WHERE s.code=?""",
            (f"EX-{ex.slug}-01",),
        ).fetchone()
        options = [
            r[0]
            for r in db.execute(
                """SELECT v.id FROM dt_option_version v JOIN dt_option o ON o.id=v.option_id
               WHERE o.exercise_id=? ORDER BY o.is_reference DESC""",
                (g,),
            )
        ]
        objective = db.execute("SELECT id FROM dt_objective WHERE exercise_id=?", (g,)).fetchone()[0]
        case = db.execute("SELECT id FROM dt_case_set WHERE exercise_id=?", (g,)).fetchone()[0]
        scope = SimpleNamespace(generation=g, actor="demo-package-installer", correlation_id="checks")
        now = time_ns() // 1_000_000
        for minute, waypoint in ((0, 0), (5, 3), (10, 5)):
            at = start + minute * MINUTE
            if minute:
                feed = scenario(db, g, at - 5 * MINUTE, at)
                assert len(feed) == (4 if minute == 5 else 3)
                ingest(db, g, feed, actor=scope.actor, now=now, receipt_xt=at)
            baseline = capture(db, scope, dict(name=f"At {minute}", assumption_ids=[]), at, now)
            records = {r["exercise_ref"]: r for r in baseline["records"]}
            assert len(records) == 6 and not baseline["gaps"]
            position = records[f"{ex.slug}-05"]["position"]
            assert tuple(position[k] for k in ("x_m", "y_m", "z_m")) == ex.route[waypoint]
            body = dict(
                baseline_id=baseline["id"],
                objective_id=objective,
                horizon_xt=iso(at + 60 * MINUTE),
                option_version_ids=options,
                case_set_id=case,
            )
            inputs, library = prepare(db, g, body)
            assert inputs["bindings"] == {
                station.code: collection.location(ex, i) for i, station in enumerate(ex.stations, 1)
            }
            assert inputs["availability"][f"{ex.slug}-06"] == (
                "known_unavailable" if minute == 5 else "known_available"
            )
            assert len(search(inputs, library)["options"]) >= 2
            check_comparison(common_inputs(db, g, body), fitted, 5)
            if minute == 5:
                trial = sampled_set(db, scope, now, ex, library)
                workload = common_inputs(db, g, dict(body, case_set_id=trial["id"]))
                assert workload["dataset"] == trial
                check_comparison(workload, fitted, 100)
        assert not db.execute("PRAGMA foreign_key_check").fetchone()
