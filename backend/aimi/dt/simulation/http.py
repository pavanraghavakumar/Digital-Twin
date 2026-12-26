"""Common pagination and access checks used by planning routes."""

from typing import Annotated

from fastapi import Depends, Query

from aimi.core.http import Problem, check_page_query
from aimi.core.http.operations import decode_cursor, encode_cursor

from ..access import change, read, seq
from ..picture.common import checksum, invalid


def paging(
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: Annotated[str | None, Query(max_length=2048)] = None,
):
    return limit, cursor


Paging = Annotated[tuple, Depends(paging)]


def page(request, g, entries, paging, serialize):
    check_page_query(request)
    limit, cursor = paging
    key = checksum([request.url.path, request.state.user_id])
    secret = request.app.state.cursor_key
    last = decode_cursor(cursor, key, g, secret)
    rows = list(entries)
    offset = 0
    if last:
        offset = next((i + 1 for i, r in enumerate(rows) if r["id"] == last), None)
        if offset is None:
            raise invalid("cursor", "Refresh this list.")
    selected = rows[offset : offset + limit]
    token = encode_cursor(key, g, selected[-1]["id"], secret) if offset + limit < len(rows) else None
    return dict(total=len(rows), next_cursor=token, items=[serialize(r) for r in selected])


def view(request, xid, callback):
    return read(request, xid, lambda db, s: dict(callback(db, s.generation), seq=seq(db, s.generation)))


def write(request, xid, action, body, callback, *, queue=False):
    def apply(db, s):
        if db.execute("SELECT status FROM dt_exercise WHERE id=?", (s.generation,)).fetchone()[0] != "open":
            raise Problem(409, "EXERCISE_CLOSED", "Open this exercise before making a change.")
        return callback(db, s, request.app.state.now())

    return change(
        request,
        xid,
        "dt.run.execute" if queue else "dt.option.edit",
        action,
        body,
        apply,
        status=202 if queue else 200,
    )
