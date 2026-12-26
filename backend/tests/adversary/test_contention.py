"""Independent role, genuine signed-in HTTP operations, F04 isolation and actual job dispatch."""

import json
import sqlite3
from contextlib import closing
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.core.archives.service import ArchiveStore
from aimi.core.db import Conflict, immediate, initialize
from aimi.core.http import digest
from aimi.core.permissions import migrate
from aimi.core.recovery.activation import restore
from aimi.dt.adversary import model
from aimi.dt.packages import build_package, publish, staged, unpack
from aimi.dt.picture.common import checksum
from aimi.worker.compute import evaluate
from aimi.worker.queue import ATTEMPTS, LEASE_MS, claim, finish

NOW = 1_800_000_000_000
FIX = Path(__file__).parents[3] / "fixtures"


@pytest.fixture
def trial(tmp_path):
    path = tmp_path / "model.sqlite"
    north, lantern = (unpack(build_package(FIX / k)) for k in ("EX-NORTH-01", "EX-LANTERN-01"))
    with closing(initialize(path)) as db:
        migrate(db)
        for user in ("model-planner", "model-viewer", "model-other", "operator"):
            db.execute(
                """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
                VALUES(?,?,?,'!disabled',0,?)""",
                (user, user, user, NOW),
            )
            db.execute(
                """INSERT INTO core_session(token_hash,user_id,csrf_hash,created_at,last_seen_at,expires_at)
                VALUES(?,?,?,?,?,?)""",
                (digest(user), user, digest("csrf"), NOW, NOW, NOW + 100000),
            )
        for package in (north, lantern):
            staged(path, package)

        def installation(c):
            return [
                publish(c, p, "operator", None, NOW, str(uuid4()), str(uuid4()), opened=True)
                for p in (north, lantern)
            ]

        ex, story = immediate(db, installation)
        for user, role, scope in [
            ("model-planner", "DT_PLANNER", ex["id"]),
            ("model-viewer", "DT_VIEWER", ex["id"]),
            ("model-other", "DT_PLANNER", story["id"]),
            ("operator", "PLATFORM_ADMIN", None),
        ]:
            db.execute(
                "INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at) VALUES(?,?,?,?,?)",
                (str(uuid4()), user, role, scope, NOW),
            )
        app = create_app(path, log_dir=tmp_path / "logs", now=lambda: NOW)
        with TestClient(app, base_url="http://127.0.0.1") as client:
            client.cookies.set("aimi_session", "model-planner")
            client.headers.update({"X-Generation": ex["generation"], "X-CSRF-Token": "csrf"})
            base = "/api/v1/dt/exercises/" + ex["id"]
            captured = client.post(
                base + "/baselines",
                json={"name": "Service slots", "assumption_ids": []},
                headers={"Idempotency-Key": str(uuid4())},
            )
            assert captured.status_code == 200, captured.text[:300]
            url = base + "/adversary"
            info = client.get(url + "/model")
            assert info.status_code == 200, info.text[:300]
            package = info.json()["model"]
            body = dict(
                baseline_id=captured.json()["id"],
                model_version=package["model_version"],
                model_sha256=package["model_sha256"],
                config={"waiting": 5, "arrivals_per_minute": 0, "duration_min": 8},
            )
            yield SimpleNamespace(
                client=client, db=db, base=base, url=url, body=body, ex=ex, story=story, path=path
            )
        for handler in app.state.logger.handlers:
            handler.close()


def request(x, resource, body=None, expected=200, *, key=None):
    response = (
        x.client.get(x.url + resource)
        if body is None
        else x.client.post(x.url + resource, json=body, headers={"Idempotency-Key": key or str(uuid4())})
    )
    assert response.status_code == expected, response.text[:650]
    value = response.json()
    if expected < 300:
        assert value["generation"] == x.ex["generation"] and value["data_origin"] == "synthetic"
    else:
        assert response.headers["content-type"].startswith("application/problem+json")
    return value


def queue(x, body=None, key=None):
    return request(x, "/runs", x.body if body is None else body, 202, key=key)


def complete(x, run):
    job = claim(x.db, now=lambda: NOW)
    assert job.kind == "dt.adversary"
    assert json.loads(job.payload_json)["run_id"] == run["id"]
    output = evaluate(job.kind, job.payload_json)
    assert finish(x.db, job, output, now=lambda: NOW + 1) == "succeeded"
    return request(x, "/runs/" + run["id"] + "/result")


def proof(db):
    tables = (
        "dt_report",
        "dt_report_value",
        "dt_baseline",
        "dt_option",
        "dt_option_version",
        "dt_run",
        "dt_run_activity",
        "dt_decision",
        "dt_execution",
        "dt_outcome",
        "dt_story_binding",
        "dt_receipt_order",
    )
    return {name: [tuple(row) for row in db.execute("SELECT * FROM " + name)] for name in tables}


def test_t1_t2_t4_real_scope_actual_inputs_history_and_no_writes(trial, monkeypatch):
    x = trial
    monkeypatch.setattr(model, "ACTIVE_VERSION", "1.0.0")
    original = request(x, "/model")["model"]
    x.body.update(model_version=original["model_version"], model_sha256=original["model_sha256"])
    before = proof(x.db)
    key = str(uuid4())
    first = queue(x, key=key)
    assert queue(x, key=key) == first
    assert request(x, "/runs")["total"] == 1
    assert request(x, "/runs/" + first["id"])["status"] == "queued"
    assert request(x, "/runs/" + first["id"] + "/result", expected=409)["code"] == "MODEL_NOT_READY"
    model_run = complete(x, first)
    assert model_run["model"]["validation_status"] == "Unvalidated"
    assert model_run["recorded_outcome"] is None
    assert [row["action"] for row in model_run["trace"]][:4] == [
        "submit_pair",
        "submit_pair",
        "submit_one",
        "idle",
    ]
    assert all(row["basis"] == "recorded" for row in model_run["observations"])
    assert all(row["basis"] == "ai_simulation" for row in model_run["trace"])
    assert len(model_run["trace"]) == 8
    assert model_run["trace"][0]["instant_xt"] == model_run["baseline_xt"]
    assert [e["instant_xt"] for e in model_run["trace"]] == sorted(
        e["instant_xt"] for e in model_run["trace"]
    )
    changed = deepcopy(x.body)
    changed["config"]["waiting"] = 1
    request(x, "/runs", changed, 409, key=key)
    variant = complete(x, queue(x, changed))
    assert variant["trace"][0]["instant_xt"] == model_run["trace"][0]["instant_xt"]
    assert variant["trace"][0]["action"] == "submit_one"
    assert variant["observations"] == model_run["observations"]
    assert variant["input_sha256"] != model_run["input_sha256"]
    monkeypatch.setattr(model, "ACTIVE_VERSION", "1.1.0")
    assert request(x, "/model")["model"]["model_version"] == "1.1.0"
    replay = request(x, "/runs/" + first["id"] + "/replay")
    again = complete(x, request(x, "/runs/" + first["id"] + "/repeat", {}, 202))
    for field in ("model", "trace", "result_sha256", "input_sha256", "baseline_sha256"):
        assert replay[field] == again[field] == model_run[field]
    x.client.cookies.set("aimi_session", "model-viewer")
    assert request(x, "/runs/" + first["id"] + "/result")["trace"] == model_run["trace"]
    request(x, "/runs", x.body, 403)
    request(x, "/runs/" + first["id"] + "/repeat", {}, 403)
    request(x, "/runs/" + first["id"] + "/cancel", {"version": 1}, 403)
    assert proof(x.db) == before
    with pytest.raises(sqlite3.IntegrityError):
        x.db.execute("UPDATE dt_adversary_run SET trace_json='[]' WHERE id=?", (first["id"],))
    with pytest.raises(sqlite3.IntegrityError):
        x.db.execute("DELETE FROM dt_adversary_run WHERE id=?", (first["id"],))


def test_t3_wrong_scope_future_and_missing_original_artifacts(trial, monkeypatch, tmp_path):
    x = trial
    first = queue(x)
    done = complete(x, first)
    before = proof(x.db)
    path = "/runs/" + first["id"]
    x.client.cookies.set("aimi_session", "model-other")
    for route in ("/model", "/runs", path, path + "/result", path + "/replay"):
        assert "input_sha256" not in request(x, route, expected=404)
    x.client.headers.update({"X-Generation": x.story["generation"]})
    blocked = x.client.get("/api/v1/dt/exercises/" + x.story["id"] + "/adversary/model")
    assert blocked.status_code == 404
    x.client.cookies.set("aimi_session", "model-planner")
    request(x, path, expected=409)
    x.client.headers.update({"X-Generation": x.ex["generation"]})
    for field in ("story", "playback_speed", "clip", "forecast", "input_observations"):
        request(x, "/runs", dict(x.body, **{field: "unsupported"}), 422)
    for config in ({"waiting": -1}, {"waiting": True}, {"duration_min": 61}, {"arrivals_per_minute": 1000}):
        body = dict(x.body, config={**x.body["config"], **config})
        request(x, "/runs", body, 422)
    for item in (dict(x.body, model_version="../../other"), dict(x.body, model_sha256="f" * 64)):
        request(x, "/runs", item, 409)
    request(x, "/runs", dict(x.body, baseline_id="unknown"), 404)
    synthetic = json.loads(
        x.db.execute("SELECT inputs_json FROM dt_adversary_run WHERE id=?", (first["id"],)).fetchone()[0]
    )
    report = next(item for item in synthetic["observations"] if item["receipt_seq"])
    report["received_xt"] = synthetic["baseline_xt"] + 1
    with pytest.raises(ValueError):
        model.simulate(synthetic)
    monkeypatch.setattr(model, "ROOT", tmp_path)
    assert request(x, "/model")["model"] is None
    for route in (path + "/result", path + "/replay"):
        error = request(x, route, expected=409)
        assert error["code"] == "MODEL_UNAVAILABLE" and "trace" not in error
    for raw in (b"{}", b"not a tree", json.dumps(done["model"]).encode()):
        (tmp_path / (model.ACTIVE_VERSION + ".json")).write_bytes(raw)
        request(x, "/runs", x.body, 409)
        request(x, path + "/repeat", {}, 409)
    assert request(x, "/runs")["total"] == 1
    assert before == proof(x.db)


def test_t3_cancellation_lease_revocation_and_integrity(trial):
    x = trial
    first = queue(x)
    path = "/runs/" + first["id"]
    job = claim(x.db, now=lambda: NOW)
    generated = evaluate(job.kind, job.payload_json)
    request(x, path + "/cancel", {"version": 1}, 409)
    cancelled = request(x, path + "/cancel", {"version": 2})
    assert cancelled["status"] == "cancelled" and cancelled["result_sha256"] is None
    with pytest.raises(Conflict):
        finish(x.db, job, generated, now=lambda: NOW + 10)
    request(x, path + "/result", expected=409)
    second = queue(x)
    old = claim(x.db, now=lambda: NOW)
    new = claim(x.db, now=lambda: NOW + LEASE_MS + 1)
    assert new.id == old.id and new.token != old.token
    output = evaluate(old.kind, old.payload_json)
    with pytest.raises(Conflict):
        finish(x.db, old, output, now=lambda: NOW + LEASE_MS + 2)
    with pytest.raises(Conflict):
        finish(x.db, new, dict(output, trace=[]), now=lambda: NOW + LEASE_MS + 2)
    assert finish(x.db, new, output, now=lambda: NOW + LEASE_MS + 3) == "succeeded"
    assert request(x, "/runs/" + second["id"] + "/result")["trace"] == generated["trace"]
    third = queue(x)
    blocked = claim(x.db, now=lambda: NOW)
    x.db.execute(
        """UPDATE core_role_assignment SET revoked_at=?,revoke_reason='trial'
                  WHERE user_id='model-planner'""",
        (NOW,),
    )
    assert (
        finish(x.db, blocked, evaluate(blocked.kind, blocked.payload_json), now=lambda: NOW + 1) == "failed"
    )
    x.client.cookies.set("aimi_session", "model-viewer")
    failed = request(x, "/runs/" + third["id"])
    assert failed["status"] == "failed" and failed["error_code"] == "MODEL_ACCESS_LOST"
    assert failed["result_sha256"] is None


def test_t3_worker_failure_missing_content_and_empty_source(trial, tmp_path, monkeypatch):
    x = trial
    run = queue(x)
    started = claim(x.db, now=lambda: NOW)
    computed = evaluate(started.kind, started.payload_json)
    pending = queue(x)
    monkeypatch.setattr(model, "ROOT", tmp_path)
    assert finish(x.db, started, computed, now=lambda: NOW + 1) == "failed"
    for i in range(ATTEMPTS):
        stamp = NOW + 2 + i * 10000
        job = claim(x.db, now=lambda: stamp)
        with pytest.raises(model.ModelUnavailable):
            evaluate(job.kind, job.payload_json)
        status = finish(x.db, job, failed=True, now=lambda: stamp + 1)
        assert status == ("failed" if i == ATTEMPTS - 1 else "queued")
    for key in (run["id"], pending["id"]):
        state = request(x, "/runs/" + key)
        assert state["status"] == "failed" and state["error_code"] == "MODEL_UNAVAILABLE"
        assert state["result_sha256"] is None
    assert not x.db.execute("SELECT 1 FROM dt_adversary_run WHERE trace_json IS NOT NULL").fetchone()


def test_t2_archived_trace_and_queued_task_survive_rebinding(trial):
    x = trial
    first = complete(x, queue(x))
    queue(x)
    store = ArchiveStore(x.path, "operator")
    scope = x.ex["id"]
    archive = store.create(scope)["id"]
    active = restore(store, archive, str(uuid4()), {scope: x.ex["generation"]})["generations"][scope]
    x.db.execute("UPDATE dt_exercise SET status='open' WHERE id=?", (active,))
    x.ex["generation"] = active
    x.client.headers.update({"X-Generation": active})
    request(x, "/runs/" + first["id"], expected=404)
    rows = request(x, "/runs")["items"]
    assert len(rows) == 2
    done = next(row for row in rows if row["status"] == "succeeded")
    queued = next(row for row in rows if row["status"] == "queued")
    assert done["baseline_id"] != first["baseline_id"]
    replay = request(x, "/runs/" + done["id"] + "/replay")
    assert replay["trace"] == first["trace"] and replay["result_sha256"] == first["result_sha256"]
    assert complete(x, queued)["input_sha256"] == first["input_sha256"]


def test_state_changes_at_same_instant_expiry_and_forged_result():
    from aimi.core.http import Problem
    from aimi.dt.adversary.service import verify_trace

    obs = [
        dict(
            exercise_ref=f"desk-{i}",
            availability="known_available",
            observed_xt=NOW,
            received_xt=NOW,
            expires_xt=NOW + 60000,
            receipt_seq=i + 1,
            conflicting=False,
            basis="recorded",
        )
        for i in range(3)
    ]
    data = dict(
        data_origin="synthetic",
        baseline_xt=NOW,
        baseline_sha256="a" * 64,
        package_sha256="b" * 64,
        model=model.load().metadata(),
        config=dict(waiting=9, arrivals_per_minute=0, duration_min=3),
        observations=obs,
    )
    full = model.simulate(data)
    assert [s["action"] for s in full["trace"]] == ["submit_pair", "submit_pair", "wait"]
    assert full == model.simulate(data)
    obs[2]["conflicting"] = True
    limited = model.simulate(data)
    assert [s["action"] for s in limited["trace"]] == ["submit_one", "submit_one", "wait"]
    verify_trace(data, limited["trace"], limited["result_sha256"])
    forged = deepcopy(limited["trace"])
    forged[0]["reason"] = "Unrelated reason"
    with pytest.raises(Problem) as rejected:
        verify_trace(data, forged, checksum(forged))
    assert rejected.value.code == "MODEL_RESULT_UNAVAILABLE"
    obs[2]["received_xt"] = NOW + 1
    with pytest.raises(ValueError):
        model.simulate(data)
    obs[2].update(received_xt=NOW, basis="ai_simulation")
    with pytest.raises(ValueError):
        model.simulate(data)
