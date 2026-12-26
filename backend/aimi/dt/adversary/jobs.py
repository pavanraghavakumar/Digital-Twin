"""Queue and lease hooks for the isolated model. No domain writes outside this table."""

import json
from uuid import uuid4

from aimi.core.db import Conflict, audit
from aimi.core.http import Problem
from aimi.core.permissions import grants
from aimi.worker.queue import enqueue

from ..access import emit
from ..picture.common import checksum, encoded
from . import model
from .service import checked, verify_trace


def enqueue_run(db, scope, stamp, bid, data):
    key = str(uuid4())
    digest = checksum(data)
    package = data["model"]
    db.execute(
        """INSERT INTO dt_adversary_run
        (id,exercise_id,baseline_id,requested_by,created_at,model_version,model_sha256,
         engine_version,inputs_json,input_sha256) VALUES(?,?,?,?,?,?,?,?,?,?)""",
        (
            key,
            scope.generation,
            bid,
            scope.actor,
            stamp,
            package["model_version"],
            package["model_sha256"],
            package["engine_version"],
            encoded(data),
            digest,
        ),
    )
    enqueue(
        db,
        kind="dt.adversary",
        generation=scope.generation,
        key="adversary:" + key,
        now=stamp,
        payload={"run_id": key, "input_sha256": digest, "data": data},
    )
    return key


def evaluate(payload_json):
    payload = json.loads(payload_json)
    if (
        not isinstance(payload, dict)
        or set(payload) != {"run_id", "input_sha256", "data"}
        or checksum(payload["data"]) != payload["input_sha256"]
    ):
        raise ValueError("Invalid frozen model payload")
    return model.simulate(payload["data"])


def _state(db, job):
    payload = json.loads(job.payload_json)
    row = db.execute(
        """SELECT r.*,s.id AS scope_id,e.status AS exercise_status
        FROM dt_adversary_run r JOIN dt_exercise_scope s ON s.active_id=r.exercise_id
        JOIN dt_exercise e ON e.id=r.exercise_id AND e.scope_id=s.id
        WHERE r.id=? AND r.exercise_id=? AND r.status IN ('queued','running')""",
        (payload.get("run_id"), job.generation),
    ).fetchone()
    if (
        not row
        or job.kind != "dt.adversary"
        or row["input_sha256"] != payload.get("input_sha256")
        or checksum(payload.get("data")) != row["input_sha256"]
    ):
        raise Conflict("STALE_RUN", job.id)
    return row


def _record(db, job, row, stamp, status):
    action = "dt.adversary." + status
    audit(
        db,
        action=action,
        object_type="adversary",
        object_id=row["id"],
        operation_id=job.id,
        correlation_id=job.id,
        scope_id=row["scope_id"],
        generation=row["exercise_id"],
        now=stamp,
        new={
            "model_version": row["model_version"],
            "model_sha256": row["model_sha256"],
            "input_sha256": row["input_sha256"],
            "validation_status": "Unvalidated",
            "input_basis": "recorded",
            "output_basis": "ai_simulation",
            "recorded_outcome": None,
        },
    )
    emit(db, row["exercise_id"], action, row["id"], stamp)


def started(db, job, stamp):
    row = _state(db, job)
    if row["version"] != job.attempt:
        raise Conflict("STALE_RUN", job.id)
    db.execute("UPDATE dt_adversary_run SET status='running',version=version+1 WHERE id=?", (row["id"],))
    _record(db, job, row, stamp, "running")


def _fail(db, job, row, stamp, code):
    db.execute(
        """UPDATE dt_adversary_run SET status='failed',error_code=?,finished_at=?,
        version=version+1 WHERE id=?""",
        (code, stamp, row["id"]),
    )
    _record(db, job, row, stamp, "failed")
    return code


def publish(db, job, result, stamp):
    row = _state(db, job)
    if row["status"] != "running" or row["version"] != job.attempt + 1:
        raise Conflict("STALE_RUN", job.id)
    if row["exercise_status"] != "open":
        return _fail(db, job, row, stamp, "EXERCISE_CLOSED")
    if not any(
        g["generation"] == job.generation
        and g["scope_id"] == row["scope_id"]
        and "dt.run.execute" in g["permissions"]
        for g in grants(db, row["requested_by"])
    ):
        return _fail(db, job, row, stamp, "MODEL_ACCESS_LOST")
    try:
        data = checked(db, row)
    except Problem as exc:
        return _fail(db, job, row, stamp, exc.code)
    if (
        not isinstance(result, dict)
        or set(result) != {"trace", "result_sha256", "input_sha256"}
        or result["input_sha256"] != row["input_sha256"]
    ):
        raise Conflict("INVALID_MODEL_RESULT", job.id)
    try:
        verify_trace(data, result["trace"], result["result_sha256"])
    except (ValueError, TypeError, Problem) as exc:
        raise Conflict("INVALID_MODEL_RESULT", job.id) from exc
    db.execute(
        """UPDATE dt_adversary_run SET status='succeeded',trace_json=?,result_sha256=?,
        finished_at=?,version=version+1 WHERE id=?""",
        (encoded(result["trace"]), result["result_sha256"], stamp, row["id"]),
    )
    _record(db, job, row, stamp, "succeeded")
    return None


def failed(db, job, stamp):
    row = _state(db, job)
    code = "COMPUTATION_FAILED"
    try:
        checked(db, row)
    except Problem as exc:
        code = exc.code
    _fail(db, job, row, stamp, code)
