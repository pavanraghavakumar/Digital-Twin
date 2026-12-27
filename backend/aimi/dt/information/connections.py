"""Lease independent identity and journal connections without retaining grants or transactions."""

import logging
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, closing, contextmanager
from pathlib import Path
from threading import Lock

from aimi.core.db import StorageError, connect

LOG = logging.getLogger(__name__)


def path_for(main_path):
    return Path(main_path).with_suffix(".information.sqlite3")


class StoreConnections:
    """At most two idle handles per application. A lease has exactly one borrower."""

    def __init__(self, path: Path):
        self.path = path
        self.lock = Lock()
        self.idle = []
        self.closed = False

    def identity(self):
        info = self.path.stat(follow_symlinks=False)
        if self.path.is_symlink() or not self.path.is_file():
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
                    if not self.closed and len(self.idle) < 2:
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
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="information-checkpoint")
        self.work = 0
        self.pending = None
        self.stopping = False

    def after_commit(self, changes):
        # Never build an unbounded maintenance queue. A slow checkpoint,
        # a pinned reader or unavailable resources must leave SQLite's own
        # auto-checkpoint active. One bulk operation can dirty many pages.
        with self.lock:
            if self.stopping:
                return
            self.work = min(16, self.work + max(1, changes))
            if self.work < 16 or (self.pending is not None and not self.pending.done()):
                return
            try:
                self.pending = self.executor.submit(self._checkpoint)
            except (RuntimeError, OSError):
                LOG.warning("Information checkpoint worker unavailable. SQLite automatic checkpoints remain active.")
            else:
                self.work = 0

    def _checkpoint(self):
        try:
            with self.borrow() as db:
                # PASSIVE never waits for a reader to release its snapshot.
                # Any pages still pinned can be copied during a later pass.
                return db.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()
        except (OSError, StorageError, sqlite3.Error):
            LOG.warning("Information checkpoint deferred. SQLite automatic checkpoints remain active.")
            return None

    def close(self):
        with self.lock:
            self.stopping = True
        self.executor.shutdown(wait=True, cancel_futures=True)
        super().close()


@asynccontextmanager
async def information_lifespan(app):
    # ASGI copies this lifespan state into each request. Non-lifespan clients
    # and non-serialized SQLite builds retain request-local connections.
    if sqlite3.threadsafety != 3:
        yield {}
        return
    with (
        closing(StoreConnections(app.state.db_path)) as pool,
        closing(JournalConnections(path_for(app.state.db_path))) as journal,
    ):
        yield {"information_identity": pool, "information_journal": journal}


def identity_connection(request):
    pool = request.scope.get("state", {}).get("information_identity")
    if pool is not None and pool.path == request.app.state.db_path:
        return pool.borrow()
    return closing(connect(request.app.state.db_path))
