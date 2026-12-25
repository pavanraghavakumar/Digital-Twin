"""Probe live components without exposing credentials, data or local paths."""

import json
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from typing import Literal

from fastapi import Request
from pydantic import Field

from .db import REVISION, connect
from .http import Synthetic
from .http.operations import utc_iso
from .permissions import SERVICE_ID


class Health(Synthetic):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "unavailable"]
    schema_revision: str = Field(alias="schema")
    sqlite_version: str
    worker: Literal["running", "offline"]
    feed: Literal["paused", "running", "offline"]
    oldest_waiting_ms: int | None
    failed_jobs: int
    last_feed_contact_at: str | None


def fresh_heartbeat(path: Path, now: int) -> bool:
    try:
        heartbeat = json.loads(path.read_text(encoding="utf8"))
        pid, stamp = heartbeat["pid"], heartbeat["updated_at"]
        return type(pid) is int and pid > 0 and type(stamp) is int and 0 <= now - stamp < 8000
    except OSError, KeyError, TypeError, ValueError:
        return False


def health(request: Request) -> Health:
    s = request.app.state
    now = time.time_ns() // 1_000_000
    data = Health(
        status="degraded",
        database="unavailable",
        schema="unknown",
        sqlite_version=sqlite3.sqlite_version,
        worker="offline",
        feed="offline",
        oldest_waiting_ms=None,
        failed_jobs=0,
        last_feed_contact_at=None,
    )
    if fresh_heartbeat(s.heartbeat, now):
        data.worker = "running"
    if s.feed_contact:
        data.last_feed_contact_at = utc_iso(s.feed_contact)
        if 0 <= now - s.feed_contact < 8000:
            data.feed = s.feed_intent
    if not s.db_path.is_file():
        return data
    try:
        with closing(connect(s.db_path)) as db:
            row = db.execute("SELECT version_num FROM alembic_version").fetchone()
            data.schema_revision = row[0] if row else "missing"
            queued = db.execute("SELECT min(created_at) FROM core_task WHERE status='queued'").fetchone()[0]
            data.oldest_waiting_ms = max(0, now - queued) if queued is not None else None
            data.failed_jobs = db.execute("SELECT count(*) FROM core_task WHERE status='failed'").fetchone()[
                0
            ]
            if db.execute(
                "SELECT 1 FROM core_user WHERE id=? AND (status='disabled' OR locked_until_at>?)",
                (SERVICE_ID, now),
            ).fetchone():
                data.feed = "offline"
                # An earlier contact cannot prove recovery after re-enablement.
                s.feed_contact = None
            data.database = "ok"
    except sqlite3.Error, RuntimeError:
        return data
    if (
        data.schema_revision == REVISION
        and data.worker == "running"
        and data.feed != "offline"
        and not data.failed_jobs
    ):
        data.status = "ok"
    return data
