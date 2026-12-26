"""Companion journal events only. Replay is bounded and independently reauthorised."""

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from threading import BoundedSemaphore

from anyio import CancelScope
from fastapi import Query, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from aimi.core.db import Conflict, connect
from aimi.core.http import Problem
from aimi.core.http.operations import utc_iso

from ..picture.common import invalid
from .queries import snapshot
from .storage import RETENTION_MS, Journal, authorise, change_version, opened, wait_for_change

SLOTS = BoundedSemaphore(16)
WINDOW = 128


class Subscription:
    """Each subscriber owns one read-only pair on a single worker thread.

    Every cycle starts a fresh statement-level authorisation and a fresh companion
    snapshot. Never hold a read transaction during an SSE yield or heartbeat wait.
    """

    def __init__(self, request, xid, generation):
        self.stack = ExitStack()
        self.request = request
        self.xid = xid
        self.generation = generation
        self.main = None
        self.db = None

    def poll(self, after, deadline):
        if self.main is None:
            path = self.request.app.state.db_path
            self.main = self.stack.enter_context(closing(connect(path)))
            self.db = self.stack.enter_context(opened(path))
            self.main.execute("PRAGMA query_only=ON")
            self.db.execute("PRAGMA query_only=ON")
        scope = authorise(self.main, self.request, self.xid)
        self.db.execute("BEGIN")
        try:
            events, until = _read(
                self.db, self.main, scope, self.request, self.xid, self.generation, after, deadline
            )
        finally:
            self.db.rollback()
        if events and authorise(self.main, self.request, self.xid) != scope:
            raise Problem(403, "PERMISSION_DENIED", "Subscription access changed.")
        return events, until


def _read(db, main, scope, request, xid, generation, after, deadline):
    j = Journal(db, main, request, scope)
    metadata = dict(scope_id=xid, generation=j.g, data_origin="operational", server_at=utc_iso(j.now))
    rows = db.execute(
        """SELECT * FROM info_change WHERE generation=? AND seq>? AND committed_at>=?
        ORDER BY seq LIMIT ?""",
        (j.g, after, j.now - RETENTION_MS, WINDOW + 1),
    ).fetchall()
    until = db.execute(
        "SELECT min(stale_at) FROM info_winner WHERE generation=? AND stale_at>?", (j.g, j.now)
    ).fetchone()[0]
    if (
        generation != j.g
        or after > j.seq
        or len(rows) > WINDOW
        or (after != j.seq and (not rows or rows[0]["predecessor"] != after))
    ):
        return [dict(metadata, topic="resync", seq=j.seq, predecessor=after)], until
    events = []
    for row in rows:
        if row["predecessor"] != after:
            return [dict(metadata, topic="resync", seq=j.seq, predecessor=after)], until
        events.append(
            dict(
                metadata,
                seq=row["seq"],
                predecessor=after,
                topic=row["topic"],
                operation_id=row["operation_id"],
                record_ids=json.loads(row["ids_json"]),
                committed_at=utc_iso(row["committed_at"]),
            )
        )
        after = row["seq"]
    if not rows and deadline is not None and j.now >= deadline:
        events.append(dict(metadata, seq=after, predecessor=after, topic="freshness", record_ids=[]))
    # Only send a complete, small current projection. It shares the outbox
    # transaction and can never mix filtered pages, cursors or generations.
    # A burst carries one projection, attached to the final applied receipt.
    if (
        events
        and events[-1]["seq"] == j.seq
        and not db.execute(
            "SELECT 1 FROM info_record WHERE generation=? LIMIT 1 OFFSET 25", (j.g,)
        ).fetchone()
    ):
        events[-1]["snapshot"] = j.envelope(snapshot(j, (25, None), {}))
    return events, until


def stream(
    request: Request,
    xid: str,
    generation: str = Query(min_length=1, max_length=128),
    after: int = Query(ge=0, le=2**63 - 1, default=0),
    once: bool = False,
):
    last = request.headers.get("Last-Event-ID")
    if last is not None:
        if not last.isascii() or not last.isdecimal() or len(last) > 19 or int(last) > 2**63 - 1:
            raise invalid("Last-Event-ID", "Use an applied receipt sequence.")
        after = int(last)
    with closing(connect(request.app.state.db_path)) as main:
        authorise(main, request, xid)
    if not SLOTS.acquire(blocking=False):
        request.state.retry_after = 1
        raise Problem(429, "INFORMATION_BUSY", "Too many open subscribers. Retry after a second.")

    async def events():
        cursor = after
        deadline = None
        subscriber = Subscription(request, xid, generation)
        pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="information-read")
        loop = asyncio.get_running_loop()
        try:
            while not await request.is_disconnected():
                version = change_version()
                try:
                    updates, deadline = await loop.run_in_executor(pool, subscriber.poll, cursor, deadline)
                except (Problem, Conflict) as error:
                    if error.status in (401, 403, 404, 409):
                        yield 'event: revoked\ndata: {"data_origin":"operational","topic":"revoked"}\n\n'
                    return
                for event in updates:
                    cursor = event["seq"]
                    yield f"id: {cursor}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"
                    if event["topic"] == "resync":
                        return
                if once:
                    return
                if not updates:
                    yield ": heartbeat\n\n"
                await run_in_threadpool(wait_for_change, version)
        finally:
            try:
                with CancelScope(shield=True):
                    await loop.run_in_executor(pool, subscriber.stack.close)
            finally:
                pool.shutdown(wait=False)
                SLOTS.release()

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
