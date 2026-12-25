"""Append one immutable event to a domain transaction, or reject independently."""

import re
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from aimi.core.db import audit, immediate

_SENSITIVE = (
    "password",
    "passphrase",
    "secret",
    "token",
    "csrf",
    "cookie",
    "session",
    "authorization",
    "credentials",
    "requestbody",
    "requestjson",
    "reporttext",
    "reportbody",
    "payload",
    "passwordhash",
)
_REPORT_FIELDS = {
    "id",
    "reportid",
    "seq",
    "receiptseq",
    "dataorigin",
    "sourceid",
    "version",
    "count",
    "importbatchid",
    "status",
    "exerciseid",
}
_UNSAFE_TEXT = re.compile(
    r"(?i)(?:\b(?:password|passphrase|secret|authorization|cookie|session|token|csrf|report_body|report_text)\b\s*[:=]|\bbearer\s+\S+|\$argon2id\$)"
)


def safe(value: Any, object_type: str = "") -> Any:
    """Only keep report metadata. Other before/after records must also exclude credentials."""
    report = "report" in object_type.casefold()
    if isinstance(value, dict):
        report = report or any(
            isinstance(value.get(field), str) and "report" in value[field].casefold()
            for field in ("kind", "object_type", "type")
        )
        clean = {}
        for key, child in value.items():
            name = re.sub("[^a-z0-9]", "", str(key).lower())
            if report and (name not in _REPORT_FIELDS or isinstance(child, (dict, list, tuple))):
                continue
            if "report" in name and not (name.endswith("reportid") and isinstance(child, str)):
                continue
            if any(term in name for term in _SENSITIVE) or name in {
                "body",
                "headers",
                "request",
                "report",
                "rawtext",
            }:
                continue
            clean[key] = safe(child)
        return clean
    if report and value is not None:
        return "[redacted]"
    if isinstance(value, (list, tuple)):
        return [safe(item) for item in value]
    if isinstance(value, str) and _UNSAFE_TEXT.search(value):
        return "[redacted]"
    return value


@dataclass(frozen=True, slots=True)
class Actor:
    user_id: str | None
    role: str | None
    operation_id: str
    correlation_id: str
    scope_id: str | None = None
    generation: str | None = None
    exercise_xt: int | None = None


def identity_context(db: sqlite3.Connection, user_id: str) -> dict:
    """Capture a single unambiguous assignment for account events and denied operations."""
    from aimi.core.permissions import grants

    active = grants(db, user_id)
    if len(active) != 1:
        return {}
    grant = active[0]
    generation = grant["generation"]
    clock = (
        db.execute("SELECT clock_xt FROM dt_exercise WHERE id=?", (generation,)).fetchone()
        if generation
        else None
    )
    return {
        "role": grant["role_code"],
        "scope_id": grant["scope_id"],
        "generation": generation,
        "exercise_xt": clock[0] if clock else None,
    }


def append(
    db: sqlite3.Connection,
    actor: Actor,
    *,
    action: str,
    object_type: str,
    object_id: str,
    now: int,
    reason: str | None = None,
    previous: Any = None,
    new: Any = None,
) -> int:
    return audit(
        db,
        actor=actor.user_id,
        role=actor.role,
        operation_id=actor.operation_id,
        correlation_id=actor.correlation_id,
        scope_id=actor.scope_id,
        generation=actor.generation,
        exercise_xt=actor.exercise_xt,
        action=action,
        object_type=object_type,
        object_id=object_id,
        now=now,
        reason=reason,
        previous=previous,
        new=new,
    )


def reject(
    db: sqlite3.Connection,
    actor: Actor,
    *,
    code: str,
    route: str,
    now: int,
    on_rejection: Callable[[sqlite3.Connection], None] | None = None,
) -> int:
    """Call only after the failed domain unit has rolled back. Supply a route template, never a URL."""

    def write(c):
        if on_rejection is not None:
            on_rejection(c)
        return append(c, actor, action="security." + code, object_type="route", object_id=route, now=now)

    return immediate(db, write, correlation_id=actor.correlation_id)
