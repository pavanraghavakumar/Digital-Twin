import time
from contextlib import closing
from uuid import uuid4

from fastapi import Request

from aimi.core.db import audit, connect, immediate
from aimi.core.http import Page, check_page_query, principal
from aimi.core.http.operations import Operation, decode_cursor, encode_cursor, match_version, once

from . import repository as repo
from .schemas import Fixture, FixtureEdit, FixtureResult


def read_page(request: Request, limit: int, cursor: str | None) -> Page[Fixture]:
    check_page_query(request)
    state = request.app.state
    binding = ("fixture", "v1", state.cursor_key)
    last = decode_cursor(cursor, *binding)
    items, total = repo.page(state.db_path, last, limit)
    more = (
        encode_cursor("fixture", "v1", items[limit - 1].id, state.cursor_key) if len(items) > limit else None
    )
    return Page[Fixture](items=items[:limit], total=total, next_cursor=more)


def edit(request: Request, code: str, body: FixtureEdit, version: str | None, key: str) -> FixtureResult:
    cid = request.state.correlation_id

    def change(db):
        actor = principal(db, request, "core.config.manage")
        op = Operation(actor.user_id, "PATCH", request.url.path, key)
        now = time.time_ns() // 1_000_000

        def perform():
            prior = repo.get(db, code)
            match_version(version, prior.version)
            db.execute(
                """UPDATE core_setting SET value_json=?,version=version+1,updated_at=?,updated_by=?
                       WHERE key=? AND version=?""",
                (str(body.staff_minutes), now, actor.user_id, repo.PREFIX + code, prior.version),
            )
            saved = repo.get(db, code)
            audit(
                db,
                actor=actor.user_id,
                role=actor.role,
                operation_id=str(uuid4()),
                correlation_id=cid,
                action="fixture.edit",
                object_type="fixture",
                object_id=code,
                previous=prior.model_dump(),
                new=saved.model_dump(),
                now=now,
            )
            db.execute(
                "INSERT INTO core_change_event(occurred_at,topic,object_id) VALUES(?,?,?)",
                (now, "fixture", code),
            )
            return 200, FixtureResult(value=saved, correlation_id=cid).model_dump()

        return once(db, op, {"version": version, "body": body.model_dump()}, now, perform)[1]

    with closing(connect(request.app.state.db_path)) as db:
        return FixtureResult.model_validate(immediate(db, change, correlation_id=cid))
