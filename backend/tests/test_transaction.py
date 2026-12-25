"""Scoped writes under reset, grant, head, lease and audit races."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier
from uuid import UUID

import pytest

from aimi.core.db import (
    Conflict,
    Head,
    Lease,
    connect,
    create_exercise,
    immediate,
    initialize,
    receipt_history,
    record_receipt,
    resolve,
    write,
)
from aimi.worker import claim, enqueue

FIXTURE = Path(__file__).parents[2] / "fixtures/db/evidence.sql"


@pytest.fixture
def db(tmp_path):
    with closing(initialize(tmp_path / "data.db")) as conn:
        conn.executescript(FIXTURE.read_text(encoding="utf8"))
        yield conn


def context(db, actor="owner", scope_id="scope"):
    return resolve(
        db,
        actor=actor,
        role="test_owner",
        scope_id=scope_id,
        permission="test.write",
        correlation_id="test-correlation",
        operation_id="operation",
    )


def change(db, access, callback, **kwargs):
    return write(
        db,
        access,
        callback,
        action="rename",
        object_type="exercise",
        object_id=access.generation,
        expected_version=3,
        previous={"name": "Synthetic test"},
        new={"name": "Revised"},
        **kwargs,
    )


def mutate(c):
    c.execute("UPDATE dt_exercise SET name='Revised' WHERE id='gen'")
    return enqueue(c, kind="probe", payload={"values": [1, 2]}, key="follow-up", generation="gen", now=1)


def test_scope_creation_uses_distinct_ids_and_is_atomic(db):
    kwargs = dict(
        code="EX-NEW",
        name="New",
        package_id="pkg",
        snapshot="initial",
        context="air_defence",
        start_xt=42,
        operation_id="new",
        now=1,
    )

    def fail(c):
        create_exercise(c, **kwargs)
        raise RuntimeError("import failed")

    with pytest.raises(RuntimeError):
        immediate(db, fail)
    assert not db.execute("SELECT 1 FROM dt_exercise_scope WHERE code='EX-NEW'").fetchone()
    sid, gid = immediate(db, lambda c: create_exercise(c, **kwargs))
    assert UUID(sid) != UUID(gid)
    assert db.execute("SELECT active_id FROM dt_exercise_scope WHERE id=?", (sid,)).fetchone()[0] == gid
    assert db.execute("SELECT scope_id FROM dt_activation WHERE exercise_id=?", (gid,)).fetchone()[0] == sid


def test_scope_recheck_and_history_after_activation(db):
    access = context(db)
    for actor, scope in [("author", "scope"), ("owner", "missing")]:
        with pytest.raises(Conflict) as ex:
            context(db, actor, scope)
        assert (ex.value.status, ex.value.code) == (404, "NOT_FOUND")
    db.executescript("""
        BEGIN IMMEDIATE;
        INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
        SELECT 'next','scope',2,starting_snapshot,name,context,package_id,start_xt,clock_xt FROM dt_exercise;
        UPDATE dt_exercise_scope SET active_id='next';
        INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES('scope','next',10000,'activate');
        COMMIT;
    """)
    before = list(db.iterdump())
    with pytest.raises(Conflict, match="STALE_GENERATION"):
        change(db, access, mutate)
    assert before == list(db.iterdump())
    assert len(receipt_history(db, context(db), generation="gen")) == 6
    assert not receipt_history(db, context(db), generation="absent")


def test_equal_time_receipt_order_not_uuid_order(db):
    access = context(db)

    def append(c):
        for kind, obj in zip(
            ("report", "assumption", "decision", "correction"), ("z", "y", "x", "a"), strict=True
        ):
            record_receipt(c, access, received_xt=8000, kind=kind, object_id=obj)

    change(db, access, append)
    rows = receipt_history(db, access)[-4:]
    assert [r["seq"] for r in rows] == [7, 8, 9, 10]
    assert [r["object_id"] for r in rows] == ["z", "y", "x", "a"]
    assert db.execute("SELECT data_origin FROM dt_exercise WHERE id='gen'").fetchone()[0] == "synthetic"


@pytest.mark.parametrize(
    "scenario", ["revoked", "audit", "head", "lease", "enqueue", "capturing", "restoring"]
)
def test_atomic_failure(db, scenario):
    access = context(db)
    kw = {}
    error = Conflict
    if scenario == "revoked":
        db.execute("UPDATE core_role_assignment SET revoked_at=2,revoke_reason='test'")
        match = "NOT_FOUND"
    elif scenario == "audit":
        db.execute("""CREATE TRIGGER stop_audit BEFORE INSERT ON core_audit_event
             BEGIN SELECT RAISE(ABORT,'AUDIT_FAILED'); END""")
        match = "AUDIT_FAILED"
        error = sqlite3.IntegrityError
    elif scenario == "head":
        db.executescript("""BEGIN IMMEDIATE;
          INSERT INTO dt_decision_run VALUES('next','run');
          INSERT INTO dt_decision SELECT 'next',exercise_id,option_version_id,comparison_id,primary_run_id,
             rationale,outstanding_assumptions_json,reconsider_condition,decided_by,decided_xt,decided_at,
             id,'Later evidence' FROM dt_decision;
          COMMIT;""")
        kw["expected_head"] = Head("decision")
        match = "ALREADY_SUPERSEDED"
    elif scenario == "lease":
        immediate(db, lambda c: enqueue(c, kind="probe", payload={}, key="task", generation="gen", now=1))
        job = claim(db, now=lambda: 1, lease_ms=10)
        kw["lease"] = Lease(job.id, job.token)
        times = iter([3, 4, 12])
        kw["now"] = lambda: next(times)
        match = "LEASE_LOST"
    elif scenario == "enqueue":
        immediate(
            db, lambda c: enqueue(c, kind="probe", payload={}, key="follow-up", generation="gen", now=1)
        )
        match = "IDEMPOTENCY_MISMATCH"
    else:
        db.execute(
            """INSERT INTO core_recovery VALUES('lock','restore',NULL,'{"scope":1}',?,NULL,1)""", (scenario,)
        )
        match = "DEMO_RESETTING"
    before = list(db.iterdump())
    with pytest.raises(error, match=match):
        change(db, access, mutate, **kw)
    assert before == list(db.iterdump())


def test_two_writers_one_winner(db, tmp_path):
    barrier = Barrier(2)

    def update(_):
        with closing(connect(tmp_path / "data.db")) as c:
            scope = context(c)
            barrier.wait(timeout=10)
            try:
                return change(c, scope, mutate)
            except Conflict as e:
                return (e.status, e.code, e.current_version)

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(update, [1, 2]))
    assert (409, "VERSION_CONFLICT", 4) in results
    assert db.execute("SELECT id FROM core_task").fetchone()[0] in results
    assert db.execute("SELECT count(*) FROM core_task").fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM core_change_event WHERE topic='rename'").fetchone()[0] == 1
    event = db.execute("SELECT * FROM core_audit_event WHERE action='rename'").fetchone()
    assert (event["actor_user_id"], event["actor_role_code"], event["operation_id"], event["scope_id"]) == (
        "owner",
        "test_owner",
        "operation",
        "scope",
    )
    assert tuple(db.execute("SELECT name,version FROM dt_exercise").fetchone()) == ("Revised", 4)


def test_busy_retries_are_bounded_and_correlated(db, tmp_path):
    with closing(connect(tmp_path / "data.db")) as other:
        # Production's 5000ms timeout is checked separately. Only the test lowers it.
        other.execute("PRAGMA busy_timeout=1")
        trace = []
        other.set_trace_callback(trace.append)
        db.execute("BEGIN IMMEDIATE")
        try:
            with pytest.raises(Conflict, match="DATABASE_BUSY") as ex:
                immediate(other, mutate, correlation_id="busy-1")
            assert (ex.value.correlation_id, ex.value.status) == ("busy-1", 503)
            assert trace.count("BEGIN IMMEDIATE") == 4
            assert not other.in_transaction
            assert other.execute("SELECT count(*) FROM core_task").fetchone()[0] == 0
        finally:
            db.rollback()


@pytest.mark.parametrize("stage", ["capturing", "restoring"])
def test_archive_only_pauses_publication_not_durable_history(db, stage):
    access = context(db)
    before = receipt_history(db, access)
    db.execute("""INSERT INTO core_recovery VALUES('op','restore',NULL,'{"scope":1}',?,NULL,0)""", (stage,))
    assert receipt_history(db, access) == before
    assert not db.in_transaction
    with pytest.raises(Conflict, match="DEMO_RESETTING"):
        change(db, access, mutate)


def test_history_cannot_mix_permissions_and_new_receipts_across_snapshots(db, tmp_path):
    access = context(db)
    prior = receipt_history(db, access)
    invoked = False
    with closing(connect(tmp_path / "data.db")) as writer:

        def interleave(statement):
            nonlocal invoked
            if "FROM dt_receipt_order" in statement and not invoked:
                invoked = True
                writer.executescript("""
                   BEGIN IMMEDIATE;
                   UPDATE core_role_assignment SET revoked_at=10,revoke_reason='scope changed';
                   INSERT INTO dt_receipt_order VALUES('gen',7,5001,'report','new');
                   UPDATE dt_exercise SET committed_seq=7;
                   COMMIT;
                """)

        db.set_trace_callback(interleave)
        try:
            rows = receipt_history(db, access)
        finally:
            db.set_trace_callback(None)
        assert invoked and len(rows) == len(prior)
        assert not db.in_transaction
        with pytest.raises(Conflict, match="NOT_FOUND"):
            receipt_history(db, access)
        assert not db.in_transaction


def test_failed_write_removes_allocated_receipt_and_all_effects(db):
    scope = context(db)
    old = list(db.iterdump())

    def fail(c):
        record_receipt(c, scope, received_xt=7000, kind="report", object_id="pending")
        mutate(c)
        raise RuntimeError("fail")

    with pytest.raises(RuntimeError, match="fail"):
        change(db, scope, fail)
    assert not db.in_transaction and old == list(db.iterdump())


def test_receipt_reader_respects_callers_transaction(db):
    scope = context(db)
    db.execute("BEGIN IMMEDIATE")
    try:
        record_receipt(db, scope, received_xt=7000, kind="report", object_id="own")
        assert receipt_history(db, scope)[-1]["object_id"] == "own"
        assert db.in_transaction
        with pytest.raises(ValueError, match="Nested"):
            immediate(db, lambda c: None)
    finally:
        db.rollback()
    assert len(receipt_history(db, scope)) == 6
