"""Real queue, lease, publication and read-only projection tests."""

import json
import sqlite3
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from time import monotonic_ns
from uuid import uuid4

import pytest
from test_admin_support import NOW
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_picture import START, source, stamp
from test_simulation_support import planning as planning
from test_simulation_support import queue, run

from aimi.core.archives.files import ArchiveError
from aimi.core.archives.service import ArchiveStore
from aimi.core.db import Conflict, immediate
from aimi.core.http import Problem
from aimi.core.recovery.activation import restore
from aimi.core.recovery.generations import _rows, _verify_projections
from aimi.dt.picture import ingest
from aimi.dt.picture.common import checksum, receipt
from aimi.dt.simulation import jobs, routes
from aimi.dt.simulation.engine import MINUTE, speed_ratio
from aimi.dt.simulation.inputs import changes_for, freeze
from aimi.worker.compute import evaluate
from aimi.worker.queue import ATTEMPTS, LEASE_MS, claim, finish


def test_dt_f04_a1(planning):
    x = planning
    fast = x.request("/option-generations", x.conditions)["options"][0]["head"]
    body = dict(x.run_body, horizon_xt=stamp(60), option_version_id=fast["id"])
    with ProcessPoolExecutor(max_workers=1) as pool:
        started = monotonic_ns()
        first = run(x, body, pool=pool)
        duration = (monotonic_ns() - started) / 1e9
        second = run(x, {}, path=f"/runs/{first['id']}/repeat", pool=pool)
    assert duration <= 60 and first["id"] != second["id"]
    print(
        f"North Hall HTTP → worker process → HTTP {duration:.3f}s. Stored timings {first['elapsed_us']} / {second['elapsed_us']} µs."
    )
    for key in ("input_sha256", "conditions_sha256", "result_sha256", "activities"):
        assert first[key] == second[key]
    for outcome in (first, second):
        assert outcome["status"] == "succeeded" and outcome["objective_met"]
        assert outcome["represented_ms"] == 1800000 and 0 < outcome["elapsed_us"] <= 60000000
        assert outcome["speed_ratio"] == speed_ratio(1800000, outcome["elapsed_us"]) >= 30
        assert outcome["completion_xt"] == stamp(50) and outcome["staff_min"] == 120
        assert {r["activity_code"]: r["end_xt"] for r in outcome["activities"]} == {
            "INSPECT": stamp(45),
            "EQUIP": stamp(39),
            "REPORT": stamp(50),
        }
    assert speed_ratio(1800000, 60000000) == 30
    for sql in [
        "UPDATE dt_run SET result_sha256='tampered' WHERE id=?",
        "DELETE FROM dt_run_activity WHERE run_id=?",
        "UPDATE dt_run_activity SET staff=1 WHERE run_id=?",
        "INSERT INTO dt_run_activity(run_id,activity_code,status,staff,staff_min) VALUES(?,'EXTRA','not_started',1,0)",
    ]:
        with pytest.raises(sqlite3.IntegrityError):
            x.db.execute(sql, (first["id"],))
    assert x.request("/runs/" + first["id"])["activities"] == first["activities"]


def test_dt_f04_a2(planning):
    x = planning
    before = run(x)
    restricted = run(x, dict(x.run_body, baseline_id=x.restricted["id"]))
    assert restricted["completion_xt"] is None and restricted["staff_min"] == 0
    assert restricted["failure_reasons"] == ["insufficient_resources", "incomplete_activity"]
    assert all(a["status"] == "not_started" for a in restricted["activities"])
    assert any(a["delay_cause"] == "unavailable:TF-02" for a in restricted["activities"])
    x.step(30, 32)
    assert x.record()["availability"] == "known_limited"
    immediate(
        x.db,
        lambda db: ingest(
            db,
            x.g,
            [source("LATE-CLOSURE", value="known_unavailable", minute=32)],
            actor="author",
            now=NOW,
            receipt_xt=START + 32 * MINUTE,
        ),
    )
    assert x.record()["availability"] == "known_unavailable"
    after = run(x)
    assert all(
        after[k] == before[k] for k in ("input_sha256", "conditions_sha256", "result_sha256", "activities")
    )
    assert after["completion_xt"] == stamp(75)

    def counts():
        return [
            x.db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            for table in (
                "dt_report",
                "dt_run",
                "dt_decision",
                "dt_outcome",
                "dt_run_activity",
                "dt_receipt_order",
            )
        ]

    fixed = counts()
    root = "/runs/" + after["id"] + "/playback"
    view = x.request(root)
    assert x.request(root) == view
    assert (
        view["basis"] == "projected"
        and view["activities"] == before["activities"]
        and not view["artwork_available"]
    )
    assert view["assumptions"] == ["TF-02 availability = known_available"]
    assert view["conditions"]["baseline_sha256"] == x.ready["content_sha256"]
    assert x.request("/runs", limit=1)["total"] == 3
    x.client.cookies.set("aimi_session", "owner")
    assert x.request(root)["result_sha256"] == view["result_sha256"]
    x.request("/runs", x.run_body, 403)
    x.client.cookies.set("aimi_session", "none")
    response = x.client.get(x.base + root)
    assert response.status_code in (403, 404)
    assert counts() == fixed


def test_objective_commit_is_authorised_audited_once_and_freezes_resource_limits(planning):
    x = planning
    key = {"Idempotency-Key": str(uuid4())}
    body = dict(
        name="Resource envelope",
        completion=["REPORT", "INSPECT"],
        deadline_xt=stamp(59),
        max_staff_min=125,
        max_concurrent_staff=9,
    )
    x.client.cookies.set("aimi_session", "owner")
    x.request("/objectives", body, 403, headers=key)
    x.client.cookies.set("aimi_session", "author")
    x.request("/objectives", body, 409, headers={**key, "X-Generation": "gen"})
    x.request("/objectives", body, 403, headers={**key, "X-CSRF-Token": "wrong"})
    assert x.request("/objectives")["total"] == 1
    saved = x.request("/objectives", body, headers=key)
    assert x.request("/objectives", dict(reversed(body.items())), headers=key) == saved
    x.request("/objectives", dict(body, max_staff_min=126), 409, headers=key)
    assert x.request("/objectives")["items"][0]["id"] == saved["id"]
    assert [
        tuple(row)
        for row in x.db.execute(
            """SELECT actor_user_id,actor_role_code,scope_id,object_id FROM core_audit_event
            WHERE exercise_id=? AND action='dt.objective.created'""",
            (x.g,),
        )
    ] == [("author", "DT_PLANNER", x.xid, saved["id"])]
    change = x.db.execute(
        "SELECT topic,object_id FROM core_change_event WHERE seq=?", (saved["seq"],)
    ).fetchone()
    assert tuple(change) == ("dt.objective.created", saved["id"])
    request = dict(x.run_body, objective_id=saved["id"])
    result = queue(x, request)
    rerun = queue(x, dict(reversed(request.items())))
    assert result["input_sha256"] == rerun["input_sha256"]
    assert result["conditions_sha256"] == rerun["conditions_sha256"]
    frozen = freeze(x.db, x.g, request)
    assert checksum(frozen) == result["input_sha256"]
    assert checksum(frozen["conditions"]) == result["conditions_sha256"]
    assert frozen["conditions"]["completion"] == ["INSPECT", "REPORT"]
    assert frozen["conditions"]["max_staff_min"] == 125
    assert frozen["conditions"]["max_concurrent_staff"] == 9
    assert frozen["conditions"]["deadline_xt"] == START + 59 * MINUTE
    for change in [dict(horizon_xt=stamp(91)), dict(max_staff_min=120), dict(max_concurrent_staff=8)]:
        altered = freeze(x.db, x.g, request | change)
        assert checksum(altered["conditions"]) != result["conditions_sha256"]
        assert checksum(altered) != result["input_sha256"]


def test_validation_rejects_foreign_cases_and_invalid_graph_before_publication(planning):
    x = planning
    # The seed contains a real case for a different exercise. Its contents
    # must be invisible even to a planner assigned to both scopes.
    assert x.db.execute(
        """SELECT 1 FROM dt_case c JOIN dt_case_set s ON c.case_set_id=s.id
           WHERE s.exercise_id!=? AND c.id='case'""",
        (x.g,),
    ).fetchone()

    def inventory():
        return tuple(
            x.db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            for table in (
                "dt_objective",
                "dt_option",
                "dt_option_version",
                "dt_run",
                "core_task",
                "core_change_event",
            )
        )

    before = inventory()
    for case_id in ("case", "absent"):
        assert x.request("/runs", dict(x.run_body, case_id=case_id), 404)["code"] == "NOT_FOUND"
    plan = x.current["head"]["plan"]
    cycle = [dict(r, predecessors=["REPORT"]) if r["code"] == "INSPECT" else r for r in plan]
    problem = x.request("/options", dict(name="Cycle", plan=cycle), 422)
    assert problem["code"] == "PLAN_CYCLE"
    assert all(r["code"] in str(problem["errors"]) for r in plan)
    unknown = [dict(r, predecessors=["MISSING"]) if r["code"] == "INSPECT" else r for r in plan]
    missing = x.request("/options", dict(name="Absent predecessor", plan=unknown), 422)
    assert missing["code"] != "PLAN_CYCLE" and "MISSING" in str(missing["errors"])
    for limit in ("max_staff_min", "max_concurrent_staff"):
        for value in (0, -1, True, 1.5):
            x.request("/runs", dict(x.run_body, **{limit: value}), 422)
    assert inventory() == before


def test_scoped_validation_whole_minutes_foreign_keys_and_late_incomplete(planning):
    x = planning
    for field, value in [
        ("baseline_id", "baseline"),
        ("objective_id", "objective"),
        ("case_id", "case"),
        ("injection_id", "absent"),
        ("option_version_id", "version"),
    ]:
        x.request("/runs", dict(x.run_body, **{field: value}), 404)
    for kw in [
        dict(horizon_xt=stamp(30)),
        dict(horizon_xt=stamp(29)),
        dict(horizon_xt=stamp(30.5)),
        dict(deadline_xt=stamp(25)),
        dict(max_staff_min=0),
        dict(max_concurrent_staff=True),
    ]:
        x.request("/runs", dict(x.run_body, **kw), 422)
    assert x.request("/runs", x.run_body, 409, headers={"X-Generation": "gen"})["code"] == "STALE_GENERATION"
    for path in ["/runs/run", "/runs/run/playback", "/options/current", "/options/absent/versions"]:
        x.request(path, expected=404)
    assert x.request("/runs")["total"] == 0
    assert x.db.execute("SELECT count(*) FROM core_task WHERE exercise_id=?", (x.g,)).fetchone()[0] == 0
    short = run(x, dict(x.run_body, horizon_xt=stamp(33)))
    playback = x.request(f"/runs/{short['id']}/playback")
    assert {v["status"] for v in playback["activities"]} == {"incomplete", "not_started"}
    assert playback["completion_xt"] is None and playback["staff_min"] == 6
    x.db.execute("UPDATE dt_exercise SET status='closed' WHERE id=?", (x.g,))
    assert x.request("/runs", x.run_body, 409)["code"] == "EXERCISE_CLOSED"
    assert x.request(f"/runs/{short['id']}")["result_sha256"] == short["result_sha256"]


def test_injection_timing_sample_identity_and_stable_changes(planning):
    x = planning
    x.db.execute(
        "INSERT INTO dt_event_template VALUES('delay',?,'SHIFT','Late handover','delay_activity',?)",
        (x.g, json.dumps({"code": "INSPECT", "minutes": 3})),
    )
    for key, minute in (("early", 30), ("late", 31)):
        x.db.execute(
            "INSERT INTO dt_injection VALUES(?,'delay',?,'author',?)", (key, START + minute * MINUTE, NOW)
        )
    x.db.execute(
        "INSERT INTO dt_case_set(id,exercise_id,name,method,seed,generator_version,sample_count,ranges_json) VALUES('cases',?,'Scenarios','seeded',41,'v2',1,'{}')",
        (x.g,),
    )
    changes = [
        dict(kind="staff", amount=1, at_xt=stamp(45)),
        dict(kind="availability", ref="TF-02", value="known_available", at_xt=stamp(35)),
    ]
    x.db.execute("INSERT INTO dt_case VALUES('tiny','cases',1,'A',?)", (json.dumps(changes),))
    x.db.execute("UPDATE dt_case_set SET frozen_at=? WHERE id='cases'", (NOW,))
    a, b = [run(x, dict(x.run_body, injection_id=i, case_id="tiny")) for i in ("early", "late")]
    assert a["conditions_sha256"] != b["conditions_sha256"] and a["input_sha256"] != b["input_sha256"]
    assert a["conditions"]["injection_xt"] == stamp(30) and b["conditions"]["injection_xt"] == stamp(31)
    assert a["conditions"]["sample_id"] == {
        "case_no": 1,
        "seed": 41,
        "generator_version": "v2",
        "method": "seeded",
    }
    assert a["completion_xt"] == b["completion_xt"] == stamp(78)
    assert a["staff_min"] == 75 and b["staff_min"] == 81
    assert {r["delay_event_id"] for r in a["activities"]} == {None, "early"}
    frozen = freeze(x.db, x.g, x.run_body, changes=changes)
    assert checksum(frozen) == checksum(freeze(x.db, x.g, x.run_body, changes=changes[::-1]))
    assert checksum(frozen["conditions"]) != checksum(
        freeze(x.db, x.g, x.run_body, changes=[changes[0] | {"at_xt": stamp(46)}, changes[1]])["conditions"]
    )
    for change in [
        None,
        {},
        {"kind": "availability", "ref": []},
        {"kind": "delay_activity", "code": []},
        {"kind": "staff", "amount": 0},
        {"kind": "unsupported"},
        {"kind": "delay_activity", "minutes": 2, "code": "MISSING"},
        {"kind": "availability", "ref": "OTHER"},
        {"kind": "staff", "amount": 3, "at_xt": stamp(29)},
    ]:
        with pytest.raises(Problem):
            changes_for(
                x.db, x.g, None, None, [change], {"A": {}}, {}, START + 30 * MINUTE, START + 60 * MINUTE
            )


def test_rejected_stale_results_and_worker_recovery(planning):
    x = planning
    key = str(uuid4())
    queued = queue(x, key=key)
    root = "/runs/" + queued["id"]
    assert queue(x, key=key) == queued
    assert x.request(root + "/repeat", {}, 409)["code"] == "RUN_NOT_FINAL"
    assert "worker" in x.request(root + "/playback")["progress"]
    lost = claim(x.db, now=lambda: NOW)
    result = evaluate(lost.kind, lost.payload_json)
    current = claim(x.db, now=lambda: NOW + LEASE_MS)
    assert current.id == lost.id and current.token != lost.token
    with pytest.raises(Conflict, match="LEASE_LOST"):
        finish(x.db, lost, result, now=lambda: NOW + LEASE_MS)
    with pytest.raises(Conflict, match="INVALID_PROJECTION"):
        finish(x.db, current, dict(result, staff_min=200), now=lambda: NOW + LEASE_MS + 1)
    with pytest.raises(Conflict, match="INVALID_PROJECTION"):
        finish(x.db, current, dict(result, input_sha256="another-plan"), now=lambda: NOW + LEASE_MS + 1)
    with pytest.raises(Conflict, match="STALE_RUN"):
        jobs.publish(x.db, lost, result, NOW)
    with pytest.raises(Conflict, match="STALE_RUN"):
        jobs.started(x.db, lost, NOW)
    with pytest.raises(Conflict, match="STALE_RUN"):
        jobs.started(x.db, replace(current, generation="gen"), NOW)
    assert x.request(root)["activities"] == []
    assert finish(x.db, current, result, now=lambda: NOW + LEASE_MS + 2) == "succeeded"
    assert x.request(root)["result_sha256"] == result["result_sha256"]
    assert [
        r[0]
        for r in x.db.execute(
            "SELECT topic FROM core_change_event WHERE exercise_id=? AND topic LIKE 'dt.run.%' ORDER BY seq",
            (x.g,),
        )
    ] == ["dt.run.queued", "dt.run.running", "dt.run.running", "dt.run.succeeded"]


@pytest.mark.parametrize("expired", [True, False])
def test_retry_exhaustion_and_missing_engine(planning, expired, monkeypatch):
    x = planning
    key = queue(x)["id"]
    for i in range(ATTEMPTS):
        t = NOW + i * LEASE_MS
        job = claim(x.db, now=lambda: t)
        assert job.attempt == i + 1
        if not expired:
            status = finish(x.db, job, failed=True, now=lambda: t + 1)
            assert status == ("failed" if i == ATTEMPTS - 1 else "queued")
            assert x.request(f"/runs/{key}")["status"] == status
    assert claim(x.db, now=lambda: NOW + ATTEMPTS * LEASE_MS) is None
    failed = x.request(f"/runs/{key}/playback")
    assert (
        failed["status"] == "failed"
        and failed["error_code"] == "COMPUTATION_FAILED"
        and not failed["activities"]
        and failed["can_repeat"]
    )
    sibling = run(x, {}, path=f"/runs/{key}/repeat")
    assert sibling["status"] == "succeeded" and sibling["id"] != key
    monkeypatch.setattr(routes, "ENGINE", "new-version")
    assert not x.request(f"/runs/{key}")["can_repeat"]
    assert x.request(f"/runs/{key}/repeat", {}, 409)["code"] == "ENGINE_UNAVAILABLE"
    monkeypatch.setattr(jobs, "ENGINE", "new-version")
    assert x.request("/runs", x.run_body, 409)["code"] == "ENGINE_UNAVAILABLE"
    with pytest.raises(ValueError, match="ENGINE_UNAVAILABLE"):
        jobs.evaluate(job.payload_json)
    assert x.request("/runs")["total"] == 2


def test_archive_restore_preserves_frozen_digests_queued_work_and_seals(planning, tmp_path):
    x = planning
    fast = x.request("/option-generations", x.conditions)["options"][0]
    first = run(x, dict(x.run_body, option_version_id=fast["head"]["id"]))
    ref = run(x)

    # Exercise the actual comparison seal independently of the decision API test.
    def seal(db):
        db.execute("INSERT INTO dt_comparison VALUES('sealed',?,'One',?,'author',?)", (x.g, ref["id"], NOW))
        db.executemany("INSERT INTO dt_comparison_run VALUES('sealed',?)", [(first["id"],), (ref["id"],)])
        receipt(db, x.g, "comparison", "sealed", START + 30 * MINUTE)

    immediate(x.db, seal)
    queue(x, dict(x.run_body, option_version_id=fast["head"]["id"]))
    old = claim(x.db, now=lambda: NOW)
    queue(x)
    db = x.db
    archive = ArchiveStore(tmp_path / "aimi.sqlite", "admin")
    snapshot = archive.create(x.xid)["id"]
    restored = restore(archive, snapshot, str(uuid4()), {x.xid: x.g})
    x.g = restored["generations"][x.xid]
    x.client.headers.update({"X-Generation": x.g})
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    with pytest.raises(Conflict):
        finish(db, old, evaluate(old.kind, old.payload_json), now=lambda: NOW + 1)
    x.request("/runs/" + first["id"], expected=404)
    previous = x.request(f"/runs/{first['id']}/playback")
    assert previous["result_sha256"] == first["result_sha256"] and not previous["can_repeat"]
    active = x.request("/runs")["items"]
    assert len(active) == 4 and sum(r["status"] == "queued" for r in active) == 2
    for original in (first, ref):
        job = claim(db, now=lambda: NOW + 1)
        assert job.generation == x.g
        assert finish(db, job, evaluate(job.kind, job.payload_json), now=lambda: NOW + 2) == "succeeded"
        projection = x.request("/runs/" + json.loads(job.payload_json)["run_id"])
        assert projection["input_sha256"] == original["input_sha256"]
        assert projection["result_sha256"] == original["result_sha256"]
    assert claim(db, now=lambda: NOW + 2) is None
    saved = next(row for row in active if row["option_name"] == "Fast" and row["status"] == "succeeded")
    assert (
        saved["option_id"] != first["option_id"]
        and saved["conditions"]["baseline_id"] == saved["baseline_id"] != first["baseline_id"]
    )
    repeated = run(x, {}, path=f"/runs/{saved['id']}/repeat")
    for field in ("input_sha256", "result_sha256", "conditions_sha256", "activities"):
        assert repeated[field] == saved[field] == first[field]
    assert repeated["option_version_id"] == saved["option_version_id"] != first["option_version_id"]
    current = x.request("/options")["items"][0]
    assert (
        x.request("/options/" + saved["option_id"])["head"]["rationale"]["reference_version_id"]
        == current["head"]["id"]
    )
    comparison = db.execute(
        "SELECT object_id FROM dt_receipt_order WHERE exercise_id=? AND kind='comparison'", (x.g,)
    ).fetchone()[0]
    assert (
        comparison != "sealed"
        and db.execute(
            "SELECT count(*) FROM dt_comparison_run WHERE comparison_id=?", (comparison,)
        ).fetchone()[0]
        == 2
    )
    with pytest.raises(sqlite3.IntegrityError, match="Comparison is sealed"):
        db.execute("INSERT INTO dt_comparison_run VALUES(?,?)", (comparison, repeated["id"]))
    assert archive.verify(archive.create(x.xid)["id"])["verified_at"]


def test_corrupt_frozen_evidence_is_refused_before_activation(planning):
    x = planning
    run(x)
    queue(x)
    for table, key, value in [
        ("dt_run", "inputs_json", "{}"),
        ("dt_run", "conditions_json", "{}"),
        ("dt_run_activity", "staff", 30),
        ("core_task", "payload_json", "{}"),
        ("dt_run", "result_sha256", "broken"),
    ]:
        snapshot = _rows(x.db, x.g)
        if table == "core_task":
            snapshot[table][-1][key] = value
        else:
            snapshot[table][0][key] = value
        with pytest.raises(ArchiveError):
            _verify_projections(snapshot)
    assert x.request("/runs")["total"] == 2


def test_missing_register_member_rejects_incomplete_snapshot_without_work(planning):
    x = planning
    x.db.execute("UPDATE dt_entity SET in_scope=0 WHERE exercise_id=? AND exercise_ref='OP-03'", (x.g,))
    x.request("/runs", x.run_body, 422)
    x.request("/option-generations", x.conditions, 422)
    assert x.request("/runs")["total"] == 0
    assert x.db.execute("SELECT count(*) FROM core_task WHERE exercise_id=?", (x.g,)).fetchone()[0] == 0


def test_seeded_package_projection_matches_live_engine_and_preserves_invalid_input(planning, monkeypatch):
    x = planning
    named = x.request("/objectives", dict(name="Report target", completion=["REPORT"], deadline_xt=stamp(75)))
    key = immediate(
        x.db,
        lambda db: jobs.seed_run(
            db, x.g, "author", NOW, x.ready["id"], named["id"], x.current["head"]["id"], START + 90 * MINUTE
        ),
    )
    original = x.request("/runs/" + key)
    result = run(x, dict(x.run_body, objective_id=named["id"]))
    assert (
        result["input_sha256"] == original["input_sha256"]
        and result["result_sha256"] == original["result_sha256"]
    )
    assert original["objective_met"]
    previous = routes._run

    def corrupt(db, g, row_id, historical=False):
        return dict(previous(db, g, row_id, historical), inputs_json="{}")

    monkeypatch.setattr(routes, "_run", corrupt)
    assert x.request(f"/runs/{key}/repeat", {}, 409)["code"] == "INPUT_INTEGRITY"
    assert x.db.execute("SELECT count(*) FROM dt_run WHERE exercise_id=?", (x.g,)).fetchone()[0] == 2
