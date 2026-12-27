"""Lease ownership, subscription cancellation and cross-session reauthorization."""

import asyncio
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from threading import Barrier
from uuid import uuid4

import pytest

from aimi.core.db import StorageError, check_pragmas
from aimi.dt.information import storage
from aimi.dt.information.connections import StoreConnections
from tests.information.test_information import call, receipt, register, submit
from tests.test_wave3 import demo as demo


def test_background_notification_registration_delivery_timeout_and_teardown():
    async def run():
        initial = len(storage._WAITERS)
        version = storage.change_version()
        waiters = [asyncio.create_task(storage.next_change(version, 5)) for _ in range(4)]
        await asyncio.sleep(0)
        assert len(storage._WAITERS) == initial + 4
        waiters.pop().cancel()
        await asyncio.to_thread(storage.signal_change)
        assert all(await asyncio.gather(*waiters))
        assert await storage.next_change(version, 0)
        assert not await storage.next_change(storage.change_version(), 0.001)
        assert len(storage._WAITERS) == initial

    asyncio.run(run())


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_exclusive_leases_are_bounded_and_rollback_on_release(tmp_path):
    path = tmp_path / "temporary.sqlite"
    path.touch()
    with closing(StoreConnections(path)) as pool:
        with pool.borrow() as db:
            db.execute("CREATE TABLE changes(id INTEGER)")
        with pool.borrow() as reused:
            assert reused is db
            check_pragmas(reused)
            reused.execute("BEGIN")
            reused.execute("INSERT INTO changes VALUES(1)")
        with pytest.raises(sqlite3.ProgrammingError):
            db.execute("SELECT 1")
        with pytest.raises(ValueError), pool.borrow() as failed:
            failed.execute("BEGIN")
            failed.execute("INSERT INTO changes VALUES(2)")
            raise ValueError("cancelled before commit")
        with pytest.raises(sqlite3.ProgrammingError):
            failed.execute("SELECT 1")
        ready = Barrier(4, timeout=15)

        def worker(_):
            with pool.borrow() as handle:
                ready.wait()
                assert handle.execute("SELECT count(*) FROM changes").fetchone()[0] == 0
                return handle

        with ThreadPoolExecutor(max_workers=4) as workers:
            handles = list(workers.map(worker, range(4)))
        assert len(set(handles)) == 4
        assert len(pool.idle) == 2
    for handle in handles:
        with pytest.raises(sqlite3.ProgrammingError):
            handle.execute("SELECT 1")
    with pytest.raises(StorageError), pool.borrow():
        pytest.fail("lease after shutdown")


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_shutdown_during_borrow_and_independent_store_lifetimes(tmp_path):
    a, b = tmp_path / "a.sqlite", tmp_path / "b.sqlite"
    a.touch()
    b.touch()
    with closing(StoreConnections(a)) as first, closing(StoreConnections(b)) as second:
        with first.borrow() as left, second.borrow() as right:
            left.execute("PRAGMA user_version=10")
            first.close()
            assert right.execute("PRAGMA user_version").fetchone()[0] == 0
        with pytest.raises(sqlite3.ProgrammingError):
            left.execute("SELECT 1")
        with second.borrow() as after:
            assert after is right and not after.in_transaction


def test_wakeup_follows_durable_outbox_and_precedes_identity_flush(demo, monkeypatch):
    source = register(demo, "GUARD")
    item = receipt(demo, source, "G-1")
    key = str(uuid4())
    main_lease, notify = storage.identity_connection, storage.signal_change
    guard = []
    observations = []

    @contextmanager
    def observed(request):
        with main_lease(request) as main:
            guard.append(main)
            try:
                yield main
            finally:
                guard.pop()

    def wake():
        # A different connection must already see the whole journal commit.
        with storage.opened(demo.path) as reader:
            observations.append(
                (
                    guard[-1].in_transaction,
                    reader.execute("SELECT count(*) FROM info_record").fetchone()[0],
                    reader.execute("SELECT max(seq) FROM info_change").fetchone()[0],
                    reader.execute("SELECT count(*) FROM core_idempotency").fetchone()[0],
                )
            )
        notify()

    monkeypatch.setattr(storage, "identity_connection", observed)
    monkeypatch.setattr(storage, "signal_change", wake)
    response = submit(demo, item, key=key)
    assert observations == [(True, 1, response["seq"], 2)]
    assert submit(demo, item, key=key) == response
    submit(demo, {**item, "native_id": "G-2"}, client=demo.client("viewer"), status=403)
    assert len(observations) == 1


def test_cached_identity_handle_never_caches_role_or_retry_permission(demo):
    source = register(demo, "SHIFT")
    item = receipt(demo, source, "S-1")
    key = str(uuid4())
    submit(demo, item, key=key)
    assert call(demo, "/records")["total"] == 1
    actor = demo.db.execute("SELECT id FROM core_user WHERE username='demo-planner'").fetchone()[0]
    assert demo.db.execute(
        """UPDATE core_role_assignment SET revoked_at=?,revoked_by=?,revoke_reason=?
        WHERE user_id=? AND scope_id=? AND revoked_at IS NULL""",
        (demo.stamp, actor, "Assignment ended", actor, demo.north["id"]),
    ).rowcount
    call(demo, "/records", status=404)
    submit(demo, item, key=key, status=404)
    viewer = demo.client("viewer")
    assert call(demo, "/records", client=viewer)["total"] == 1
    submit(demo, item, client=viewer, status=403)


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_journal_lease_rechecks_schema_and_discards_a_failed_setup(tmp_path):
    main = tmp_path / "primary.sqlite"
    path = storage.path_for(main)
    with closing(StoreConnections(path)) as pool:
        with storage.opened(main, pool) as original:
            original.execute("PRAGMA cache_size=-16384")
        with storage.opened(main, pool) as reused:
            assert reused is original
            assert reused.execute("PRAGMA cache_size").fetchone()[0] == -2000
            reused.execute("PRAGMA user_version=999")
        with pytest.raises(storage.Problem) as failure, storage.opened(main, pool):
            pytest.fail("A changed journal must fail closed")
        assert failure.value.code == "INFORMATION_STORAGE"
        assert not pool.idle
        with pytest.raises(sqlite3.ProgrammingError):
            original.execute("SELECT 1")


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_journal_lease_drops_failed_work_and_cannot_cross_paths(tmp_path):
    main = tmp_path / "primary.sqlite"
    with closing(StoreConnections(storage.path_for(main))) as pool:
        with pytest.raises(RuntimeError, match="abort"), storage.opened(main, pool) as failed:
            failed.execute("BEGIN IMMEDIATE")
            failed.execute("CREATE TABLE scratch(id INTEGER)")
            raise RuntimeError("abort")
        assert not pool.idle
        with storage.opened(main, pool) as retry:
            assert retry.execute("SELECT 1 FROM sqlite_master WHERE name='scratch'").fetchone() is None
        with storage.opened(tmp_path / "another.sqlite", pool) as other:
            assert other is not retry
        with storage.opened(main, pool) as same:
            assert same is retry
    with pytest.raises(sqlite3.ProgrammingError):
        retry.execute("SELECT 1")
