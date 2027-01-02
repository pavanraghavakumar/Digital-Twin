"""Exercise every new package through authorised HTTP, the worker, feed and approval path."""

import json
from contextlib import ExitStack
from datetime import datetime, timedelta

import pytest
from test_decision_path import control, simulate, speed
from test_wave3 import Demo

from aimi.cli.collection import extend_demo
from aimi.dt.collection import CODES
from aimi.dt.packages import ROOT
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


@pytest.fixture(scope="module")
def collection(tmp_path_factory):
    with ExitStack() as stack:
        path = tmp_path_factory.mktemp("upgrade") / "aimi.sqlite"
        demo = Demo(stack, path)
        old = demo.north, demo.yard
        installed = extend_demo(path)
        assert len(installed) == len(CODES) == 10
        assert demo.http.get("dt/exercises").status_code == 401
        demo.http = demo.client("demo-planner")
        demo.bot = demo.client("ingest")
        assert extend_demo(path) == []
        assert all(demo.call(exercise=r)["generation"] == r["generation"] for r in old)
        demo.owner = demo.client("demo-owner")
        demo.reviewer = demo.client("reviewer")
        demo.viewer = demo.client("viewer")
        demo.admin = demo.client("admin")
        for actor in (demo.http, demo.owner, demo.reviewer, demo.viewer):
            page = actor.get("dt/exercises").json()
            assert page["total"] == 12
            assert set(CODES) <= {r["code"] for r in page["items"]}
        assert demo.admin.get("admin/exercises").json()["total"] == 12
        yield demo, {r["code"]: r for r in installed}
        assert demo.db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not demo.db.execute("PRAGMA foreign_key_check").fetchone()


@pytest.mark.parametrize("code", CODES)
def test_exercise_to_debrief(collection, code):
    exercise_to_debrief(collection, code)


def test_second_pause_before_approval_can_recover_without_reset(tmp_path):
    with ExitStack() as stack:
        demo = Demo(stack, tmp_path / "aimi.sqlite")
        installed = extend_demo(demo.path)
        demo.http = demo.client("demo-planner")
        demo.bot = demo.client("ingest")
        demo.owner = demo.client("demo-owner")
        demo.reviewer = demo.client("reviewer")
        demo.viewer = demo.client("viewer")
        demo.admin = demo.client("admin")
        exercise_to_debrief((demo, {r["code"]: r for r in installed}), CODES[0], late=True)


def exercise_to_debrief(collection, code, *, late=False):
    d, scopes = collection
    d.north = scopes[code]
    folder = ROOT / code
    meta = json.loads((folder / "exercise.json").read_bytes())
    slug = code.split("-")[1]
    start = datetime.fromisoformat(meta["clock_xt"])
    assert d.call()["name"] == meta["name"]
    d.call("/status", client=d.admin, code=404)
    (area,) = [r for r in d.call("/areas")["items"] if r["code"] == slug]
    assert area["code"] == slug
    scene = "/areas/" + area["id"] + "/scene"
    initial = d.call(scene, client=d.viewer)
    speed(d, 4)
    control(d)
    first = d.run()
    assert first["state"] == "paused" and first["count"] > 0
    assert datetime.fromisoformat(first["clock_xt"]) == start + timedelta(minutes=5)
    assert d.call(scene, client=d.viewer) != initial
    capture = dict(name="Checkpoint review", assumption_ids=[])
    d.call("/baselines", capture, client=d.viewer, code=403)
    baseline = d.call("/baselines", capture)
    objective = d.call("/objectives")["items"][0]
    horizon = start + timedelta(minutes=65)
    conditions = dict(
        baseline_id=baseline["id"],
        objective_id=objective["id"],
        horizon_xt=horizon.isoformat().replace("+00:00", "Z"),
    )
    options = sorted(d.call("/options")["items"], key=lambda o: not o["is_reference"])
    assert len(options) == 2 and options[0]["is_reference"]
    ids = [o["head"]["id"] for o in options]
    generated = d.call("/option-generations", conditions)
    assert generated["result"] == "feasible" and generated["options"]
    plans = [simulate(d, dict(conditions, option_version_id=option)) for option in ids]
    assert all(p["status"] == "succeeded" and p["objective_met"] for p in plans)
    assert plans[0]["completion_xt"] != plans[1]["completion_xt"]
    playback = "/runs/" + plans[1]["id"] + "/playback"
    viewed = d.call(playback, client=d.reviewer)
    for actor in (d.owner, d.reviewer, d.viewer):
        saved = d.call("/baselines/" + baseline["id"], client=actor)
        assert len(saved["records"]) == 6 and saved["generation"] == viewed["run_generation"]
        assert d.call(playback, client=actor)["baseline_id"] == saved["id"]
    assert viewed["artwork_available"] and len(viewed["activities"]) == 4
    assert set(viewed["bindings"].values()) == {f"{slug}-L{n}" for n in range(1, 5)}
    other = scopes[CODES[(CODES.index(code) + 1) % len(CODES)]]
    d.call(playback, client=d.reviewer, exercise=other, code=404)
    tasks = json.loads((folder / "activities.json").read_bytes())
    labels = {task["code"]: task["name"] for task in tasks}
    assert {a["activity_code"]: a["activity_name"] for a in viewed["activities"]} == labels
    uncertain = tasks[0]["code"]
    draw = dict(
        name="Traffic variation",
        seed=meta["scenario_seed"],
        count=5,
        ranges=[dict(kind="duration", code=uncertain, unit="min", distribution="uniform", low=0, high=8)],
    )
    cases = d.call("/case-sets/sample", draw)
    assert d.call("/case-sets/sample", draw)["id"] == cases["id"]
    study = dict(conditions, option_version_ids=ids, case_set_id=cases["id"])
    batch = d.call("/batches", study, code=202, version=1)
    jobs = 0
    while job := claim(d.db, now=lambda: d.stamp):
        assert finish(d.db, job, evaluate(job.kind, job.payload_json), now=lambda: d.stamp + 1) == "succeeded"
        jobs += 1
    assert jobs == 10
    result = d.call("/batches/" + batch["id"] + "/analysis", client=d.reviewer)
    assert result["finished"] and result["evaluated"] == jobs and len(result["alternatives"]) == 2
    sampled = d.call(f"/runs/{result['cells'][0]['run_id']}/playback", client=d.reviewer)
    assert {a["activity_code"]: a["activity_name"] for a in sampled["activities"]} == labels
    advice = d.call("/recommendations", study)
    assert advice["recommended_option_version_id"] in ids and advice["approval_required"]
    assert "Unvalidated" in advice["validation_state"] and advice["case_count"] == 5
    assert (
        d.call("/recommendations/" + advice["id"], client=d.reviewer)["result_sha256"]
        == advice["result_sha256"]
    )
    assert not d.call("/decisions")["items"]
    run_ids = [p["id"] for p in plans]
    pair = d.call(
        "/comparisons", dict(name="Staffing trade-off", reference_run_id=run_ids[0], run_ids=run_ids)
    )
    action = dict(
        comparison_id=pair["id"],
        primary_run_id=run_ids[1],
        option_version_id=ids[1],
        run_ids=run_ids,
        rationale="Use the faster feasible plan to protect the deadline.",
        outstanding_assumptions=[],
        reconsider_condition="Review if the route becomes unavailable.",
    )
    d.call("/decisions", action, code=403)
    if late:
        # Reach the second pause with a comparison but no signed decision.
        control(d)
        assert d.run()["state"] == "paused"
        assert datetime.fromisoformat(d.call("/feed")["clock_xt"]) == start + timedelta(minutes=10)
    (preview,) = d.call("/updates")["items"]
    path = "/updates/" + preview["id"] + "/apply"
    assert preview["apply_blocker"] == "approval_required" and not preview["execution_id"]
    if late:
        before = d.call("/status")
        report_count = d.call("/reports")["total"]
        assert d.call(path, {}, version=preview["version"], code=409)["code"] == "UPDATE_APPROVAL_REQUIRED"
        assert d.call("/updates")["items"] == [preview]
        assert d.call("/status")["clock_xt"] == before["clock_xt"]
        assert d.call("/reports")["total"] == report_count
        d.call(path, {}, client=d.viewer, version=preview["version"], code=403)
    choice = d.call("/decisions", action, client=d.owner)
    ref = "/decisions/" + choice["id"]
    (approved,) = d.call("/updates")["items"]
    assert approved["apply_blocker"] == "execution_required" and not approved["execution_id"]
    if late:
        assert d.call(path, {}, version=preview["version"], code=409)["code"] == "UPDATE_EXECUTION_REQUIRED"
    control(d)
    final = control(d, "pause") if late else d.run()
    assert final["state"] == "paused" and datetime.fromisoformat(final["clock_xt"]) == start + timedelta(
        minutes=10
    )
    (execution,) = d.call(ref + "/executions")["items"]
    assert execution["state"] == "active" and execution["run_id"] == run_ids[1]
    (update,) = d.call("/updates")["items"]
    apply = "/updates/" + update["id"] + "/apply"
    assert update["apply_blocker"] is None and update["execution_id"] == execution["id"]
    if late:
        rejected = d.call(apply, {"execution_id": "another-attempt"}, version=update["version"], code=409)
        assert rejected["code"] == "UPDATE_ATTEMPT_CHANGED"
        assert d.call("/updates")["items"] == [update]
    intent = {"execution_id": execution["id"]} if late else {}
    published = d.call(apply, intent, version=update["version"])
    assert published["imported_count"] == 5
    review = d.call(ref + "/review", client=d.reviewer)
    assert review["execution"]["state"] == "completed" and review["actual_staff_min"] > 0
    assert review["sources"] and review["objective_met"] is not None
    assert d.call("/timeline", client=d.viewer)["items"]
    assert d.call(playback, client=d.reviewer)["result_sha256"] == viewed["result_sha256"]
    assert not extend_demo(d.path)


def test_upgrade_preserves_restrictions_and_does_not_restore_grants(tmp_path):
    with ExitStack() as stack:
        demo = Demo(stack, tmp_path / "aimi.sqlite")
        db = demo.db
        db.execute("UPDATE core_user SET status='disabled' WHERE username='viewer'")
        db.execute(
            """UPDATE core_role_assignment SET revoked_at=?,revoke_reason='scope withdrawn'
               WHERE user_id=(SELECT id FROM core_user WHERE username='reviewer') AND scope_id=?""",
            (demo.stamp, demo.yard["id"]),
        )
        db.execute("UPDATE core_user SET username='renamed-owner' WHERE username='demo-owner'")
        original = db.execute("SELECT id FROM core_user WHERE username='demo-planner'").fetchone()[0]
        privileged = "SELECT role_code FROM core_role_assignment WHERE scope_id=? AND revoked_at IS NULL"
        items = extend_demo(demo.path)
        assert len(items) == 10
        for item in items:
            assert {r[0] for r in db.execute(privileged, (item["id"],))} == {"DT_PLANNER", "INGEST_SERVICE"}
        # A later operator revocation stays revoked even though the original
        # demo identity is still active and has access to other exercises.
        item = items[-1]["id"]
        db.execute(
            """UPDATE core_role_assignment SET revoked_at=?,revoke_reason='scope withdrawn'
               WHERE user_id=? AND scope_id=?""",
            (demo.stamp, original, item),
        )

        def snapshot():
            return db.execute("SELECT count(*),max(granted_at) FROM core_role_assignment").fetchone()[
                :
            ], db.execute("SELECT count(*) FROM core_audit_event").fetchone()[0]

        before = snapshot()
        assert not extend_demo(demo.path)
        assert {r[0] for r in db.execute(privileged, (item,))} == {"INGEST_SERVICE"}
        assert snapshot() == before


def test_upgrade_is_atomic_if_last_package_fails(tmp_path, monkeypatch):
    from aimi.cli import collection as installer

    with ExitStack() as stack:
        demo = Demo(stack, tmp_path / "aimi.sqlite")
        db = demo.db
        tables = (
            "dt_exercise_scope",
            "dt_package",
            "core_role_assignment",
            "core_audit_event",
            "core_change_event",
        )

        def counts():
            return {k: db.execute("SELECT count(*) FROM " + k).fetchone()[0] for k in tables}

        before = counts()
        publish = installer.publish

        def fail_last(conn, package, *args, **kwargs):
            if package.code == CODES[-1]:
                raise RuntimeError("last package interrupted")
            return publish(conn, package, *args, **kwargs)

        with monkeypatch.context() as m:
            m.setattr(installer, "publish", fail_last)
            with pytest.raises(RuntimeError, match="last package interrupted"):
                extend_demo(demo.path)
        assert counts() == before
        assert demo.http.get("dt/exercises").json()["total"] == 2
        assert len(extend_demo(demo.path)) == 10
        assert counts()["dt_exercise_scope"] == 12


def test_no_automatic_grants_on_unprovisioned_package_store(tmp_path):
    from aimi.dt.packages import seed_examples

    path = tmp_path / "aimi.sqlite"
    seed_examples(path, include_training=True, include_lantern=True)
    assert extend_demo(path) == []


def test_initially_restricted_demo_cannot_get_broader_access(tmp_path):
    from contextlib import closing

    from aimi.core.admin.provision import seed
    from aimi.core.db import connect
    from aimi.dt.packages import seed_examples

    path = tmp_path / "aimi.sqlite"
    north, _ = seed_examples(path)
    assert seed(tmp_path, scope_ids=(north["id"],))
    added = extend_demo(path)
    assert len(added) == 10
    with closing(connect(path)) as db:
        scopes = db.execute(
            "SELECT distinct scope_id FROM core_role_assignment WHERE scope_id IS NOT NULL"
        ).fetchall()
        assert [r[0] for r in scopes] == [north["id"]]
