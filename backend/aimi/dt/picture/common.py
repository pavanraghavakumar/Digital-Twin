"""Units and exercise-clock rules shared by live, replay and snapshot reads."""

import hashlib
import json
import re
from datetime import UTC, datetime

from aimi.core.http import Problem
from aimi.core.http.operations import utc_iso

AVAILABILITY = ("known_available", "known_limited", "known_unavailable", "unknown")
FRESHNESS = ("current", "stale", "unreported")
SOURCES = (
    "sensor_status",
    "aerial_annotation",
    "staff",
    "radar",
    "drone",
    "satellite",
    "ground_sensor",
    "communications_status",
)
FIELDS = {"availability": "code", "area": "code", "location": "m", "status_note": "text"}


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def checksum(value):
    return hashlib.sha256(encoded(value).encode()).hexdigest()


def invalid(field, message, code="VALIDATION_FAILED"):
    return Problem(422, code, "Check the indicated field.", errors=[{"field": field, "message": message}])


def missing():
    return Problem(404, "NOT_FOUND", "Resource unavailable.")


def instant(value: str) -> int:
    try:
        if not re.fullmatch(
            r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)", value
        ):
            raise ValueError
        diff = datetime.fromisoformat(value).astimezone(UTC) - datetime(1970, 1, 1, tzinfo=UTC)
        return (diff.days * 86400 + diff.seconds) * 1000 + diff.microseconds // 1000
    except TypeError, ValueError, OverflowError:
        raise ValueError("Use an ISO timestamp including the UTC offset and at most milliseconds.") from None


def iso(value):
    return None if value is None else utc_iso(value)


def freshness(observed_xt: int | None, now: int, interval_min: int) -> str:
    if observed_xt is None:
        return "unreported"
    return "current" if now - observed_xt <= interval_min * 60_000 else "stale"


def decision_availability(value: str, state: str) -> str:
    return value if state == "current" else "unknown"


def approval_limit(db, generation):
    """The planning hold also applies when a planner is using manual clock controls."""
    row = db.execute(
        """SELECT e.start_xt+1800000 FROM dt_exercise e
        JOIN core_feed f ON f.exercise_id=e.id
        WHERE e.id=? AND f.scenario_code='EX-NORTH-01' AND e.clock_xt<=e.start_xt+1800000
          AND NOT EXISTS (SELECT 1 FROM dt_execution x WHERE x.exercise_id=e.id AND x.state='active')""",
        (generation,),
    ).fetchone()
    return row[0] if row else None


def clock_now(db, generation: str, now: int) -> int:
    state = db.execute(
        "SELECT clock_xt,clock_state,clock_anchor_at FROM dt_exercise WHERE id=?", (generation,)
    ).fetchone()
    if state is None:
        raise missing()
    if state[1] != "running":
        return state[0]
    at = state[0] + max(0, now - state[2])
    limit = approval_limit(db, generation)
    return min(at, limit) if limit is not None else at


def next_transition(db, generation: str, instant: int) -> int | None:
    """The earliest silent field change. Never schedule a timer for a paused or retired generation."""
    row = db.execute(
        """SELECT MIN(f.observed_xt+t.reporting_interval_min*60000+1) FROM dt_exercise e
        JOIN dt_exercise_scope s ON s.active_id=e.id AND e.scope_id=s.id
        JOIN dt_entity x ON x.exercise_id=e.id JOIN dt_record_type t ON t.id=x.record_type_id
        JOIN dt_entity_field f ON f.entity_id=x.id
        WHERE e.id=? AND e.clock_state='running' AND f.observed_xt+t.reporting_interval_min*60000>=?""",
        (generation, instant),
    ).fetchone()
    limit = approval_limit(db, generation)
    return None if limit is not None and row[0] is not None and row[0] > limit else row[0]


def sequence(db, generation: str) -> int:
    return db.execute("SELECT committed_seq FROM dt_exercise WHERE id=?", (generation,)).fetchone()[0]


def receipt(db, generation, kind, key, when):
    seq = db.execute(
        "UPDATE dt_exercise SET committed_seq=committed_seq+1 WHERE id=? RETURNING committed_seq",
        (generation,),
    ).fetchone()[0]
    db.execute("INSERT INTO dt_receipt_order VALUES (?,?,?,?,?)", (generation, seq, when, kind, key))
    return seq
