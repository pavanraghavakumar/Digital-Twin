"""Lease ownership, subscription cancellation and cross-session reauthorization."""

import asyncio
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing, contextmanager
from threading import Barrier, Event, get_ident
from uuid import uuid4

import pytest

from aimi.core.db import StorageError, check_pragmas
from aimi.dt.information import storage
from aimi.dt.information.connections import JournalConnections, StoreConnections, StreamReaders
from tests.information.test_information import call, receipt, register, submit
from tests.test_wave3 import demo as demo


def test_stream_reader_threads_are_bounded_affine_and_reused_even_after_disconnect():
    with closing(StreamReaders()) as readers:
        with ExitStack() as active:
            leases = [active.enter_context(readers.lease()) for _ in range(16)]
            workers = set(leases)
            assert len(workers) == 4
            assert all(leases.count(worker) == 4 for worker in workers)
            ids = [pool.submit(get_ident).result(timeout=5) for pool in leases]
            assert len(set(ids)) == 4
            assert [pool.submit(get_ident).result(timeout=5) for pool in leases] == ids
        with pytest.raises(RuntimeError, match="disconnect"), readers.lease() as worker:
            assert worker in workers
            raise RuntimeError("disconnect")
        assert not any(readers.active.values())
    with pytest.raises(StorageError, match="closed"), readers.lease():
        pytest.fail("A stopped application must not open new stream readers")
    for worker in workers:
        with pytest.raises(RuntimeError):
            worker.submit(get_ident)


def test_stream_reader_can_release_its_sqlite_pair_during_lifespan_shutdown():
    readers = StreamReaders()
    with readers.lease() as first, readers.lease() as second:
        assert first is second
        db = first.submit(sqlite3.connect, ":memory:").result(timeout=5)
        readers.close()
        with pytest.raises(StorageError), readers.lease():
            pytest.fail("No new readers during shutdown")
        first.submit(db.close).result(timeout=5)
    with pytest.raises(RuntimeError):
        first.submit(get_ident)


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_passive_copy_keeps_full_commits_and_pinned_snapshots(tmp_path):
    main = tmp_path / "primary.sqlite"
    with closing(JournalConnections(storage.path_for(main))) as journal:
        with storage.opened(main, journal) as writer, storage.opened(main) as reader:
            check_pragmas(writer)
            writer.execute("CREATE TABLE probe (id INTEGER)")
            writer.commit()
            reader.execute("BEGIN")
            assert not reader.execute("SELECT * FROM probe").fetchall()
            writer.execute("INSERT INTO probe VALUES (1)")
            writer.commit()
            journal.after_commit(15)
            assert journal.pending is None
            journal.after_commit(1)
            _, frames, copied = journal.pending.result(timeout=5)
            assert frames > copied >= 0
            assert not reader.execute("SELECT * FROM probe").fetchall()
            reader.rollback()
            assert reader.execute("SELECT id FROM probe").fetchone()[0] == 1
            journal.after_commit(1000)
            busy, frames, copied = journal.pending.result(timeout=5)
            assert not busy and frames == copied
            check_pragmas(writer)
    with storage.opened(main) as reopened:
        assert reopened.execute("SELECT id FROM probe").fetchone()[0] == 1


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_checkpoint_does_not_take_the_warm_writer_or_evict_the_next_bulk_cache(tmp_path):
    main = tmp_path / "primary.sqlite"
    with closing(JournalConnections(storage.path_for(main))) as journal:
        with storage.opened(main, journal, bulk=True) as first:
            first.execute("CREATE TABLE probe(id INTEGER)")
            first.execute("INSERT INTO probe VALUES(1)")
            assert first.execute("PRAGMA cache_size").fetchone()[0] == -16384
            trace = []
            first.set_trace_callback(trace.append)
        journal.after_commit(16)
        # An arriving upload also wakes a waiting small-write checkpoint.
        journal.after_commit(1000)
        assert journal.pending.result(timeout=5)[0] == 0
        assert journal.maintenance.idle[0][1] is not first
        with storage.opened(main, journal, bulk=True) as second:
            assert first is second
            assert second.execute("PRAGMA cache_size").fetchone()[0] == -16384
            assert not any("cache_size=-2000" in q or "wal_checkpoint" in q for q in trace)
            check_pragmas(second)
        with storage.opened(main, journal) as normal:
            assert normal.execute("PRAGMA cache_size").fetchone()[0] == -2000
    assert journal.maintenance.closed and not journal.maintenance.idle


def test_small_checkpoint_has_a_finite_deadline_even_for_a_continuous_stream(tmp_path, monkeypatch):
    from aimi.dt.information import connections

    with closing(JournalConnections(tmp_path / "missing.sqlite3")) as journal:
        clock = [1.0]
        journal.last_commit = clock[0]
        waits = []

        def more_data(delay):
            assert 0 < delay <= 0.151 and len(waits) < 10
            waits.append(delay)
            clock[0] += delay
            journal.last_commit = clock[0]

        with monkeypatch.context() as patch:
            patch.setattr(connections, "time", type("Clock", (), {"monotonic": lambda: clock[0]}))
            patch.setattr(journal.changed, "wait", more_data)
            assert journal._checkpoint() is None
        assert sum(waits) == pytest.approx(1.0)


def test_checkpoint_work_is_bounded_and_unavailable_worker_cannot_fail_commit(tmp_path, monkeypatch, caplog):
    proceed = Event()
    with closing(JournalConnections(tmp_path / "missing.sqlite3")) as journal:
        with monkeypatch.context() as scoped:
            scoped.setattr(journal, "_checkpoint", lambda: proceed.wait(5))
            try:
                journal.after_commit(16)
                first = journal.pending
                for _ in range(200):
                    journal.after_commit(1000)
                assert journal.pending is first and journal.work == 16
            finally:
                proceed.set()
            assert first.result(timeout=5)
        journal.after_commit(1)
        assert journal.pending.result(timeout=5) is None
        assert "checkpoint deferred" in caplog.text
        assert not journal.path.exists()
        journal.executor.shutdown()
        journal.after_commit(1000)
        assert "worker unavailable" in caplog.text
    journal.after_commit(1000)
    assert journal.closed and not journal.idle


def test_one_cross_thread_notification_per_loop_preserves_individual_events(monkeypatch):
    class Loop:
        def __init__(self):
            self.pending = []

        def call_soon_threadsafe(self, callback, *args):
            self.pending.append((callback, args))

    readers = [(Loop(), [asyncio.Event() for _ in range(n)]) for n in (2, 5)]
    waiting = {(loop, event) for loop, events in readers for event in events}
    monkeypatch.setattr(storage, "_WAITERS", waiting)
    storage.signal_change()
    assert not waiting
    for loop, events in readers:
        assert not any(e.is_set() for e in events)
        [(callback, args)] = loop.pending
        callback(*args)
        assert all(e.is_set() for e in events)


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
def test_identity_pool_reuses_three_overlapping_leases_and_discards_overflow(tmp_path):
    path = tmp_path / "identity.sqlite"
    path.touch()
    with closing(StoreConnections(path, idle_limit=3)) as pool:
        with pool.borrow() as a, pool.borrow() as b, pool.borrow() as c, pool.borrow() as d:
            assert len({a, b, c, d}) == 4
        with pytest.raises(sqlite3.ProgrammingError):
            a.execute("SELECT 1")
        with pool.borrow() as first, pool.borrow() as second, pool.borrow() as third:
            assert {first, second, third} == {b, c, d}
            assert all(not conn.in_transaction for conn in (first, second, third))
    for conn in (b, c, d):
        with pytest.raises(sqlite3.ProgrammingError):
            conn.execute("SELECT 1")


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


def test_closed_generation_cannot_replay_or_publish_even_on_a_reused_connection(demo):
    source = register(demo, "DISPATCH")
    item = receipt(demo, source, "W-1")
    key = str(uuid4())
    submit(demo, item, key=key)
    assert call(demo, "/records")["total"] == 1
    generation = demo.north["generation"]
    assert demo.db.execute("UPDATE dt_exercise SET status='closed' WHERE id=?", (generation,)).rowcount
    call(demo, "/records", status=404)
    submit(demo, item, key=key, status=404)
    call(demo, f"/stream?once=true&generation={generation}", status=404)
    with storage.opened(demo.path) as db:
        count = db.execute("SELECT count(*) FROM info_report WHERE generation=?", (generation,)).fetchone()
        assert count[0] == 1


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


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_a_lease_rechecks_file_identity_and_rejects_hard_links(tmp_path):
    path = tmp_path / "operational.sqlite"
    alias = tmp_path / "another.sqlite"
    path.touch()
    with closing(StoreConnections(path)) as pool:
        with pool.borrow() as db:
            db.execute("CREATE TABLE kept (id INTEGER)")
        alias.hardlink_to(path)
        try:
            with pytest.raises(StorageError), pool.borrow():
                pytest.fail("Never borrow a linked store, including a cached handle")
        finally:
            alias.unlink()
        with pool.borrow() as db:
            assert not db.execute("SELECT * FROM kept").fetchall()
