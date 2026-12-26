"""Shared wire models and request-bound authorization."""

import hashlib
import re
import sqlite3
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


class ProblemBody(Strict):
    data_origin: Literal["synthetic", "operational"] = "synthetic"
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
    from aimi.core.auth.session import session
    from aimi.core.db import immediate
    from aimi.core.history import identity_context
    from aimi.core.permissions import authorize

    if not db.in_transaction:
        # Denied requests must not extend idle time, including checks before file operations.
        return immediate(
            db, lambda c: principal(c, request, permission), correlation_id=request.state.correlation_id
        )
    try:
        row = session(db, request)
        actor = authorize(db, row["user_id"], permission)
    except Problem:
        if user := getattr(request.state, "user_id", None):
            for field, value in identity_context(db, user).items():
                setattr(request.state, field, value)
        raise
    request.state.role = actor.role
    return actor


def require_archive(request: Request) -> Principal:
    from aimi.core.db import connect

    with closing(connect(request.app.state.db_path)) as db:
        return principal(db, request, "core.archive.manage")
