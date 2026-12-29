"""Lease independent identity and journal connections without retaining grants or transactions."""

import logging
import sqlite3
import stat
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, closing, contextmanager
from pathlib import Path
from threading import Condition, Lock

from aimi.core.db import StorageError, connect

LOG = logging.getLogger(__name__)

# Leave half the writer's 4,000-frame automatic checkpoint budget for
# arrivals between maintenance checks. A frame is one database page.
INTERACTIVE_CHECKPOINT_FRAMES = 2000
CHECKPOINT_CHANGES = 16
QUIET_SECONDS = 0.15


def path_for(main_path):
    return Path(main_path).with_suffix(".information.sqlite3")


class StoreConnections:
    """A bounded idle pool. A lease has exactly one borrower."""

    def __init__(self, path: Path, *, idle_limit=2):
        self.path = path
        self.idle_limit = idle_limit
        self.lock = Lock()
        self.idle = []
        self.closed = False

    def identity(self):
        info = self.path.stat(follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise StorageError("The leased store must be a regular file")
        return info.st_dev, info.st_ino

    @contextmanager
    def borrow(self):
        key = self.identity()
        with self.lock:
            if self.closed:
                raise StorageError("Store connections are closed")
            cached = self.idle.pop() if self.idle else None
        if cached and cached[0] != key:
            cached[1].close()
            cached = None
        db = cached[1] if cached else connect(self.path, exclusive_lease=True)
        try:
            if not cached and self.identity() != key:
                raise StorageError("Store changed during admission")
            yield db
            # Discard failed or unfinished work. No transaction or exceptional
            # state, including an expired session, can reach the next borrower.
            if not db.in_transaction and key[1]:
                with self.lock:
                    if not self.closed and len(self.idle) < self.idle_limit:
                        self.idle.append((key, db))
                        db = None
        finally:
            if db is not None:
                db.close()

    def close(self):
        with self.lock:
            self.closed = True
            idle, self.idle = self.idle, []
        for _, db in idle:
            db.close()


class JournalConnections(StoreConnections):
    """Amortise WAL copies without deferring the writer's synchronous FULL commit."""

    def __init__(self, path):
        super().__init__(path)
        # Intake is already serialised. Reserve one idle handle for large
        # batches so a polling reader cannot shrink its index cache from
        # 16 MiB to 2 MiB or keep it pinned in a read transaction.
        self.uploads = StoreConnections(path, idle_limit=1)
        self.maintenance = StoreConnections(path)
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="information-checkpoint")
        self.work = 0
        self.pending = None
        self.stopping = False
        self.changed = Condition(self.lock)
        self.last_commit = 0
        self.bulk = False

    def after_commit(self, changes):
        # Never build an unbounded maintenance queue. A slow checkpoint,
        # a pinned reader or unavailable resources must leave SQLite's own
        # auto-checkpoint active. One bulk operation can dirty many pages.
        with self.lock:
            if self.stopping:
                return
            self.last_commit = time.monotonic()
            if changes >= 100:
                self.bulk = True
                self.changed.notify()
            self.work = min(CHECKPOINT_CHANGES, self.work + max(1, changes))
            if self.work < CHECKPOINT_CHANGES or (self.pending is not None and not self.pending.done()):
                return
            try:
                self.pending = self.executor.submit(self._checkpoint)
            except RuntimeError, OSError:
                LOG.warning(
                    "Information checkpoint worker unavailable. SQLite automatic checkpoints remain active."
                )
            else:
                self.work = 0

    def _active_small_writes(self):
        # Call with the scheduling lock held, including after disk access.
        return not self.stopping and not self.bulk and self.last_commit + QUIET_SECONDS > time.monotonic()

    def _checkpoint(self):
        # Small interactive writes tend to arrive in bursts. Give them 150 ms
        # to settle. Check WAL pressure after at most one second of continuous
        # traffic. Bulk uploads, shutdown and SQLite's own fallback do not wait.
        with self.changed:
            deadline = time.monotonic() + 1
            while not self.stopping and not self.bulk:
                delay = min(self.last_commit + QUIET_SECONDS, deadline) - time.monotonic()
                if delay <= 0:
                    break
                self.changed.wait(delay)
            active = self._active_small_writes()
            self.bulk = False
            self.work = 0
        try:
            # Never take the only warm writer handle out of circulation while
            # copying WAL pages. This lease also rechecks the file identity.
            with self.maintenance.borrow() as db:
                if active:
                    # Ask SQLite for the live frame count. File size includes
                    # space retained for reuse after a completed checkpoint.
                    # A short, hot log can wait for another cycle, avoiding an
                    # extra database sync while writers are still arriving.
                    status = db.execute("PRAGMA wal_checkpoint(NOOP)").fetchone()
                    if status is not None and 0 <= status[1] < INTERACTIVE_CHECKPOINT_FRAMES:
                        # Opening the maintenance handle can race a bulk upload
                        # or shutdown. Honour either before deciding to defer.
                        with self.lock:
                            if self._active_small_writes():
                                # Recheck on the next write, even a lone one.
                                self.work = CHECKPOINT_CHANGES
                                return status
                # PASSIVE never waits for a reader to release its snapshot.
                # Any pages still pinned can be copied during a later pass.
                return db.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()
        except OSError, StorageError, sqlite3.Error:
            LOG.warning("Information checkpoint deferred. SQLite automatic checkpoints remain active.")
            return None

    def close(self):
        with self.lock:
            self.stopping = True
            self.changed.notify()
        self.executor.shutdown(wait=True, cancel_futures=True)
        self.maintenance.close()
        self.uploads.close()
        super().close()


class StreamReaders:
    """Bound SQLite thread contention while preserving each reader's thread affinity.

    A subscription can have only one poll in flight. Network sends and heartbeat
    waits run on the event loop. Connections, credentials, cursors and results
    remain private to the subscriber even when two polls use the same thread.
    """

    def __init__(self):
        self.lock = Lock()
        self.active = {}
        self.closed = False

    @contextmanager
    def lease(self):
        with self.lock:
            if self.closed:
                raise StorageError("Stream readers are closed")
            # At most four subscriptions share a thread. The existing 16-slot
            # stream admission limit also bounds this pool and the queued work.
            worker = min(self.active, key=self.active.get, default=None)
            if worker is None or self.active[worker] >= 4:
                worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="information-read")
                self.active[worker] = 0
            self.active[worker] += 1
        try:
            yield worker
        finally:
            with self.lock:
                self.active[worker] -= 1
                retire = self.closed and self.active[worker] == 0
            if retire:
                worker.shutdown(wait=False)

    def close(self):
        with self.lock:
            self.closed = True
            # A live reader must still be able to send its connection cleanup
            # to the owning thread. Its last lease retires the worker instead.
            workers = [worker for worker, count in self.active.items() if not count]
        for worker in workers:
            worker.shutdown(wait=True)


@asynccontextmanager
async def information_lifespan(app):
    # ASGI copies this lifespan state into each request. Non-lifespan clients
    # and non-serialized SQLite builds retain request-local connections.
    if sqlite3.threadsafety != 3:
        yield {}
        return
    with (
        # Two submitting sessions can hold identity leases while a reviewer
        # reads. Reuse all three handles, never their grants or transactions.
        closing(StoreConnections(app.state.db_path, idle_limit=3)) as pool,
        closing(JournalConnections(path_for(app.state.db_path))) as journal,
        closing(StreamReaders()) as readers,
    ):
        yield {"information_identity": pool, "information_journal": journal, "information_readers": readers}


def identity_connection(request):
    pool = request.scope.get("state", {}).get("information_identity")
    if pool is not None and pool.path == request.app.state.db_path:
        return pool.borrow()
    return closing(connect(request.app.state.db_path))
