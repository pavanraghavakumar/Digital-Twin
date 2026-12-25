"""Shared wire models and the phase-zero authorization adapter."""

import hashlib
import re
import secrets
import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass
from typing import Literal

from fastapi import Request
from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)


class Synthetic(Strict):
    data_origin: Literal["synthetic"] = "synthetic"


class Page[T](Synthetic):
    items: list[T]
    next_cursor: str | None
    total: int = Field(ge=0)


class Envelope[T](Synthetic):
    value: T
    basis: Literal["recorded", "projected", "assumed", "scripted"]


class StreamEvent(Synthetic):
    sequence: int = Field(ge=1)
    generation: str
    topic: str
    object_id: str


class ProblemBody(Synthetic):
    type: str
    title: str
    code: str
    status: int
    correlation_id: str
    errors: list[dict[str, str]] = Field(default_factory=list)
    current_version: int | None = None


class Problem(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        detail: str,
        *,
        errors: list[dict[str, str]] | None = None,
        current_version: int | None = None,
    ):
        super().__init__(code)
        self.status, self.code, self.detail = status, code, detail
        self.errors, self.current_version = errors or [], current_version


def check_page_query(request: Request) -> None:
    """An unfiltered keyset list accepts at most one cursor and one decimal limit."""
    values = request.query_params
    for name in values:
        known = name in {"limit", "cursor"}
        if (
            not known
            or len(values.getlist(name)) != 1
            or not values[name].strip()
            or (name == "limit" and not re.fullmatch("[0-9]+", values[name]))
        ):
            raise Problem(
                422,
                "VALIDATION_FAILED",
                "Refresh the list and check the paging parameters.",
                errors=[
                    {
                        "field": name if known else "query",
                        "message": "Use a single limit from 1 to 200 and at most one nonempty cursor.",
                    }
                ],
            )


@dataclass(frozen=True, slots=True)
class Principal:
    user_id: str
    role: str
    global_access: bool
    permissions: frozenset[str]
    scopes: frozenset[str] = frozenset()


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def principal(db: sqlite3.Connection, request: Request, permission: str) -> Principal:
    """Resolve from a server-side session, never from client-supplied role headers."""
    now = int(time.time() * 1000)
    token = request.cookies.get("aimi_session")
    row = db.execute(
        """
        SELECT s.user_id,s.csrf_hash FROM core_session s JOIN core_user u ON u.id=s.user_id
        WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?
        AND s.last_seen_at>? AND s.created_at>? AND u.status='active'
        AND u.must_change_password=0 AND COALESCE(u.locked_until_at,0)<=?
    """,
        (digest(token or ""), now, now - 3600000, now - 43200000, now),
    ).fetchone()
    if not token or not row:
        raise Problem(401, "SESSION_EXPIRED", "Sign in to continue.")
    user, csrf = row
    request.state.user_id = user
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        submitted = request.headers.get("X-CSRF-Token")
        if not submitted or not secrets.compare_digest(digest(submitted), csrf):
            raise Problem(403, "CSRF_FAILED", "Refresh this session and try again.")
    rows = db.execute(
        """
       SELECT p.permission_code FROM core_role_assignment a
       JOIN core_role r ON r.code=a.role_code
       JOIN core_role_permission p ON p.role_code=r.code
       WHERE a.user_id=? AND a.revoked_at IS NULL AND a.scope_id IS NULL
         AND r.scope_kind='global' AND r.code='PLATFORM_ADMIN'
    """,
        (user,),
    ).fetchall()
    permissions = frozenset(r[0] for r in rows)
    if permission not in permissions:
        raise Problem(403, "PERMISSION_DENIED", "This action is not available.")
    return Principal(user, "PLATFORM_ADMIN", True, permissions)


def require_archive(request: Request) -> Principal:
    from aimi.core.db import connect

    with closing(connect(request.app.state.db_path)) as db:
        return principal(db, request, "core.archive.manage")
