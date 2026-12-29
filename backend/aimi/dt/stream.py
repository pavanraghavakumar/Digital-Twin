"""Bounded Server-Sent Events over committed, exercise-local predecessors."""

import asyncio
import json
from contextlib import closing, contextmanager
from threading import Lock

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from aimi.core.db import Conflict, connect
from aimi.core.http import Problem
from aimi.core.http.operations import utc_iso

from .access import bind, invalid, read, seq
from .picture import clock_now, next_transition

router = APIRouter(tags=["live"])
PAGE = 100
RETENTION = 86_400_000


class FeedChanges:
    """Wake local readers after commit. Only the authenticated DB poll supplies data."""

    def __init__(self):
        self._lock = Lock()
        self._listeners = {}

    @contextmanager
    def listen(self, xid, generation):
        key = xid, generation
        loop = asyncio.get_running_loop()
        signal = asyncio.Event()
        listener = loop, signal
        with self._lock:
            self._listeners.setdefault(key, set()).add(listener)
        try:
            yield signal
        finally:
            with self._lock:
                listeners = self._listeners[key]
                listeners.remove(listener)
                if not listeners:
                    del self._listeners[key]

    def confirmed(self, xid, generation):
        # Synchronous HTTP handlers run on a worker thread. Never touch the
        # event directly there, or hold the registry lock across a callback.
        with self._lock:
            listeners = tuple(self._listeners.get((xid, generation), ()))
        for loop, signal in listeners:
            try:
                loop.call_soon_threadsafe(signal.set)
            except RuntimeError:
                # A disconnected reader may have shut down its loop during commit.
                continue


def poll(request, xid, generation, after, deadline=None):
    with closing(connect(request.app.state.db_path)) as db:
        db.execute("BEGIN")
        try:
            scope = bind(db, request, xid, touch=False, check_generation=False)
            g = scope.generation
            now = request.app.state.now()
            clock = clock_now(db, g, now)
            current = seq(db, g)
            common = {
                "data_origin": "synthetic",
                "scope_id": xid,
                "generation": g,
                "clock_xt": utc_iso(clock),
            }
            stale = (
                g != generation
                or after > current
                or (
                    after
                    # A fresh status snapshot can legitimately point to an idle
                    # exercise's older head. Nothing needs replay at the exact
                    # current sequence. Expired predecessors still require resync.
                    and after < current
                    and not db.execute(
                        "SELECT 1 FROM core_change_event WHERE exercise_id=? AND seq=? AND occurred_at>?",
                        (g, after, now - RETENTION),
                    ).fetchone()
                )
            )
            rows = db.execute(
                """SELECT * FROM core_change_event WHERE exercise_id=? AND seq>?
                    ORDER BY seq LIMIT ?""",
                (g, after, PAGE + 1),
            ).fetchall()
            if stale or len(rows) > PAGE or any(r["occurred_at"] <= now - RETENTION for r in rows):
                return [
                    {**common, "topic": "resync", "seq": current, "predecessor": after, "object_id": xid}
                ], None
            events = []
            for row in rows:
                detail = {}
                if row["topic"] == "dt.feed.confirmed":
                    receipt = db.execute(
                        """SELECT r.confirmed_xt FROM core_feed_receipt r JOIN core_feed_batch b ON b.id=r.batch_id
                           WHERE b.exercise_id=? AND b.id=? AND r.stream_seq=?""",
                        (g, row["object_id"], row["seq"]),
                    ).fetchone()
                    if not receipt:
                        return [
                            {
                                **common,
                                "topic": "resync",
                                "seq": current,
                                "predecessor": after,
                                "object_id": xid,
                            }
                        ], None
                    detail = {
                        "clock_xt": utc_iso(receipt[0]),
                        "affected_ids": [
                            r[0]
                            for r in db.execute(
                                """SELECT DISTINCT entity_id FROM dt_report WHERE exercise_id=? AND batch_id=?
                               AND entity_id IS NOT NULL ORDER BY entity_id""",
                                (g, row["object_id"]),
                            )
                        ],
                        "changed_topics": ["records", "summary", "feed", "status", "conflicts"],
                    }
                events.append(
                    {
                        **common,
                        **detail,
                        "seq": row["seq"],
                        "predecessor": after,
                        "topic": row["topic"],
                        "object_id": row["object_id"],
                    }
                )
                after = row["seq"]
            if deadline is not None and not rows and clock >= deadline:
                events.append(
                    {**common, "seq": after, "predecessor": after, "topic": "freshness", "object_id": xid}
                )
            return events, next_transition(db, g, clock)
        finally:
            db.rollback()


@router.get(
    "/dt/exercises/{xid}/stream",
    operation_id="streamExercise",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}}},
)
def stream(
    request: Request,
    xid: str,
    generation: str | None = None,
    after: int = Query(0, ge=0, le=2**63 - 1),
    once: bool = False,
):
    last = request.headers.get("Last-Event-ID")
    if last is not None:
        if not last.isascii() or not last.isdecimal() or len(last) > 19 or int(last) > 2**63 - 1:
            invalid("Use the last applied event sequence.", "Last-Event-ID")
        after = int(last)
    initial = read(request, xid, lambda db, s: {})
    pinned = generation or initial["generation"]

    async def updates(signal):
        cursor = after
        deadline = None
        while not await request.is_disconnected():
            # Clear before reading so a commit during the poll cannot be lost.
            signal.clear()
            try:
                events, deadline = await run_in_threadpool(poll, request, xid, pinned, cursor, deadline)
            except Conflict, Problem:
                yield 'event: revoked\ndata: {"data_origin":"synthetic","topic":"revoked"}\n\n'
                return
            for event in events:
                cursor = event["seq"]
                yield f"id: {cursor}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"
                if event["topic"] == "resync":
                    return
            if not events:
                yield ": keep-alive\n\n"
            if once:
                return
            try:
                await asyncio.wait_for(signal.wait(), timeout=1)
            except TimeoutError:
                # Retain the original cadence for expiry, non-feed changes and
                # publication by a different API process.
                pass

    async def messages():
        with request.app.state.feed_changes.listen(xid, pinned) as signal:
            async for data in updates(signal):
                yield data

    return StreamingResponse(messages(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
