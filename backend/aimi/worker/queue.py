"""One bounded lease queue. Compute outside the lock, publish in the lease transaction."""

import json
import logging
import sqlite3
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from aimi.core.db import Conflict, Lease, audit, connect, immediate
from aimi.core.db.transaction import check_lease, publication_paused, utc_ms

ATTEMPTS = 3
LEASE_MS = 60_000
RETAIN_MS = 86_400_000
LOG = logging.getLogger(__name__)
LOG.addHandler(logging.NullHandler())
LOG.propagate = False


def _log_failure(task_id: str, event: str, result: str, duration_ms: int) -> None:
    LOG.error(
        json.dumps(
            dict(
                time=utc_ms(),
                level="error",
                event=event,
                correlation_id=task_id,
                user=None,
                route="worker",
                duration=duration_ms,
                result=result,
            )
        )
    )


@dataclass(frozen=True)
class Job:
    id: str
    generation: str | None
    kind: str
    payload_json: str
    token: str
    attempt: int
    version: int


def _current(db, generation):
    if generation is None:
        return None
    scope = db.execute("SELECT id FROM dt_exercise_scope WHERE active_id=?", (generation,)).fetchone()
    if not scope:
        raise Conflict("STALE_GENERATION", str(uuid4()))
    if publication_paused(db, scope[0]):
        raise Conflict("DEMO_RESETTING", str(uuid4()), status=503)
    return scope[0]


def _handlers(kind):
    if kind == "dt.adversary":
        from aimi.dt.adversary import jobs
    elif kind == "dt.run":
        from aimi.dt.simulation import jobs
    else:
        raise ValueError("Unknown leased task handler")
    return jobs


def enqueue(
    db: sqlite3.Connection,
    *,
    kind: str,
    payload: dict,
    key: str,
    generation: str | None,
    now: int | None = None,
    due: int | None = None,
) -> str:
    """Enqueue inside the authorized request's write unit, never through a second connection."""
    if not db.in_transaction:
        raise ValueError("Enqueue inside the business transaction")
    if not kind.strip() or not key.strip() or generation == "":
        raise ValueError("Invalid task identity")
    _current(db, generation)
    encoded = json.dumps(payload, sort_keys=True, allow_nan=False, separators=(",", ":"))
    existing = db.execute(
        """SELECT id,kind,payload_json FROM core_task WHERE exercise_id IS ?
        AND dedupe_key=? AND status IN ('running','queued')""",
        (generation, key),
    ).fetchone()
    if existing:
        # Canonical JSON preserves the wire types. Python equates True, 1 and 1.0.
        original = json.dumps(
            json.loads(existing["payload_json"]), sort_keys=True, allow_nan=False, separators=(",", ":")
        )
        if existing["kind"] != kind or original != encoded:
            raise Conflict("IDEMPOTENCY_MISMATCH", existing["id"])
        return existing["id"]
    task_id = str(uuid4())
    stamp = utc_ms() if now is None else now
    db.execute(
        """INSERT INTO core_task(id,kind,payload_json,exercise_id,dedupe_key,not_before_at,created_at)
        VALUES(?,?,?,?,?,?,?)""",
        (task_id, kind, encoded, generation, key, stamp if due is None else due, stamp),
    )
    return task_id


def _record(db, task_id, generation, scope_id, stamp, status, detail):
    audit(
        db,
        action="worker." + status,
        object_type="task",
        object_id=task_id,
        generation=generation,
        scope_id=scope_id,
        operation_id=task_id,
        correlation_id=task_id,
        new=detail,
        now=stamp,
    )
    db.execute(
        "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES(?,?,?,?)",
        (stamp, "task." + status, task_id, generation),
    )


_DUE = """SELECT t.*,s.id AS scope_id FROM core_task AS t
 LEFT JOIN dt_exercise_scope AS s ON s.active_id=t.exercise_id
 WHERE ((t.status='queued' AND t.not_before_at<=:now)
    OR (t.status='running' AND t.lease_until_at<=:now))
   AND t.finished_at IS NULL
   AND (t.exercise_id IS NULL OR s.id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM core_recovery r,json_each(r.scope_versions_json) x
      WHERE r.stage IN ('capturing','restoring') AND x.key=s.id)
 ORDER BY t.not_before_at,t.created_at,t.rowid LIMIT 1"""


def claim(db: sqlite3.Connection, *, now: Callable[[], int] = utc_ms, lease_ms: int = LEASE_MS) -> Job | None:
    if lease_ms <= 0:
        raise ValueError("A lease needs a positive duration")
    # Avoid taking the write lock on each poll of an empty queue.
    if db.execute(_DUE, {"now": now()}).fetchone() is None:
        return None

    def take(c):
        stamp = now()
        row = c.execute(_DUE, {"now": stamp}).fetchone()
        if row is None:
            return None
        if row["attempts"] >= ATTEMPTS:
            if row["kind"] in ("dt.run", "dt.adversary"):
                jobs = _handlers(row["kind"])

                expired = Job(
                    row["id"],
                    row["exercise_id"],
                    row["kind"],
                    row["payload_json"],
                    row["lease_token"],
                    row["attempts"],
                    row["version"],
                )
                jobs.failed(c, expired, stamp)
            c.execute(
                """UPDATE core_task SET status='failed', error='LEASE_EXPIRED',version=version+1,
                lease_token=NULL,lease_until_at=NULL,finished_at=? WHERE id=?""",
                (stamp, row["id"]),
            )
            _record(
                c, row["id"], row["exercise_id"], row["scope_id"], stamp, "failed", {"error": "LEASE_EXPIRED"}
            )
            return (row["id"], max(0, stamp - row["created_at"]))
        token = str(uuid4())
        c.execute(
            """UPDATE core_task SET status='running',lease_token=?, lease_until_at=?, attempts=attempts+1,
                   version=version+1,error=NULL WHERE id=?""",
            (token, stamp + lease_ms, row["id"]),
        )
        job = Job(
            row["id"],
            row["exercise_id"],
            row["kind"],
            row["payload_json"],
            token,
            row["attempts"] + 1,
            row["version"] + 1,
        )
        if job.kind in ("dt.run", "dt.adversary"):
            jobs = _handlers(job.kind)

            jobs.started(c, job, stamp)
        return job

    claimed = immediate(db, take)
    if isinstance(claimed, tuple):
        _log_failure(claimed[0], "task.lease_expired", "failed", claimed[1])
        return None
    return claimed


def finish(
    db: sqlite3.Connection,
    job: Job,
    result: Any = None,
    *,
    failed: bool = False,
    duration_ms: int = 0,
    publish: Callable[[sqlite3.Connection, Job, Any], None] | None = None,
    now: Callable[[], int] = utc_ms,
) -> str:
    """The publish hook persists domain output and must use only the supplied connection.

    The built-in probe stores its small, typed result as durable audit evidence.
    No request payload, exception text or credentials are included in errors.
    """

    def finalize(c):
        stamp = now()
        scope_id = _current(c, job.generation)
        lease = Lease(job.id, job.token)
        check_lease(c, lease, job.generation, stamp, job.id)
        current = c.execute("SELECT * FROM core_task WHERE id=?", (job.id,)).fetchone()
        if (current["version"], current["attempts"], current["kind"], current["payload_json"]) != (
            job.version,
            job.attempt,
            job.kind,
            job.payload_json,
        ):
            raise Conflict("LEASE_LOST", job.id)
        status = "succeeded"
        error = None
        detail = {"attempt": job.attempt}
        if failed:
            status = "queued" if job.attempt < ATTEMPTS else "failed"
            error = "COMPUTATION_FAILED"
            detail["error"] = error
            if status == "failed" and job.kind in ("dt.run", "dt.adversary"):
                jobs = _handlers(job.kind)

                jobs.failed(c, job, stamp)
        elif publish is not None:
            publish(c, job, result)
        elif job.kind in ("dt.run", "dt.adversary"):
            jobs = _handlers(job.kind)

            outcome = jobs.publish(c, job, result, stamp)
            if job.kind == "dt.adversary" and outcome is not None:
                # The adapter records a terminal denial in the same transaction.
                if (
                    not isinstance(outcome, str)
                    or not outcome.isidentifier()
                    or not outcome.isupper()
                    or len(outcome) > 64
                ):
                    raise ValueError("Expected a stable publication error code")
                status, error = "failed", outcome
                detail["error"] = error
        elif job.kind == "dt.advice":
            from aimi.dt.options.automatic import publish_advice

            denial = publish_advice(c, job, result, stamp)
            if denial:
                status, error = "failed", denial
                detail["error"] = denial
        elif job.kind == "probe" and type(result) is int:
            detail["result"] = result
            detail["data_origin"] = "synthetic"
        else:
            raise ValueError("A completed job needs a result publisher")
        _record(c, job.id, job.generation, scope_id, stamp, status, detail)
        # Recheck token, generation and wall time after writing the result.
        _current(c, job.generation)
        end = now()
        check_lease(c, lease, job.generation, end, job.id)
        retry = status == "queued"
        retry_at = end + 1000 * 2 ** (job.attempt - 1) if retry else end
        updated = c.execute(
            """UPDATE core_task SET status=?,finished_at=?,error=?,version=version+1,
            lease_token=NULL,lease_until_at=NULL,not_before_at=? WHERE id=? AND version=? AND lease_token=?
            AND attempts=? AND kind=? AND payload_json=?""",
            (
                status,
                None if retry else end,
                error,
                retry_at,
                job.id,
                job.version,
                job.token,
                job.attempt,
                job.kind,
                job.payload_json,
            ),
        )
        if updated.rowcount != 1:
            raise Conflict("LEASE_LOST", job.id)
        return status

    status = immediate(db, finalize, correlation_id=job.id)
    if failed:
        _log_failure(job.id, "task.computation_failed", status, duration_ms)
    return status


def prune(db: sqlite3.Connection, *, now: int | None = None) -> tuple[int, int]:
    cutoff = (utc_ms() if now is None else now) - RETAIN_MS

    def delete(c):
        events = c.execute("DELETE FROM core_change_event WHERE occurred_at<=?", (cutoff,)).rowcount
        replies = c.execute(
            """DELETE FROM core_idempotency WHERE created_at<=?
          AND request_hash NOT GLOB 'feed:*'
          AND route NOT LIKE '/feed/%' AND route NOT LIKE '/api/v1/feed/%'""",
            (cutoff,),
        ).rowcount
        return events, replies

    return immediate(db, delete)


def health(path: Path | str, *, now: int | None = None) -> dict[str, int | None]:
    with closing(connect(path)) as db:
        row = db.execute("""SELECT COUNT(*) FILTER (WHERE status='queued') AS queued,
            COUNT(*) FILTER (WHERE status='running') AS running,
            COUNT(*) FILTER (WHERE status='failed') AS failed,
            MIN(created_at) FILTER (WHERE status='queued') AS oldest FROM core_task""").fetchone()
    stamp = utc_ms() if now is None else now
    return {
        "queued": row["queued"],
        "running": row["running"],
        "failed": row["failed"],
        "oldest_waiting_ms": None if row["oldest"] is None else max(0, stamp - row["oldest"]),
    }
