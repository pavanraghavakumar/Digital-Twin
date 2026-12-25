"""Read-only keyset search over recorded identities and immutable event versions."""

import json
import re
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from sqlalchemy import column, func, select, table

from aimi.core.admin.repository import check_query, invalid, setting, snapshot
from aimi.core.http import Page, Strict, digest
from aimi.core.http.operations import decode_cursor, encode_cursor, utc_iso

from . import safe

router = APIRouter(prefix="/admin", tags=["Decision history"])


class AuditEvent(Strict):
    seq: int
    occurred_at: str
    exercise_xt: str | None
    actor_user_id: str | None
    actor_role_code: str | None
    scope_id: str | None
    operation_id: str
    action: str
    object_type: str
    object_id: str
    exercise_id: str | None
    reason: str | None
    previous: Any
    new: Any
    correlation_id: str


EVENTS = table(
    "core_audit_event",
    *(
        column(k)
        for k in (
            "seq",
            "occurred_at",
            "exercise_xt",
            "actor_user_id",
            "actor_role_code",
            "scope_id",
            "operation_id",
            "action",
            "object_type",
            "object_id",
            "exercise_id",
            "reason",
            "previous_json",
            "new_json",
            "correlation_id",
        )
    ),
)
Filter = Annotated[str | None, Query(max_length=180)]
Time = Annotated[str | None, Query(max_length=40)]


def _instant(name, value):
    try:
        if not re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
            value,
        ):
            raise ValueError
        stamp = datetime.fromisoformat(value).astimezone(UTC)
        diff = stamp - datetime(1970, 1, 1, tzinfo=UTC)
        return (diff.days * 86400 + diff.seconds) * 1000 + diff.microseconds // 1000
    except ValueError, OverflowError:
        raise invalid(
            name, "Use an ISO timestamp with a timezone and at most millisecond precision."
        ) from None


def _event(row):
    values = dict(row)
    for key in ("occurred_at", "exercise_xt"):
        if values[key] is not None:
            values[key] = utc_iso(values[key])
    for key in ("previous", "new"):
        raw = values.pop(key + "_json")
        values[key] = safe(json.loads(raw), values["object_type"]) if raw is not None else None
    values["reason"] = safe(values["reason"])
    return AuditEvent(**values)


@router.get("/audit", operation_id="listAudit")
def search(
    request: Request,
    actor_user_id: Filter = None,
    action: Filter = None,
    object_type: Filter = None,
    object_id: Filter = None,
    scope_id: Filter = None,
    exercise_id: Filter = None,
    operation_id: Filter = None,
    from_at: Time = None,
    to_at: Time = None,
    limit: Annotated[int | None, Query(ge=1, le=200)] = None,
    cursor: Annotated[str | None, Query(max_length=16384)] = None,
) -> Page[AuditEvent]:
    with snapshot(request, "core.audit.read") as (conn, db, actor):
        fields = dict(
            actor_user_id=actor_user_id,
            action=action,
            object_type=object_type,
            object_id=object_id,
            scope_id=scope_id,
            exercise_id=exercise_id,
            operation_id=operation_id,
        )
        check_query(request, *fields, "from_at", "to_at")
        start = _instant("from_at", from_at) if from_at else None
        end = _instant("to_at", to_at) if to_at else None
        if start is not None and end is not None and start > end:
            raise invalid("to_at", "The end cannot be earlier than the start.")
        conditions = [EVENTS.c[key] == value for key, value in fields.items() if value is not None]
        if start is not None:
            conditions.append(EVENTS.c.occurred_at >= start)
        if end is not None:
            conditions.append(EVENTS.c.occurred_at <= end)
        size = limit or setting(db, "audit_page_size").value
        secret = request.app.state.cursor_key
        target = digest(
            json.dumps(["audit", actor, fields, start, end], sort_keys=True, separators=(",", ":"))
        )
        token = decode_cursor(cursor, target, "history", secret)
        # Pin the first page's high-water mark so later appends never change totals mid-search.
        if token:
            ceiling, before = map(int, token.split(","))
            conditions.append(EVENTS.c.seq <= ceiling)
        else:
            ceiling = conn.scalar(select(func.max(EVENTS.c.seq))) or 0
            before = ceiling + 1
        total = conn.scalar(select(func.count()).select_from(EVENTS).where(*conditions))
        rows = (
            conn.execute(
                select(EVENTS)
                .where(*conditions, EVENTS.c.seq < before)
                .order_by(EVENTS.c.seq.desc())
                .limit(size + 1)
            )
            .mappings()
            .all()
        )
        next_cursor = (
            encode_cursor(target, "history", f"{ceiling},{rows[size - 1]['seq']}", secret)
            if len(rows) > size
            else None
        )
        return Page[AuditEvent](
            items=[_event(row) for row in rows[:size]], total=total, next_cursor=next_cursor
        )
