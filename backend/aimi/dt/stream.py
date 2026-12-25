"""Bounded Server-Sent Events over committed, exercise-local predecessors."""

import asyncio
import json
from contextlib import closing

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

    async def messages():
        cursor = after
        deadline = None
        while not await request.is_disconnected():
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
            await asyncio.sleep(1)

    return StreamingResponse(messages(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
