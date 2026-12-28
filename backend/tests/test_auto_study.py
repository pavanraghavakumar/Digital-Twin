"""Integrated planner projections, paired cases and offline model jobs."""

import json
from concurrent.futures import ThreadPoolExecutor
from statistics import median
from uuid import uuid4

import pytest
from test_admin_support import NOW, grant, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_batches import accepted, candidates
from test_creator_routes import SCOPE, call, draft
from test_picture import Exercise
from test_simulation_support import planning as planning
from test_simulation_support import run

from aimi.core.archives.service import ArchiveStore
from aimi.core.db import Conflict
from aimi.core.http import Problem
from aimi.core.recovery.activation import restore
from aimi.dt.options import automatic
from aimi.dt.simulation.engine import simulate
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


def pair(x, automatic_study=True):
    versions = candidates(x)["option_version_ids"]
    first, second = [
        run(x, dict(x.conditions, option_version_id=v, automatic_study=automatic_study)) for v in versions
    ]
    return f"/runs/{first['id']}/automatic-study", [first["id"], second["id"]]


def drain(x, *, fail_ai=False):
    jobs = []
    while job := claim(x.db, now=lambda: NOW + 100):
        jobs.append(job.kind)
        if fail_ai and job.kind == "dt.advice":
            assert finish(x.db, job, failed=True, now=lambda: NOW + 100) == "queued"
        else:
            result = evaluate(job.kind, job.payload_json)
            assert finish(x.db, job, result, now=lambda: NOW + 101) == "succeeded"
    if fail_ai:
        for at, status in ((NOW + 1100, "queued"), (NOW + 3100, "failed")):
            attempt = claim(x.db, now=lambda t=at: t)
            assert attempt.kind == "dt.advice"
            assert finish(x.db, attempt, failed=True, now=lambda t=at: t) == status
    return jobs


def test_completed_projections_automatically_queue_paired_cases_and_offline_advice(planning):
    x = planning
    path, ids = pair(x)
    pending = x.request(path)
    assert pending["state"] == "running", pending
    assert pending["pending"] == pending["total"] == 48
    assert pending["advice_status"] == "queued"
    assert pending["run_ids"] == ids
    inputs = [x.request("/runs/" + key)["input_sha256"] for key in ids]
    assert pending["study_key"] == automatic.checksum(["shared-delay-2", "paired-1", 24, 2000, inputs])
    again = accepted(x, path, dict(run_ids=ids[::-1], study_key=pending["study_key"]))
    assert again["batch_id"] == pending["batch_id"]
    jobs = drain(x)
    assert jobs.count("dt.run") == 48 and jobs.count("dt.advice") == 1
    done = x.request(path, members=",".join(ids[::-1]))
    assert done["state"] == "complete"
    assert done["evaluated"] == 48
    assert x.request("/runs")["total"] == 2
    analysis = x.request(f"/batches/{done['batch_id']}/analysis")
    advice = x.request(f"/recommendations/{done['recommendation_id']}")
    assert analysis["case_set_id"] == advice["case_set_id"] == pending["case_set_id"]
    assert analysis["finished"] and len(analysis["alternatives"]) == len(advice["candidates"]) == 2
    assert advice["case_count"] == 24 and advice["approval_required"]
    samples = [candidate["outlook"] for candidate in advice["candidates"]]
    assert len({s["sample_sha256"] for s in samples}) == 1
    for stat in samples:
        rate = stat["attainment"]
        assert rate["evaluated"] == 2000
        assert rate["lower_95"] <= rate["frequency"] <= rate["upper_95"]
        assert 0 < stat["distinct_inputs"] < rate["evaluated"]
        assert 0 <= rate["met"] <= stat["finished"] <= rate["evaluated"]
    saved = x.db.execute("SELECT inputs_json FROM dt_recommendation WHERE id=?", (advice["id"],)).fetchone()
    plans = json.loads(saved[0])["plans"]
    cases = automatic.advice.case_set(x.db, x.g, done["case_set_id"])
    features = automatic._features(dict(plans=plans, dataset=cases))
    assert list(automatic.paired_outlooks(features)) == samples
    # Compare against fully evaluating all 2,000 cases without input deduplication.
    plan = features["plans"][0]
    rows, _, _ = automatic.sample(dict(cases, count=2000), {r["code"]: r for r in plan["plan"]})
    outcomes = [
        simulate(dict(plan, conditions=dict(plan["conditions"], changes=row["changes"]))) for row in rows
    ]
    assert samples[0]["attainment"]["met"] == sum(r["objective_met"] for r in outcomes)
    assert samples[0]["median_effort"] == median(r["staff_min"] for r in outcomes)
    features["dataset"]["cases"][0]["changes"][0]["minutes"] += 1
    with pytest.raises(ValueError, match="Saved cases"):
        list(automatic.paired_outlooks(features))
    assert not drain(x)


class LogisticsExercise(Exercise):
    def __init__(self, client, db, *, delay=10):
        grant(db, "none", "DT_REVIEWER", "scope")
        body = dict(SCOPE, draft=dict(draft(), domain="logistics", delay_minutes=delay))
        receipt = call(client, "validate", body)
        saved = call(client, "save", dict(body, code=receipt["code"], token=receipt["token"], confirmed=True))
        self.client, self.db = client, db
        self.xid, self.g = saved["id"], saved["generation"]
        self.base = "/api/v1/dt/exercises/" + self.xid
        self.document = (
            client.app.state.db_path.parent / "content" / ("p-" + receipt["sha256"]) / "exercise.json"
        )
        token(db, "author", "planner")
        client.cookies.set("aimi_session", "planner")
        client.headers.update({"X-Generation": self.g})
        self.conditions = dict(
            baseline_id=self.request("/baselines", dict(name="Ready", assumption_ids=[]))["id"],
            objective_id=self.request("/objectives")["items"][0]["id"],
            horizon_xt="2026-12-25T09:30:00Z",
            max_concurrent_staff=5,
        )

    def projections(self):
        runs = [
            run(self, dict(self.conditions, option_version_id=v["head"]["id"], automatic_study=True))
            for v in self.request("/options")["items"]
        ]
        return f"/runs/{runs[0]['id']}/automatic-study"


def test_brief_delay_drives_both_replays_and_outlooks_without_replacing_legacy_evidence(runtime, monkeypatch):
    x = LogisticsExercise(*runtime[:2])
    installed = x.request("/case-sets")["items"]
    # Simulate a completed study created before the brief-based policy existed.
    with monkeypatch.context() as patch:
        patch.setattr(automatic, "saved_brief", lambda db, g: {})
        path = x.projections()
        drain(x)
        old = x.request(path)
        prior = x.request("/batches/" + old["batch_id"] + "/analysis")
        assert prior["case_set"]["ranges"][0]["high"] == 8
    ready = x.request(path)
    assert ready["state"] == "ready" and ready["study_key"] != old["study_key"]
    assert "10-minute delay limit" in ready["message"] and "Inspect pumps (ACTION-2)" in ready["message"]
    x.request(path, dict(run_ids=old["run_ids"], study_key=old["study_key"]), 409)
    body = dict(run_ids=ready["run_ids"][::-1], study_key=ready["study_key"])
    pending = accepted(x, path, body)
    assert accepted(x, path, body)["batch_id"] == pending["batch_id"]
    assert len(drain(x)) == 49
    done = x.request(path)
    assert done["state"] == "complete" and "10-minute delay limit" in done["message"]
    report = x.request("/batches/" + done["batch_id"] + "/analysis")
    dataset = automatic.advice.case_set(x.db, x.g, done["case_set_id"])
    assert dataset["ranges"] == [
        dict(kind="duration", code="ACTION-2", unit="min", distribution="uniform", low=0, high=10)
    ]
    rows, _, _ = automatic.sample(dict(dataset, count=2000), {"ACTION-2": {}})
    draws = [row["changes"] for row in rows]
    for version in done["option_version_ids"]:
        cells = [c for c in report["cells"] if c["option_version_id"] == version]
        assert [c["changes"][0]["minutes"] for c in cells] == [c[0]["minutes"] for c in draws[:24]]
        assert x.request("/runs/" + cells[0]["run_id"])["resources"]["max_concurrent_staff"] == 5
    advice = x.request("/recommendations/" + done["recommendation_id"])
    for candidate in advice["candidates"]:
        assert candidate["outlook"]["sample_sha256"] == automatic.checksum(draws)
        assert candidate["outlook"]["distinct_inputs"] == 11
    assert x.request("/case-sets")["items"][: len(installed)] == installed
    assert x.request("/batches/" + old["batch_id"] + "/analysis")["cells"] == prior["cells"]
    assert not drain(x)


def test_unverified_brief_blocks_automatic_sampling_until_restored(runtime):
    x = LogisticsExercise(*runtime[:2], delay=1)
    original = x.document.read_bytes()
    x.document.write_bytes(original.replace(b'"delay_minutes":1', b'"delay_minutes":60'))
    path = x.projections()
    status = x.request(path)
    assert status["state"] == "unsupported" and "could not be verified" in status["message"]
    assert status["study_key"] is None and not drain(x)
    assert x.request("/runs")["total"] == 2
    x.document.write_bytes(original)
    assert x.request(path)["state"] == "ready"
    run(x, dict(x.conditions, option_version_id=status["option_version_ids"][0], automatic_study=True))
    pending = x.request(path)
    assert pending["state"] == "running"
    assert x.request("/case-sets/" + pending["case_set_id"])["ranges"][0]["high"] == 1


def test_advice_failure_and_retry_never_recompute_case_results(planning):
    x = planning
    path, ids = pair(x)
    drain(x, fail_ai=True)
    partial = x.request(path)
    assert partial["state"] == "partial" and partial["advice_status"] == "failed"
    assert partial["evaluated"] == 48
    body = dict(action="retry_advice", study_key=partial["study_key"], run_ids=ids)
    assert accepted(x, path, body)["advice_status"] == "queued"
    assert accepted(x, path, body)["batch_id"] == partial["batch_id"]
    assert drain(x) == ["dt.advice"]
    assert x.request(path)["state"] == "complete"
    assert accepted(x, path, body)["advice_status"] == "succeeded"
    assert not drain(x)


def test_unavailable_model_fails_only_its_worker_task(monkeypatch):
    def reject():
        raise Problem(503, "MODEL_UNAVAILABLE", "Missing training evidence")

    monkeypatch.setattr(automatic.advice, "model", reject)
    payload = json.dumps({"model_sha256": automatic.advice.MODEL_SHA256})
    with pytest.raises(ValueError, match="MODEL_UNAVAILABLE"):
        evaluate("dt.advice", payload)
    assert evaluate("probe", '{"values":[2,3]}') == 5


def test_cancelled_work_is_not_automatically_rescheduled(planning):
    x = planning
    path, ids = pair(x)
    active = x.request(path)
    batch = x.request(
        "/batches/" + active["batch_id"] + "/cancel",
        {"reason": "Plan assumptions changed."},
        headers={"If-Match": f'"{active["batch_version"]}"'},
    )
    assert batch["finished"] and batch["cancelled"] == 48
    again = accepted(x, path, dict(run_ids=ids, study_key=active["study_key"]))
    assert again["state"] == again["advice_status"] == "cancelled"
    assert not drain(x)


def test_worker_scheduling_error_keeps_projection_and_allows_guarded_start(planning, monkeypatch):
    x = planning

    def offline(*args):
        raise RuntimeError("unavailable")

    with monkeypatch.context() as patch:
        patch.setattr(automatic, "_sample", offline)
        path, ids = pair(x)
    assert x.request("/runs/" + ids[1])["status"] == "succeeded" and not drain(x)
    ready = x.request(path)
    assert ready["state"] == "ready"
    x.request(path, dict(run_ids=ids, study_key="a" * 64), 409)
    x.request(path, expected=422, members=",".join([ids[0], ids[0]]))
    assert x.request(path, members=ids[0] + ",other")["state"] == "unsupported"
    body = dict(run_ids=ids, study_key=ready["study_key"])
    x.client.cookies.set("aimi_session", "owner")
    assert x.request(path)["state"] == "ready"
    x.request(path, body, 403)
    x.client.cookies.set("aimi_session", "author")
    assert accepted(x, path, body)["state"] == "running"


def test_same_plan_repeat_and_different_limits_are_not_alternatives(planning):
    x = planning
    first, second = candidates(x)["option_version_ids"]
    body = dict(x.conditions, option_version_id=first, automatic_study=True)
    ref = run(x, body)
    run(x, body)
    run(x, dict(body, option_version_id=second, max_concurrent_staff=7))
    assert x.request(f"/runs/{ref['id']}/automatic-study")["state"] == "waiting"
    assert not drain(x)


def test_concurrent_legacy_comparison_requests_use_one_seed_and_never_adopt_manual_estimates(planning):
    x = planning
    path, ids = pair(x, automatic_study=False)
    current = run(x)
    ids.append(current["id"])
    ready = x.request(path)
    assert ready["state"] == "ready" and len(ready["option_version_ids"]) == 3

    def start(members):
        return accepted(x, path, dict(run_ids=members, study_key=ready["study_key"]))

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(start, (ids, ids[::-1]))
    assert first["case_set_id"] == second["case_set_id"] and first["batch_id"] == second["batch_id"]
    assert first["pending"] == second["pending"] == 72
    manual = x.request(
        "/recommendations",
        dict(
            x.conditions,
            option_version_ids=first["option_version_ids"],
            case_set_id=first["case_set_id"],
            max_concurrent_staff=1,
        ),
    )
    pending = x.request(path)
    assert pending["advice_status"] == "queued" and not pending["recommendation_id"]
    jobs = drain(x)
    assert jobs.count("dt.advice") == 1 and jobs.count("dt.run") == 72
    complete = x.request(path)
    assert complete["state"] == "complete" and complete["recommendation_id"] != manual["id"]
    assert x.request("/runs")["total"] == 3
    assert x.request("/recommendations")["total"] == 2
    assert x.request("/batches")["total"] == 1


def test_recovery_rebinds_queued_tasks_and_finished_evidence_without_recomputation(planning, tmp_path):
    x = planning
    path, _ = pair(x)
    first = x.request(path)
    leased = claim(x.db, now=lambda: NOW + 10)
    archive = ArchiveStore(tmp_path / "aimi.sqlite", "admin")

    def recover():
        snapshot = archive.create(x.xid)["id"]
        x.g = restore(archive, snapshot, str(uuid4()), {x.xid: x.g})["generations"][x.xid]
        x.client.headers.update({"X-Generation": x.g})
        assert x.db.execute("PRAGMA foreign_key_check").fetchall() == []
        active = x.request("/runs")["items"]
        assert len(active) == 2
        return "/runs/" + active[0]["id"] + "/automatic-study"

    path = recover()
    with pytest.raises(Conflict):
        finish(x.db, leased, evaluate(leased.kind, leased.payload_json), now=lambda: NOW + 15)
    new = x.request(path)
    assert new["study_key"] == first["study_key"] and new["batch_id"] != first["batch_id"]
    assert len(drain(x)) == 49
    complete = x.request(path)
    assert complete["state"] == "complete"
    evidence = x.request("/recommendations/" + complete["recommendation_id"])
    after = x.request(recover())
    restored = x.request("/recommendations/" + after["recommendation_id"])
    assert after["state"] == "complete" and after["recommendation_id"] != complete["recommendation_id"]
    assert restored["result_sha256"] == evidence["result_sha256"]
    assert not drain(x)
