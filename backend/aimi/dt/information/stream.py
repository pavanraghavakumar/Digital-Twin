"""Companion journal events only. Replay is bounded and independently reauthorised."""

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, aclosing, closing
from dataclasses import dataclass
from threading import BoundedSemaphore

from anyio import CancelScope
from fastapi import Query, Request
from fastapi.responses import StreamingResponse

from aimi.core.db import Conflict, connect
from aimi.core.http import Problem
from aimi.core.http.operations import utc_iso

from ..picture.common import invalid
from .connections import identity_connection
from .fusion import source_directory
from .models import ListPage, Source
from .queries import compact_snapshot
from .storage import RETENTION_MS, Journal, authorise, change_version, next_change, opened

SLOTS = BoundedSemaphore(16)
WINDOW = 128
HEARTBEAT = 0.75


@dataclass(frozen=True, slots=True)
class Delivery:
    frames: bytes
    cursor: int
    deadline: int | None
    resync: bool


def _frames(events):
    # A single ASGI send can carry multiple independently framed SSE messages.
    # Keep JSON work off the shared event loop, including large replay windows.
    return b"".join(
        f"id: {event['seq']}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n".encode()
        for event in events
    )


def _wait_seconds(deadline, now):
    # Local commits still interrupt this wait immediately. Wake for the next
    # field transition even when there are no writes, without a faster poll loop.
    return HEARTBEAT if deadline is None else min(HEARTBEAT, max(0, deadline - now) / 1000)


class SubscriptionResponse(StreamingResponse):
    """A disconnect can occur before the first iteration or while ASGI is sending."""

    async def __call__(self, scope, receive, send):
        if not SLOTS.acquire(blocking=False):
            scope.setdefault("state", {})["retry_after"] = 1
            raise Problem(429, "INFORMATION_BUSY", "Too many open subscribers. Retry after a second.")
        try:
            await super().__call__(scope, receive, send)
        finally:
            try:
                with CancelScope(shield=True):
                    await self.body_iterator.aclose()
            finally:
                SLOTS.release()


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

    def _scope(self):
        # Session, assignment, generation and exercise status must describe
        # one instant. Never carry that snapshot into the separate send check.
        self.main.execute("BEGIN")
        try:
            return authorise(self.main, self.request, self.xid)
        finally:
            self.main.rollback()

    def poll(self, after, deadline):
        if self.main is None:
            path = self.request.app.state.db_path
            self.main = self.stack.enter_context(closing(connect(path)))
            self.db = self.stack.enter_context(opened(path))
            self.main.execute("PRAGMA query_only=ON")
            self.db.execute("PRAGMA query_only=ON")
        scope = self._scope()
        self.db.execute("BEGIN")
        try:
            events, until = _read(
                self.db, self.main, scope, self.request, self.xid, self.generation, after, deadline
            )
        finally:
            self.db.rollback()
        frames = _frames(events)
        # Recheck after serialising the whole bounded window. No transaction
        # or partially authorised replay is retained across network writes.
        if events and self._scope() != scope:
            raise Problem(403, "PERMISSION_DENIED", "Subscription access changed.")
        last = events[-1] if events else None
        return Delivery(
            frames, last["seq"] if last else after, until, bool(last and last["topic"] == "resync")
        )


def _read(db, main, scope, request, xid, generation, after, deadline):
    j = Journal(db, main, request, scope)
    if generation == j.g and after == j.seq and deadline is not None and j.now < deadline:
        # Unchanged authorised head. An unrelated commit or heartbeat cannot
        # change this generation's projection or its known expiry schedule.
        return [], deadline
    metadata = dict(scope_id=xid, generation=j.g, data_origin="operational", server_at=utc_iso(j.now))
    resync = dict(metadata, topic="resync", seq=j.seq, predecessor=after)
    if generation != j.g or after > j.seq:
        return [resync], None
    rows = []
    if after != j.seq:
        rows = db.execute(
            """SELECT * FROM info_change WHERE generation=? AND seq>? AND committed_at>=?
            ORDER BY seq LIMIT ?""",
            (j.g, after, j.now - RETENTION_MS, WINDOW + 1),
        ).fetchall()
        # An expired or missing tail is just as much a gap as a missing
        # predecessor. Never send a partial prefix or advance its cursor.
        if not rows or len(rows) > WINDOW or rows[-1]["seq"] != j.seq:
            return [resync], None
    until = db.execute(
        "SELECT min(stale_at) FROM info_winner WHERE generation=? AND stale_at>?", (j.g, j.now)
    ).fetchone()[0]
    events = []
    for row in rows:
        if row["predecessor"] != after:
            return [resync], None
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
    if events and events[-1]["seq"] == j.seq:
        # Reuse the field-level deadline from this poll, including fields
        # that will expire before a record's overall status changes.
        projection = compact_snapshot(j, until)
        if projection is not None:
            events[-1]["snapshot"] = j.envelope(projection)
        if events[-1]["topic"] in ("information.source.registered", "information.source.updated"):
            # A new or suspended source otherwise causes every open session
            # to request the directory (and update its session) at once, often
            # in the middle of the first upload. Project exactly the same fields
            # as GET /sources, with writable recomputed per subscriber. Never
            # broadcast a shared permission bit or a partial directory.
            sources = db.execute(
                "SELECT * FROM info_source WHERE generation=? ORDER BY code,id LIMIT 26", (j.g,)
            ).fetchall()
            if len(sources) <= 25:
                items = source_directory(j, sources)
                page = j.envelope(dict(items=items, total=len(items), next_cursor=None))
                events[-1]["sources"] = ListPage[Source].model_validate(page).model_dump(mode="json")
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
    with identity_connection(request) as main:
        authorise(main, request, xid)

    async def events():
        readers = request.scope.get("state", {}).get("information_readers")
        lease = (
            readers.lease()
            if readers is not None
            else ThreadPoolExecutor(max_workers=1, thread_name_prefix="information-read")
        )
        with lease as pool:
            async with aclosing(poll(pool)) as updates:
                async for update in updates:
                    yield update

    async def poll(pool):
        cursor = after
        deadline = None
        subscriber = Subscription(request, xid, generation)
        loop = asyncio.get_running_loop()
        try:
            while not await request.is_disconnected():
                version = change_version()
                try:
                    delivery = await loop.run_in_executor(pool, subscriber.poll, cursor, deadline)
                except (Problem, Conflict) as error:
                    if error.status in (401, 403, 404, 409):
                        yield 'event: revoked\ndata: {"data_origin":"operational","topic":"revoked"}\n\n'
                    return
                cursor, deadline = delivery.cursor, delivery.deadline
                if delivery.frames:
                    yield delivery.frames
                if once or delivery.resync:
                    return
                if not delivery.frames:
                    yield ": heartbeat\n\n"
                await next_change(version, timeout=_wait_seconds(deadline, request.app.state.now()))
        finally:
            with CancelScope(shield=True):
                await loop.run_in_executor(pool, subscriber.stack.close)

    return SubscriptionResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
