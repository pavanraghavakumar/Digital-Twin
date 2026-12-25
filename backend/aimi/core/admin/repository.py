"""Versioned administrative reads and cursors. Keep administration separate from exercise evidence."""

import json
import re
from contextlib import contextmanager

from fastapi import Request
from sqlalchemy import and_, column, create_engine, func, or_, select, table
from sqlalchemy.pool import NullPool

from aimi.core.auth.session import session
from aimi.core.db import connect, immediate
from aimi.core.http import Problem, digest, principal
from aimi.core.http.operations import decode_cursor, encode_cursor, utc_iso
from aimi.core.permissions import SERVICE_ID, authorize

from .schemas import AdminGrant, AdminUser, OperatingSetting, ScopeSummary, UserPage

KEYS = {"default_page_size": 50, "audit_page_size": 50}
USERS = table(
    "core_user",
    *(
        column(k)
        for k in ("rowid", "id", "username", "display_name", "status", "must_change_password", "version")
    ),
)
ROLES = table(
    "core_role_assignment",
    *(column(k) for k in ("id", "role_code", "scope_id", "user_id", "granted_at", "revoked_at")),
)
SCOPES = table("dt_exercise_scope", column("id"), column("code"), column("active_id"))
EXERCISES = table("dt_exercise", column("id"), column("name"))


def invalid(field: str, message: str):
    return Problem(
        422,
        "VALIDATION_FAILED",
        "Correct the indicated field.",
        errors=[{"field": field, "message": message}],
    )


def missing():
    return Problem(404, "NOT_FOUND", "Resource unavailable.")


def check_query(request: Request, *filters: str):
    query = request.query_params
    for key in query:
        if key not in {"limit", "cursor", *filters}:
            raise invalid("query", "Unsupported query parameter.")
        if (
            len(query.getlist(key)) != 1
            or not query[key].strip()
            or (key == "limit" and not re.fullmatch(r"[0-9]+", query[key]))
        ):
            raise invalid(key, "Supply the parameter once with a valid nonempty value.")


@contextmanager
def snapshot(request: Request, permission: str):
    """Touch the session briefly. Then recheck authorization and read in one WAL snapshot."""
    engine = create_engine(
        "sqlite://", creator=lambda: connect(request.app.state.db_path), poolclass=NullPool
    )
    try:
        with engine.connect() as conn:
            raw = conn.connection.driver_connection
            immediate(
                raw, lambda c: principal(c, request, permission), correlation_id=request.state.correlation_id
            )
            conn.exec_driver_sql("BEGIN")
            user = session(raw, request, touch=False)["user_id"]
            authorize(raw, user, permission)
            yield conn, raw, user
    finally:
        engine.dispose()


def setting(db, key: str) -> OperatingSetting:
    if key not in KEYS:
        raise invalid("key", "Choose a supported operating setting.")
    row = db.execute(
        "SELECT value_json,version,updated_by,updated_at FROM core_setting WHERE key=?", (key,)
    ).fetchone()
    if not row:
        return OperatingSetting(key=key, value=KEYS[key], version=1, updated_at=None, updated_by=None)
    value = json.loads(row[0])
    if type(value) is not int or not 1 <= value <= 200:
        raise Problem(503, "CONFIG_INVALID", "The operating setting needs repair.")
    return OperatingSetting(
        key=key, value=value, version=row[1], updated_by=row[2], updated_at=utc_iso(row[3])
    )


def _user(row, grants):
    return AdminUser(
        id=row["id"],
        service_account=row["id"] == SERVICE_ID,
        username=row["username"],
        display_name=row["display_name"],
        status=row["status"],
        must_change_password=bool(row["must_change_password"]),
        version=row["version"],
        grants=grants,
    )


def _grant(row):
    return AdminGrant(
        id=row["id"],
        role_code=row["role_code"],
        scope_id=row["scope_id"],
        granted_at=utc_iso(row["granted_at"]),
    )


def get_user(db, user_id: str) -> AdminUser:
    row = db.execute(
        "SELECT id,username,display_name,status,must_change_password,version FROM core_user WHERE id=?",
        (user_id,),
    ).fetchone()
    if not row:
        raise missing()
    grants = db.execute(
        """SELECT id,role_code,scope_id,granted_at FROM core_role_assignment
        WHERE user_id=? AND revoked_at IS NULL ORDER BY role_code,scope_id,id""",
        (user_id,),
    )
    return _user(row, [_grant(r) for r in grants])


def user_page(request: Request, q: str | None, limit: int | None, cursor: str | None) -> UserPage:
    with snapshot(request, "core.user.manage") as (conn, raw, actor):
        check_query(request, "q")
        page_size = limit or setting(raw, "default_page_size").value
        key = request.app.state.cursor_key
        # Hash the filter binding so the cursor is bounded even for a full-length Unicode search.
        target = digest(json.dumps(["users", actor, q], separators=(",", ":")))
        token = decode_cursor(cursor, target, "global", key)
        if token:
            ceiling_text, last = token.split(",", 1)
            ceiling = int(ceiling_text)
        else:
            ceiling = conn.scalar(select(func.max(USERS.c.rowid))) or 0
            last = ""
        condition = (
            or_(
                USERS.c.id == q,
                USERS.c.username.contains(q, autoescape=True),
                USERS.c.display_name.contains(q, autoescape=True),
            )
            if q
            else True
        )
        # Users are disabled in place. Exclude later insertions even when their UUID sorts after the cursor.
        condition = and_(condition, USERS.c.rowid <= ceiling)
        total = conn.scalar(select(func.count()).select_from(USERS).where(condition))
        rows = (
            conn.execute(
                select(USERS).where(condition, USERS.c.id > last).order_by(USERS.c.id).limit(page_size + 1)
            )
            .mappings()
            .all()
        )
        by_user = {row["id"]: [] for row in rows[:page_size]}
        if by_user:
            for grant in conn.execute(
                select(ROLES)
                .where(ROLES.c.revoked_at.is_(None), ROLES.c.user_id.in_(by_user.keys()))
                .order_by(ROLES.c.role_code, ROLES.c.scope_id, ROLES.c.id)
            ).mappings():
                by_user[grant["user_id"]].append(_grant(grant))
        scopes = conn.execute(
            select(SCOPES.c.id, SCOPES.c.code, EXERCISES.c.name)
            .select_from(SCOPES.join(EXERCISES, EXERCISES.c.id == SCOPES.c.active_id))
            .order_by(SCOPES.c.code)
        ).mappings()
        return UserPage(
            items=[_user(row, by_user[row["id"]]) for row in rows[:page_size]],
            total=total,
            scopes=[ScopeSummary(**row) for row in scopes],
            next_cursor=encode_cursor(target, "global", f"{ceiling},{rows[page_size - 1]['id']}", key)
            if len(rows) > page_size
            else None,
        )
