"""Exercise paired studies and prepared events across a worker loss, restart and restore."""

import json
import os
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from contextlib import closing, contextmanager
from dataclasses import asdict
from multiprocessing import get_context
from time import perf_counter
from uuid import uuid4

import pytest
from test_admin_support import NOW, runtime, store
from test_analysis_rehearsal import prepare_event
from test_batches import accepted, candidates, drain, fail, sampled
from test_decision_path import approve, complete, control, setup
from test_picture import stamp
from test_simulation_support import planning as planning
from test_wave3 import demo as demo

from aimi.core.archives.service import ArchiveStore
from aimi.core.db import Conflict, connect
from aimi.core.recovery.activation import restore
from aimi.dt.batches.analysis import frequency, stats
from aimi.worker.__main__ import pool_size
from aimi.worker.compute import evaluate
from aimi.worker.queue import Job, claim, finish


def test_wilson_limits_and_quantiles_at_boundaries():
    for size in range(1, 2001):
        none, all_met = (frequency(met, size, True) for met in (0, size))
        assert none["lower_95"] == none["frequency"] == 0
        assert all_met["upper_95"] == all_met["frequency"] == 1
        assert none["upper_95"] == pytest.approx(1 - all_met["lower_95"])
    single = frequency(1, 1, True)
    assert single["lower_95"] == pytest.approx(0.2065493144)
    assert stats([4, 4, 4])["distribution"] == [{"value": 4, "count": 3}]
    deltas = stats([10, -5, 0, 0])
    assert (deltas["p05"], deltas["median"], deltas["p95"]) == pytest.approx((-4.25, 0, 8.5))


def _interrupted_worker(path, receipt):
    # Exit after actual compute, before publishing. The original lease must be fenced.
    db = connect(path)
    job = claim(db, now=lambda: NOW, lease_ms=50)
    result = evaluate(job.kind, job.payload_json)
    receipt.write_text(json.dumps([asdict(job), result]), encoding="utf8")
    os._exit(17)


def _audit(x, action, target):
    rows = x.db.execute(
        """SELECT actor_user_id,actor_role_code FROM core_audit_event
           WHERE exercise_id=? AND action=? AND object_id=?""",
        (x.g, action, target),
    )
    assert [tuple(row) for row in rows] == [("author", "DT_PLANNER")]
    assert (
        x.db.execute(
            "SELECT count(*) FROM core_change_event WHERE exercise_id=? AND topic=? AND object_id=?",
            (x.g, action, target),
        ).fetchone()[0]
        == 1
    )


def test_thousand_pairs_survive_process_loss_and_api_restart(tmp_path):
    path = tmp_path / "aimi.sqlite"
    receipt = tmp_path / "unpublished.json"
    startup = contextmanager(runtime.__wrapped__)
    with contextmanager(store.__wrapped__)(tmp_path) as database, startup(database, tmp_path) as session:
        x = planning.__wrapped__(session)
        body = candidates(x)
        data = x.request("/case-sets/sample", sampled(1000))
        body["case_set_id"] = data["id"]
        key = str(uuid4())
        start = perf_counter()
        placed = accepted(x, "/batches", body, key=key)
        assert placed["total"] == placed["pending"] == 2000
        assert placed["generation"] == x.g and placed["data_origin"] == "synthetic"
        url = f"/batches/{placed['id']}/analysis"
        worker = get_context("spawn").Process(target=_interrupted_worker, args=(path, receipt))
        worker.start()
        worker.join(90)
        if worker.is_alive():
            worker.terminate()
            worker.join()
        assert worker.exitcode == 17
        before = x.request(url)
        assert before["evaluated"] == 0
        assert before["cells"][0]["status"] == "running"

    with closing(connect(path)) as db, startup((db,), tmp_path) as session:
        x.client, x.db = session
        x.client.headers.update({"X-Generation": x.g})
        x.client.cookies.set("aimi_session", "author")
        assert accepted(x, "/batches", body, key=key) == placed
        _audit(x, "dt.case_set.sampled", data["id"])
        _audit(x, "dt.batch.created", placed["id"])
        lost, original = json.loads(receipt.read_text(encoding="utf8"))
        lost = Job(**lost)
        current = claim(db, now=lambda: NOW + 51)
        assert current.id == lost.id and current.token != lost.token
        with pytest.raises(Conflict, match="LEASE_LOST"):
            finish(db, lost, original, now=lambda: NOW + 52)
        recovered = evaluate(current.kind, current.payload_json)
        assert recovered == original
        assert finish(db, current, recovered, now=lambda: NOW + 52) == "succeeded"
        with pytest.raises(Conflict, match="LEASE_LOST"):
            finish(db, current, recovered, now=lambda: NOW + 53)
        limit = pool_size()
        with ProcessPoolExecutor(max_workers=limit) as pool:
            remaining = placed["total"] - 1
            while remaining:
                jobs = [claim(db, now=lambda: NOW + 54) for _ in range(min(limit, remaining))]
                results = [pool.submit(evaluate, job.kind, job.payload_json) for job in jobs]
                for job, future in zip(jobs, results, strict=True):
                    assert finish(db, job, future.result(timeout=60), now=lambda: NOW + 55) == "succeeded"
                remaining -= len(jobs)
        after = x.request(url)
        elapsed = perf_counter() - start
        assert claim(db, now=lambda: NOW + 56) is None
        assert after["finished"] and after["evaluated"] == after["total"] == 2000
        assert after["missing"] == after["failed"] == after["pending"] == after["cancelled"] == 0
        assert after["pairs"][0]["evaluated"] == 1000
        assert len({c["run_id"] for c in after["cells"]}) == 2000
        assert len({c["sample_id"] for c in after["cells"]}) == 1000
        for old, current in zip(before["cells"], after["cells"], strict=True):
            assert len(current["attempts"]) == 1
            assert current["attempts"][0]["input_sha256"] == old["attempts"][0]["input_sha256"]
            assert current["attempts"][0]["result_sha256"]
        assert after["cells"][0]["attempts"][0]["result_sha256"] == original["result_sha256"]
        for left, right in zip(after["cells"][::2], after["cells"][1::2], strict=True):
            assert left["changes"] == right["changes"] and left["sample_id"] == right["sample_id"]
        repeated = x.request("/case-sets/sample", dict(sampled(1000), name="Recreated after restart"))
        assert repeated["input_sha256"] == data["input_sha256"]
        assert [(r["sample_id"], r["changes"]) for r in repeated["cases"]] == [
            (r["sample_id"], r["changes"]) for r in data["cases"]
        ]
        changed = dict(sampled(1000), name="Adjusted duration")
        changed["ranges"][-1]["high"] = 9
        distinct = x.request("/case-sets/sample", changed)
        assert distinct["input_sha256"] != data["input_sha256"]
        assert x.request("/case-sets/" + data["id"])["cases"] == data["cases"]
        print(
            f"1,000 pairs, {limit} workers, one lost lease, submit through restart and read: {elapsed:.3f}s"
        )


def test_frozen_order_survives_racing_batches_and_restore(planning, tmp_path):
    x = planning
    body = candidates(x)
    reverse = dict(body, option_version_ids=body["option_version_ids"][::-1])
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(accepted, x, "/batches", payload) for payload in (body, reverse)]
        first, second = [job.result() for job in jobs]
    assert x.request("/case-sets/" + body["case_set_id"])["version"] == 2
    assert first["case_set_id"] == second["case_set_id"]
    assert drain(x) == 20

    def paired(batch):
        state = x.request("/batches/" + batch["id"] + "/analysis")
        versions = {a["option_version_id"]: a["name"] for a in state["alternatives"]}
        assert list(versions) == state["option_version_ids"]
        return {
            (c["sample_id"], versions[c["option_version_id"]]): (
                c["changes"],
                c["attempts"][0]["input_sha256"],
                c["attempts"][0]["result_sha256"],
            )
            for c in state["cells"]
        }

    expected = paired(first)
    assert expected == paired(second) and len(expected) == 10
    event = x.request("/injections", prepare_event(x))
    fast, lean = body["option_version_ids"]
    pair = accepted(x, "/rehearsals", dict(x.conditions, option_version_id=lean, injection_id=event["id"]))
    path = "/rehearsals/" + pair["id"]
    _audit(x, "dt.injection.created", event["id"])
    _audit(x, "dt.rehearsal.created", pair["id"])
    fail(x, pair["affected"]["id"])
    bad = x.request(path)["affected"]
    accepted(x, f"/runs/{bad['id']}/retry", {}, version=bad["version"])
    assert drain(x) == 1
    accepted(x, path + "/revision", {"option_version_id": fast}, version=x.request(path)["version"])
    assert drain(x) == 1
    original = x.request(path)
    archive = ArchiveStore(tmp_path / "aimi.sqlite", "admin")
    snapshot = archive.create(x.xid)["id"]
    restored = restore(archive, snapshot, str(uuid4()), {x.xid: x.g})
    x.g = restored["generations"][x.xid]
    x.client.headers.update({"X-Generation": x.g})
    x.request(path, expected=404)
    batches = x.request("/batches")["items"]
    assert len(batches) == 2 and all(paired(batch) == expected for batch in batches)
    (loaded,) = x.request("/rehearsals")["items"]
    reloaded = x.request("/rehearsals/" + loaded["id"])
    assert loaded["status"] == reloaded["status"] == "complete" and reloaded["comparable"]
    assert reloaded["injection"]["effect_sha256"] == event["effect_sha256"]
    assert reloaded["injection"]["id"] != event["id"]
    assert len(reloaded["attempts"]["affected"]) == 2
    assert reloaded["affected"]["conditions"] == reloaded["revised"]["conditions"]
    for label in ("control", "affected", "revised"):
        for field in ("input_sha256", "result_sha256", "staff_min", "completion_xt", "objective_met"):
            assert reloaded[label][field] == original[label][field]
    assert reloaded["revised"]["completion_xt"] == stamp(57)
    assert any(t["path"] == ["REPORT", "INSPECT", reloaded["injection"]["id"]] for t in reloaded["trace"])
    assert not x.db.execute("PRAGMA foreign_key_check").fetchall()


def test_handover_propagates_through_staff_waits_and_blocked_milestones(planning):
    x = planning
    fast = x.request("/option-generations", x.conditions)["options"][0]
    # Let inspection claim four of five people first. The five-person equipment
    # check then needs the inspection staff, even without a predecessor link.
    steps = fast["head"]["plan"]
    next(a for a in steps if a["code"] == "EQUIP")["earliest_xt"] = stamp(31)
    plan = x.request("/options", {"name": "Limited capacity", "plan": steps})

    def rehearse(horizon, capacity=5):
        event = x.request("/injections", dict(prepare_event(x), horizon_xt=stamp(horizon)))
        payload = dict(
            x.conditions,
            horizon_xt=stamp(horizon),
            max_concurrent_staff=capacity,
            option_version_id=plan["head"]["id"],
            injection_id=event["id"],
        )
        linked = accepted(x, "/rehearsals", payload)
        assert drain(x) == 2
        result = x.request("/rehearsals/" + linked["id"])
        paths = {v["activity_code"]: v["path"] for v in result["trace"]}
        expected = ["EQUIP", "staff"]
        if horizon > 45 and capacity == 5:
            expected.extend(["INSPECT", event["id"]])
        assert paths["EQUIP"] == expected
        return result, paths

    finished, paths = rehearse(90)
    assert paths["REPORT"] == ["REPORT", *paths["EQUIP"]]
    assert finished["control"]["completion_xt"] == stamp(59)
    assert finished["affected"]["completion_xt"] == stamp(66)
    assert finished["affected_minus_control"] == dict(
        finish_delta_min=7, staff_delta_min=28, attainment_changed=True
    )
    held, _ = rehearse(50)
    assert held["affected"]["completion_xt"] is None
    assert held["affected"]["staff_min"] == 80
    assert held["affected_minus_control"]["finish_delta_min"] is None
    # Neither a shorter-than-normal horizon nor an impossible staffing
    # requirement can be blamed on the injected extension.
    rehearse(44)
    rehearse(50, capacity=4)


def test_competing_rehearsal_revisions_leave_execution_and_outcomes_unchanged(demo):
    d = setup(demo)
    choice = approve(d)
    control(d)
    complete(d, "09:54")

    def evidence():
        return {
            table: [
                tuple(r)
                for r in d.db.execute(
                    f"SELECT * FROM {table} WHERE exercise_id=? ORDER BY rowid", (d.north["generation"],)
                )
            ]
            for table in ("dt_execution", "dt_outcome", "dt_decision", "dt_report")
        }

    original = evidence()
    assert len(original["dt_outcome"]) == 3 and len(original["dt_execution"]) == 1
    library = d.call("/event-templates")
    delay = next(v for v in library["items"] if v["code"] == "HANDOVER")
    effect = dict(
        event_template_id=delay["id"], baseline_id=d.ready["id"], at_xt=stamp(35), horizon_xt=stamp(90)
    )
    event = d.call("/injections", effect)
    payload = dict(
        d.conditions, option_version_id=d.plans["Lean"]["option_version_id"], injection_id=event["id"]
    )
    study = d.call("/rehearsals", payload, code=202)
    assert drain(d) == 2
    path = "/rehearsals/" + study["id"]
    route = "dt/exercises/" + d.north["id"] + path + "/revision"

    def revise(name):
        return d.http.post(
            route,
            json={"option_version_id": d.plans[name]["option_version_id"]},
            headers={
                "X-Generation": d.north["generation"],
                "If-Match": '"1"',
                "Idempotency-Key": str(uuid4()),
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = sorted(pool.map(revise, ["Fast", "Current"]), key=lambda r: r.status_code)
    assert [response.status_code for response in responses] == [202, 409]
    assert responses[1].json()["code"] == "VERSION_CONFLICT"
    assert drain(d) == 1
    saved = d.call(path, client=d.client("demo-planner"))
    assert saved["version"] == 2 and saved["status"] == "complete"
    assert saved["revised"]["id"] == responses[0].json()["revised"]["id"]
    assert saved["affected"]["conditions"] == saved["revised"]["conditions"]
    assert saved["control"]["conditions"]["injection_id"] is None
    assert saved["affected"]["conditions"]["injection_id"] == event["id"]
    assert d.call("/decisions/" + choice["id"] + "/review")["actual_staff_min"] == 136
    assert evidence() == original
