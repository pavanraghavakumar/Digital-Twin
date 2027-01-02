"""An account's current issues and acknowledgements, independent of exercise writes."""

import json
from collections import Counter
from contextlib import closing
from typing import Annotated, Literal

from fastapi import APIRouter, Request
from pydantic import Field

from aimi.core.auth.session import ABSOLUTE_MS, IDLE_MS, session
from aimi.core.db import connect, immediate
from aimi.core.health import health
from aimi.core.http import Strict, Synthetic, digest
from aimi.core.http.operations import utc_iso
from aimi.core.permissions import grants

from .access import READ
from .feed import status
from .picture import clock_now
from .picture.records import report_gaps

router = APIRouter(prefix="/notifications", tags=["notifications"])
NoticeKey = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]


class WorkspaceNotice(Strict):
    key: NoticeKey
    kind: Literal["exercise", "health", "authentication", "session"]
    label: str
    detail: str
    scope_id: str | None = None
    generation: str | None = None
    read: bool = False


class NotificationList(Synthetic):
    actor: str
    checked_at: str
    items: list[WorkspaceNotice]
    needs_cleanup: bool


class ReadNotices(Strict):
    keys: list[NoticeKey] = Field(max_length=1000)


def _exercise_issues(db, scope, generation, now, add):
    row = db.execute(
        """SELECT e.name, f.exercise_id AS feed_id FROM dt_exercise e
           LEFT JOIN core_feed f ON f.exercise_id=e.id
           WHERE e.scope_id=? AND e.id=? AND e.status='open'""",
        (scope, generation),
    ).fetchone()
    if not row:
        return
    feed = status(db, generation, now) if row["feed_id"] else None
    issue = feed["error"] if feed else "Feed status unavailable"
    if feed and not issue and feed["state"] == "awaiting_confirmation":
        issue = "Feed awaiting confirmation"
    gaps = report_gaps(db, generation, clock_now(db, generation, now))
    if not gaps and not issue:
        return
    counts = Counter(reason for _, reason, _ in gaps)
    parts = [issue] if issue else []
    for reason in ("stale", "unreported"):
        n = counts[reason]
        if n:
            parts.append(f"{n} {reason} record{'s' if n != 1 else ''}")
    # The same count can describe different records. Ordinary clock ticks and
    # unrelated exercise updates must not make an acknowledged issue unread.
    causes = [("report", *gap) for gap in gaps]
    if issue:
        causes.append(
            ("feed", issue, feed["pending_id"] if feed else None, feed["version"] if feed else None)
        )
    add("exercise", causes, row["name"], " · ".join(parts), scope, generation)


def _snapshot(db, request, acknowledge=None):
    # The automatic check, including cleanup of obsolete read markers, must
    # never prolong the login. The normal session guard checks CSRF on POST.
    identity = session(db, request, touch=False)
    user = identity["user_id"]
    now = request.app.state.now()
    items = []

    # Group issues in the bell, but remember each cause independently. Resolving
    # just one of two acknowledged gaps must not re-alert on the remaining one.
    receipts = {}

    def add(kind, causes, label, detail, scope=None, generation=None):
        ids = {
            digest(json.dumps([user, kind, scope, generation, cause], separators=(",", ":")))
            for cause in causes
        }
        key = digest("".join(sorted(ids)))
        receipts[key] = ids
        items.append(
            WorkspaceNotice(
                key=key,
                kind=kind,
                label=label,
                detail=detail,
                scope_id=scope,
                generation=generation,
            )
        )

    absolute = min(identity["expires_at"], identity["created_at"] + ABSOLUTE_MS)
    expires = min(absolute, identity["last_seen_at"] + IDLE_MS)
    if expires - now <= 120_000:
        add(
            "session",
            [(identity["created_at"], expires)],
            "Session ending soon",
            "Save your work and sign in again."
            if expires == absolute
            else "Use Keep working to extend your session.",
        )
    assignments = grants(db, user)
    platform = {p for g in assignments if g["scope_id"] is None for p in g["permissions"]}
    if "core.config.manage" in platform:
        state = health(request)
        if state.status != "ok":
            issues = []
            if state.database != "ok":
                issues.append("Database unavailable")
            if state.worker == "offline":
                issues.append("Worker offline")
            if state.feed == "offline":
                issues.append("Feed offline")
            if state.failed_jobs:
                issues.append(f"{state.failed_jobs} failed jobs")
            add(
                "health",
                issues or ["system"],
                "Service degradation",
                " · ".join(issues) or "Check the status of local services.",
            )
    if "core.audit.read" in platform:
        count, latest = db.execute(
            "SELECT count(*),max(seq) FROM core_audit_event WHERE action='auth.failed' AND occurred_at>=?",
            (now - 86_400_000,),
        ).fetchone()
        if count:
            add("authentication", [latest], "Failed sign-ins", f"{count} in the past 24 hours")
    visible = {
        (g["scope_id"], g["generation"])
        for g in assignments
        if g["scope_id"] and g["generation"] and READ in g["permissions"]
    }
    for scope, generation in sorted(visible):
        _exercise_issues(db, scope, generation, now, add)

    # One bounded preference per account. Never store a feed, a report, alert
    # text, or a browser-provided user ID. Concurrent marks merge in the writer.
    preference = "notifications.read." + user
    saved = db.execute("SELECT value_json FROM core_setting WHERE key=?", (preference,)).fetchone()
    prior = set(json.loads(saved[0])) if saved else set()
    active = set().union(*receipts.values())
    marked = prior & active
    if acknowledge is not None:
        # A new issue can arrive between opening the panel and marking all.
        # Acknowledge only the exact issues the viewer actually saw.
        for key in set(acknowledge):
            marked.update(receipts.get(key, ()))
        if prior != marked:
            db.execute(
                """INSERT INTO core_setting(key,value_json,updated_by,updated_at) VALUES(?,?,?,?)
                   ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,
                       updated_at=excluded.updated_at,version=core_setting.version+1""",
                (preference, json.dumps(sorted(marked)), user, now),
            )
    for item in items:
        item.read = receipts[item.key] <= marked
    return NotificationList(
        actor=user,
        checked_at=utc_iso(now),
        items=items,
        needs_cleanup=acknowledge is None and bool(prior - active),
    )


@router.get("", operation_id="listNotifications")
def notifications(request: Request) -> NotificationList:
    with closing(connect(request.app.state.db_path)) as db:
        db.execute("BEGIN")
        try:
            return _snapshot(db, request)
        finally:
            db.rollback()


@router.post("/read", operation_id="markNotificationsRead")
def mark_read(request: Request, body: ReadNotices) -> NotificationList:
    with closing(connect(request.app.state.db_path)) as db:
        return immediate(
            db, lambda c: _snapshot(c, request, body.keys), correlation_id=request.state.correlation_id
        )
