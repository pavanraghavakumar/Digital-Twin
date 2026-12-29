"""A private journal beside the installed store. Exercise backup/reset never opens this file."""

import asyncio
import json
import sqlite3
import time
from collections import deque
from contextlib import ExitStack, closing, contextmanager, suppress
from pathlib import Path
from threading import Condition

from aimi.core.db import connect
from aimi.core.http import Problem
from aimi.core.http.operations import Operation, once_with_digest, utc_iso

from ..access import READ, bind, generation_header
from ..picture.common import invalid, missing
from .connections import JournalConnections, identity_connection, path_for

MANAGE = "dt.baseline.create"
WRITE = "dt.report.ingest"
RESOLVE = "dt.assumption.record"
WRITERS = Condition()
WAITING = deque()
CHANGES = Condition()
_CHANGE_VERSION = 0
_WAITERS = set()


def change_version():
    with CHANGES:
        return _CHANGE_VERSION


def _wake_readers(events):
    for event in events:
        event.set()


def signal_change():
    global _CHANGE_VERSION
    with CHANGES:
        _CHANGE_VERSION += 1
        CHANGES.notify_all()
        waiting = tuple(_WAITERS)
        _WAITERS.clear()
    # A successful commit must never be reported as failed when an SSE client
    # disconnects (or its event loop terminates) during notification.
    # A cross-thread wakeup writes to the event loop's socket. Post once
    # per loop even when several windows share it. Only the wakeup is
    # shared, each reader still checks its own scope, cursor and projection.
    by_loop = {}
    for loop, event in waiting:
        by_loop.setdefault(loop, []).append(event)
    for loop, events in by_loop.items():
        with suppress(RuntimeError):
            loop.call_soon_threadsafe(_wake_readers, events)


async def next_change(version, timeout=0.75):
    """Register and compare under one lock so a commit cannot be missed."""
    listener = asyncio.get_running_loop(), asyncio.Event()
    with CHANGES:
        if version != _CHANGE_VERSION:
            return True
        _WAITERS.add(listener)
    try:
        async with asyncio.timeout(timeout):
            await listener[1].wait()
        return True
    except TimeoutError:
        return False
    finally:
        with CHANGES:
            _WAITERS.discard(listener)


def wait_for_change(version, timeout=0.75):
    # A commit between polling and waiting must not cost an extra heartbeat.
    with CHANGES:
        return CHANGES.wait_for(lambda: _CHANGE_VERSION != version, timeout)


MAX_BACKLOG = 2048
RETENTION_MS = 24 * 60 * 60 * 1000
SCHEMA = Path(__file__).with_name("schema.sql")


@contextmanager
def admission(request, *, timeout=12.0):
    """Reserve the single SQLite writer in arrival order, without holding a DB transaction."""
    began = time.perf_counter_ns()
    ticket = object()
    with WRITERS:
        if len(WAITING) >= 4:
            request.state.retry_after = 1
            raise Problem(
                429, "INFORMATION_BUSY", "Intake is busy. Retry the same operation after one second."
            )
        WAITING.append(ticket)
        WRITERS.notify_all()
    try:
        with WRITERS:
            if not WRITERS.wait_for(lambda: WAITING[0] is ticket, timeout):
                request.state.retry_after = 1
                raise Problem(
                    429, "INFORMATION_BUSY", "Writer timed out. Retry the same operation after one second."
                )
        request.state.information_admission_ns = time.perf_counter_ns() - began
        yield
    finally:
        with WRITERS:
            WAITING.remove(ticket)
            WRITERS.notify_all()


def _prepare(main_path, stack, pool=None, *, bulk=False):
    path = path_for(main_path)
    if path.is_symlink() or path.resolve() == Path(main_path).resolve():
        raise Problem(503, "INFORMATION_STORAGE", "Check the independent information store.")
    if not path.exists():
        path.touch(mode=0o600, exist_ok=True)
    db = stack.enter_context(
        pool.borrow() if pool is not None and pool.path == path else closing(connect(path))
    )
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version in (0, 1):
        db.executescript(SCHEMA.read_text(encoding="utf-8"))
    elif version != 2:
        raise Problem(503, "INFORMATION_STORAGE", "Unsupported information store revision.")
    db.execute("PRAGMA journal_size_limit=16777216")
    if bulk:
        # Consecutive large submissions can keep their working set. Shrinking
        # and immediately growing the cache again evicts warm index pages.
        db.execute("PRAGMA cache_size=-16384")
    elif pool is not None:
        db.execute("PRAGMA cache_size=-2000")
    return db


@contextmanager
def opened(main_path, pool=None, *, bulk=False):
    # Simultaneous first readers can race to switch an empty journal to WAL.
    # SQLite may return BUSY immediately during that transition, even with a
    # busy timeout. Discard the connection and retry setup only. Never replay
    # the caller's transaction, audit entry or notification.
    deadline = time.monotonic() + 5
    delay = 0.005
    while True:
        try:
            with ExitStack() as setup:
                db = _prepare(main_path, setup, pool, bulk=bulk)
                lease = setup.pop_all()
            break
        except sqlite3.OperationalError as exc:
            if getattr(exc, "sqlite_errorcode", 0) & 0xFF != sqlite3.SQLITE_BUSY:
                raise
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise Problem(503, "INFORMATION_BUSY", "Information storage is busy. Retry shortly.") from exc
            time.sleep(min(delay, remaining))
            delay = min(0.1, 2 * delay)
    # Failures after admission discard the lease and never replay the operation.
    with lease:
        yield db


def request_journal(request, *, bulk=False):
    pool = request.scope.get("state", {}).get("information_journal")
    if bulk and isinstance(pool, JournalConnections):
        pool = pool.uploads
    return opened(request.app.state.db_path, pool, bulk=bulk)


def authorise(main, request, xid, permission=READ, *, touch=False):
    # Reject the feed service before checking generation, even if its token can ingest.
    if permission == WRITE:
        bind(main, request, xid, READ, touch=False, check_generation=False)
    scope = bind(main, request, xid, permission, touch=touch)
    if request.state.exercise_status != "open":
        raise missing()
    return scope


class Journal:
    def __init__(self, db, main, request, scope, *, payload=None):
        self.payload = payload
        self.db = db
        self.main = main
        self.request = request
        self.scope = scope
        self.g = scope.generation
        self.actor = scope.actor
        head = db.execute("SELECT * FROM info_head WHERE generation=?", (self.g,)).fetchone()
        if head and head["scope_id"] != scope.scope_id:
            raise missing()
        self.seq = self.before = head["seq"] if head else 0
        self.now = max(request.app.state.now(), head["received_at"] if head else 0)
        self.changed = set()
        self.details = {}

    def advance(self, record_id=None):
        if record_id:
            self.changed.add(record_id)
        self.seq += 1
        return self.seq

    def envelope(self, data):
        return dict(
            data,
            generation=self.g,
            data_origin="operational",
            seq=self.seq,
            server_at=utc_iso(self.now),
            operation_id=self.scope.operation_id,
        )

    def publish(self, topic, target, digest):
        s = self.scope
        db = self.db
        if self.before != self.seq:
            db.execute(
                """INSERT INTO info_head VALUES(?,?,?,?)
               ON CONFLICT(generation) DO UPDATE SET seq=excluded.seq,received_at=excluded.received_at""",
                (self.g, s.scope_id, self.seq, self.now),
            )
            committed = max(self.now, self.request.app.state.now())
            db.execute(
                "INSERT INTO info_change VALUES(?,?,?,?,?,?,?)",
                (
                    self.g,
                    self.seq,
                    self.before,
                    topic,
                    s.operation_id,
                    committed,
                    json.dumps(sorted(self.changed)),
                ),
            )
            db.execute(
                "DELETE FROM info_change WHERE generation=? AND committed_at<?",
                (self.g, committed - RETENTION_MS),
            )
            db.execute(
                """DELETE FROM info_change WHERE generation=? AND seq<=
                (SELECT seq FROM info_change WHERE generation=? ORDER BY seq DESC LIMIT 1 OFFSET ?)""",
                (self.g, self.g, MAX_BACKLOG),
            )
        db.execute(
            "INSERT INTO info_audit VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                self.g,
                s.scope_id,
                self.seq,
                self.actor,
                s.role,
                s.operation_id,
                s.correlation_id,
                topic,
                self.now,
                digest,
                target,
                json.dumps(self.details),
            ),
        )
        db.execute("DELETE FROM core_idempotency WHERE created_at<?", (self.now - RETENTION_MS,))


def read(request, xid, callback, permission=READ):
    with identity_connection(request) as main:
        scope = authorise(main, request, xid, permission)
        with request_journal(request) as db:
            db.execute("PRAGMA busy_timeout=5000")
            db.execute("BEGIN")
            try:
                j = Journal(db, main, request, scope)
                result = j.envelope(callback(j))
            finally:
                db.rollback()
        if authorise(main, request, xid, permission, touch=True) != scope:
            raise missing()
        return result


def write(request, xid, permission, topic, body, callback, guard=None):
    payload = body.model_dump(exclude_none=True)
    fingerprint = {"body": payload, "version": request.headers.get("If-Match")}
    generation_header(request)
    with identity_connection(request) as main:
        scope = authorise(main, request, xid, permission)
        key = request.headers.get("Idempotency-Key", "")
        if not key.strip() or len(key) > 128:
            raise invalid("Idempotency-Key", "Provide a unique request key.")
        try:
            bulk = len(payload.get("reports", ())) >= 100
            with admission(request), request_journal(request, bulk=bulk) as db:
                if authorise(main, request, xid, permission) != scope:
                    raise missing()
                db.execute("PRAGMA busy_timeout=1500")
                maintenance = request.scope.get("state", {}).get("information_journal")
                managed = isinstance(maintenance, JournalConnections) and maintenance.path == path_for(
                    request.app.state.db_path
                )
                if managed:
                    # Keep a foreground fallback close to the existing 16 MiB
                    # journal reuse limit. This never changes synchronous=FULL.
                    db.execute("PRAGMA wal_autocheckpoint=4000")
                db.execute("BEGIN IMMEDIATE")
                try:
                    j = Journal(db, main, request, scope, payload=payload)
                    if guard:
                        guard(j)

                    def perform(digest):
                        request.state.information_processing_ns = time.perf_counter_ns()
                        result = callback(j)
                        j.publish(topic, result.get("id", xid), digest)
                        return 200, j.envelope(result)

                    op = Operation(scope.actor, request.method, request.url.path, key, xid, scope.generation)
                    result = once_with_digest(db, op, fingerprint, j.now, perform)[1]
                    # Guard the short publication window against concurrent revocation/reset.
                    # The main transaction changes session activity only. All business state,
                    # replay keys, receipts, audit and outbox live in the companion commit.
                    guard_started = time.perf_counter_ns()
                    main.execute("BEGIN IMMEDIATE")
                    if authorise(main, request, xid, permission, touch=True) != scope:
                        raise missing()
                    request.state.information_commit_ns = time.perf_counter_ns()
                    request.state.information_guard_ns = request.state.information_commit_ns - guard_started
                    db.commit()
                    request.state.information_durable_ns = time.perf_counter_ns()
                    # The outbox, audit, replay key and full projection are now
                    # visible to other WAL readers. Wake them while the scope
                    # guard is still held instead of waiting for a second fsync
                    # for the writer's last-active timestamp. Each subscriber
                    # independently authorises before reading and again on send.
                    if j.seq != j.before:
                        signal_change()
                    session_started = time.perf_counter_ns()
                    main.commit()
                    request.state.information_session_ns = time.perf_counter_ns() - session_started
                except BaseException:
                    db.rollback()
                    main.rollback()
                    raise
                if managed and j.seq != j.before:
                    maintenance.after_commit(j.seq - j.before)
                return result
        except sqlite3.OperationalError as exc:
            if (getattr(exc, "sqlite_errorcode", 0) & 255) == sqlite3.SQLITE_BUSY:
                request.state.retry_after = 1
                raise Problem(
                    429, "INFORMATION_BUSY", "Intake is busy. Retry the same operation after one second."
                ) from exc
            raise
