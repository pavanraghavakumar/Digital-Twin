"""Worker and process boundary tests. All time-dependent paths use an injected clock."""

import json
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path

import psutil
import pytest

from aimi.core.db import Conflict, connect, immediate, initialize
from aimi.worker import claim, enqueue, finish, health, prune
from aimi.worker.__main__ import pool_size
from aimi.worker.compute import evaluate


@pytest.fixture
def db(tmp_path):
    with closing(initialize(tmp_path / "queue.db")) as c:
        c.executescript((Path(__file__).parents[2] / "fixtures/db/evidence.sql").read_text(encoding="utf8"))
        yield c


def submit(c, key="sum", payload=None):
    return immediate(
        c,
        lambda db: enqueue(
            db, kind="probe", key=key, payload=payload or {"values": [2, 3]}, generation="gen", now=100
        ),
    )


def test_dedupe_and_stale_owner_cannot_publish(db):
    task = submit(db)
    assert task == submit(db)
    with pytest.raises(Conflict, match="IDEMPOTENCY_MISMATCH"):
        submit(db, payload={"values": [1]})
    first = claim(db, now=lambda: 101, lease_ms=10)
    assert submit(db) == task
    assert claim(db, now=lambda: 110) is None
    second = claim(db, now=lambda: 111, lease_ms=10)
    assert first.token != second.token and first.id == second.id == task
    with pytest.raises(Conflict, match="LEASE_LOST"):
        finish(db, first, 99, now=lambda: 112)
    assert finish(db, second, evaluate(second.kind, second.payload_json), now=lambda: 113) == "succeeded"
    before = list(db.iterdump())
    for job in [first, second]:
        with pytest.raises(Conflict, match="LEASE_LOST"):
            finish(db, job, 99, now=lambda: 114)
    assert list(db.iterdump()) == before
    assert (
        json.loads(
            db.execute("SELECT new_json FROM core_audit_event WHERE object_id=?", (task,)).fetchone()[0]
        )["result"]
        == 5
    )
    assert db.execute("SELECT count(*) FROM core_change_event WHERE object_id=?", (task,)).fetchone()[0] == 1


def test_crash_and_expiry_during_publication(db, tmp_path):
    task = submit(db)
    first = claim(db, now=lambda: 101, lease_ms=10)
    before = list(db.iterdump())

    def crash(c, job, result):
        c.execute("INSERT INTO core_setting(key,value_json,updated_at) VALUES('result','2',0)")
        raise RuntimeError("crash")

    with pytest.raises(RuntimeError, match="crash"):
        finish(db, first, 1, publish=crash, now=lambda: 102)
    times = iter([103, 111])
    with pytest.raises(Conflict, match="LEASE_LOST"):
        finish(db, first, 1, now=lambda: next(times))
    assert list(db.iterdump()) == before
    with closing(connect(tmp_path / "queue.db")) as c:
        successor = claim(c, now=lambda: 112)
        assert successor.id == task
        finish(c, successor, 5, now=lambda: 113)
    assert not claim(db, now=lambda: 1000000)
    assert db.execute("SELECT count(*) FROM core_audit_event WHERE object_id=?", (task,)).fetchone()[0] == 1


def test_three_failures_backoff_health_and_sibling(db, tmp_path):
    path = tmp_path / "queue.db"
    bad = submit(db, key="failure")
    submit(db, key="sibling")
    assert health(path, now=120) == {"running": 0, "queued": 2, "failed": 0, "oldest_waiting_ms": 20}
    for i, t in enumerate((100, 1100, 3100), start=1):
        job = claim(db, now=lambda: t)
        assert (job.id, job.attempt) == (bad, i)
        status = finish(db, job, failed=True, now=lambda: t)
        if i == 1:
            sibling = claim(db, now=lambda: t)
            assert sibling.id != bad
            assert finish(db, sibling, 5, now=lambda: t) == "succeeded"
        if i < 3:
            assert status == "queued"
            assert claim(db, now=lambda: t + 1000 * i - 1) is None
        else:
            assert status == "failed"
    assert health(path, now=4100)["failed"] == 1
    assert tuple(db.execute("SELECT status,error,attempts FROM core_task WHERE id=?", (bad,)).fetchone()) == (
        "failed",
        "COMPUTATION_FAILED",
        3,
    )
    assert claim(db, now=lambda: 99999) is None


def test_expired_third_lease_terminal(db):
    submit(db)
    for t in (100, 101, 102):
        assert claim(db, now=lambda: t, lease_ms=1)
    assert not claim(db, now=lambda: 103)
    assert tuple(db.execute("SELECT status,error FROM core_task").fetchone()) == ("failed", "LEASE_EXPIRED")


def test_worker_refuses_reset_or_capturing(db):
    submit(db)
    db.execute("""INSERT INTO core_recovery VALUES('lock','restore',NULL,'{"scope":1}','capturing',NULL,1)""")
    assert not claim(db, now=lambda: 100)
    db.execute("UPDATE core_recovery SET stage='finished'")
    job = claim(db, now=lambda: 100)
    db.executescript("""
        BEGIN IMMEDIATE;
        INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
        SELECT 'next','scope',2,starting_snapshot,name,context,package_id,start_xt,clock_xt FROM dt_exercise;
        UPDATE dt_exercise_scope SET active_id='next';
        COMMIT;
    """)
    before = list(db.iterdump())
    with pytest.raises(Conflict, match="STALE_GENERATION"):
        finish(db, job, 5, now=lambda: 101)
    assert before == list(db.iterdump())
    assert not claim(db, now=lambda: 200000)


def test_retention_and_pool(db):
    assert [pool_size(n) for n in (1, 2, 3, 4, 12)] == [1, 1, 1, 2, 2]
    for route, stamp in [
        ("/feed/batches", 1),
        ("/api/v1/feed/reports", 1),
        ("/jobs", 1),
        ("/jobs/current", 1001),
    ]:
        db.execute(
            """INSERT INTO core_idempotency VALUES('owner','key','POST',?,'scope','gen','hash',200,'{}',?)""",
            (route, stamp),
        )
    assert prune(db, now=86401000) == (1, 1)
    assert {r[0] for r in db.execute("SELECT route FROM core_idempotency")} == {
        "/feed/batches",
        "/api/v1/feed/reports",
        "/jobs/current",
    }
    for table in (
        "core_audit_event",
        "core_feed_part",
        "core_feed_receipt",
        "dt_receipt_order",
        "dt_decision",
    ):
        assert db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] > 0


def test_worker_with_real_pool_and_redacted_failure_log(db, tmp_path):
    secret = "DO-NOT-LOG-TEST-REPORT"
    good = submit(db, key="working")
    bad = submit(db, key="invalid", payload={"values": [secret]})
    heartbeat, marker = tmp_path / "worker.json", tmp_path / "stop"
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "aimi.worker",
            "--db",
            str(tmp_path / "queue.db"),
            "--heartbeat",
            str(heartbeat),
            "--stop-file",
            str(marker),
        ],
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        stop = time.monotonic() + 65
        while time.monotonic() < stop:
            assert process.poll() is None
            if db.execute("SELECT COUNT(*) FROM core_task WHERE finished_at IS NOT NULL").fetchone()[0] == 2:
                break
            time.sleep(0.1)
        # Windows virtual environments may spawn the actual interpreter as a child.
        descendants = psutil.Process(process.pid).children(recursive=True)
        assert json.loads(heartbeat.read_text(encoding="utf8"))["pid"] in {
            process.pid,
            *(p.pid for p in descendants),
        }
        assert tuple(db.execute("SELECT status,attempts FROM core_task WHERE id=?", (good,)).fetchone()) == (
            "succeeded",
            1,
        )
        assert tuple(db.execute("SELECT status,attempts FROM core_task WHERE id=?", (bad,)).fetchone()) == (
            "failed",
            3,
        )
    finally:
        marker.touch()
        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=10)
            raise
    assert process.returncode == 0 and not heartbeat.exists()
    logs = (tmp_path / "logs/worker.jsonl").read_text(encoding="utf8")
    assert secret not in logs
    rows = [json.loads(line) for line in logs.splitlines()]
    assert [row["result"] for row in rows] == ["queued", "queued", "failed"]
    assert all(row["correlation_id"] == bad for row in rows)


@pytest.mark.parametrize("other", [True, 1.0])
def test_dedupe_uses_json_types_not_python_numeric_equality(db, other):
    first = submit(db, payload={"values": [1]})
    with pytest.raises(Conflict, match="IDEMPOTENCY_MISMATCH"):
        submit(db, payload={"values": [other]})
    assert db.execute("SELECT id FROM core_task").fetchone()[0] == first


def test_global_and_per_generation_jobs_do_not_collide_during_archive(db):
    gen = submit(db)
    glob = immediate(
        db, lambda c: enqueue(c, kind="probe", payload={"values": [5]}, generation=None, key="sum", now=100)
    )
    assert gen != glob
    db.execute("""INSERT INTO core_recovery VALUES('lock','restore',NULL,'{"scope":1}','capturing',NULL,1)""")
    job = claim(db, now=lambda: 100)
    assert job.id == glob
    assert finish(db, job, 5, now=lambda: 101) == "succeeded"
    assert claim(db, now=lambda: 102) is None
    db.execute("UPDATE core_recovery SET stage='finished'")
    assert claim(db, now=lambda: 103).id == gen


def test_publisher_cannot_mutate_leased_task_inputs_and_commit(db):
    submit(db)
    job = claim(db, now=lambda: 100)
    old = list(db.iterdump())

    def change_payload(conn, job, result):
        conn.execute("UPDATE core_task SET payload_json=? WHERE id=?", ('{"values":[5]}', job.id))
        conn.execute("INSERT INTO core_setting(key,value_json,updated_at) VALUES('published','5',0)")

    with pytest.raises(Conflict, match="LEASE_LOST"):
        finish(db, job, 5, now=lambda: 101, publish=change_payload)
    assert old == list(db.iterdump())


def test_unexpired_job_recovery_observes_due_time_and_rechecks_current_version(db):
    immediate(
        db,
        lambda c: enqueue(
            c, kind="probe", payload={"values": []}, key="delayed", generation="gen", now=1, due=100
        ),
    )
    assert claim(db, now=lambda: 99) is None
    job = claim(db, now=lambda: 100, lease_ms=10)
    assert claim(db, now=lambda: 109) is None
    db.execute("UPDATE core_task SET version=version+1 WHERE id=?", (job.id,))
    with pytest.raises(Conflict, match="LEASE_LOST"):
        finish(db, job, 0, now=lambda: 109)
    fresh = claim(db, now=lambda: 110, lease_ms=10)
    assert fresh.token != job.token
    assert finish(db, fresh, 0, now=lambda: 111) == "succeeded"


def test_prune_preserves_generation_receipts_on_ordinary_report_routes(db):
    from aimi.core.http.operations import Operation, once

    def perform():
        return 201, {"data_origin": "synthetic", "receipt": "recorded"}

    def must_not_run():
        pytest.fail("The accepted report was published twice")

    durable = Operation("owner", "POST", "/api/v1/reports", "feed-part", "scope", "gen")
    transient = Operation("owner", "POST", "/api/v1/reports", "ordinary", "scope", "gen")
    body = {"value": 5}
    immediate(db, lambda c: once(c, durable, body, 0, perform, generation_receipt=True))
    immediate(db, lambda c: once(c, transient, body, 0, perform))
    assert prune(db, now=86_399_999) == (0, 0)
    assert prune(db, now=86_400_000) == (0, 1)
    assert (
        immediate(db, lambda c: once(c, durable, body, 86_400_001, must_not_run, generation_receipt=True))
        == perform()
    )
    assert db.execute("SELECT key FROM core_idempotency").fetchone()[0] == "feed-part"
