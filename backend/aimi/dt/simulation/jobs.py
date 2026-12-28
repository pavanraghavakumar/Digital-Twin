"""One immutable run and one durable worker task, published under the same lease."""

import json
import time
from uuid import uuid4

from aimi.core.db import Conflict, audit
from aimi.core.http import Problem
from aimi.worker.queue import enqueue

from ..access import emit
from ..picture.common import checksum, encoded, iso
from .engine import ENGINE, simulate, speed_ratio
from .inputs import freeze


def _insert(db, g, actor, stamp, data, restored=None, batch_id=None, retry_of=None):
    key = str(uuid4())
    c = data["conditions"]
    # Archive activation regenerates operational IDs. On repeat, use the verified
    # local links of the original row without rewriting its hashed evidence.
    links = restored if restored is not None else dict(c, option_version_id=data["option_version_id"])
    db.execute(
        """INSERT INTO dt_run(id,exercise_id,baseline_id,objective_id,option_version_id,case_id,
        injection_id,horizon_xt,package_id,scene_id,inputs_json,conditions_json,resources_json,conditions_sha256,
        input_sha256,engine_version,represented_ms,requested_by,created_at,batch_id,retry_of_run_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            key,
            g,
            links["baseline_id"],
            links["objective_id"],
            links["option_version_id"],
            links["case_id"],
            links["injection_id"],
            c["horizon_xt"],
            c["package_id"],
            c["scene_id"],
            encoded(data),
            encoded(c),
            encoded({k: c[k] for k in ("max_staff_min", "max_concurrent_staff")}),
            checksum(c),
            checksum(data),
            c["engine_version"],
            c["horizon_xt"] - c["baseline_xt"],
            actor,
            stamp,
            batch_id,
            retry_of,
        ),
    )
    return key


def submit(
    db,
    g,
    actor,
    stamp,
    data,
    submitted_ns,
    *,
    restored=None,
    batch_id=None,
    retry_of=None,
    automatic_study=False,
):
    if data["conditions"]["engine_version"] != ENGINE:
        raise Problem(
            409,
            "ENGINE_UNAVAILABLE",
            "The saved engine revision is unavailable. Restore that revision to repeat.",
        )
    key = _insert(db, g, actor, stamp, data, restored, batch_id, retry_of)
    enqueue(
        db,
        kind="dt.run",
        generation=g,
        key="run:" + key,
        now=stamp,
        payload={
            "run_id": key,
            **({"automatic_study": True} if automatic_study else {}),
            "submitted_ns": submitted_ns,
            "input_sha256": checksum(data),
            "data": {k: data[k] for k in ("conditions", "plan", "availability")},
        },
    )
    return key


def evaluate(payload_json):
    payload = json.loads(payload_json)
    data = payload["data"]
    if data["conditions"]["engine_version"] != ENGINE:
        raise ValueError("ENGINE_UNAVAILABLE")
    return dict(simulate(data), input_sha256=payload["input_sha256"])


def _state(db, job):
    payload = json.loads(job.payload_json)
    row = db.execute(
        """SELECT r.*,s.id AS scope_id FROM dt_run r
        JOIN dt_exercise_scope s ON s.active_id=r.exercise_id
        WHERE r.id=? AND r.exercise_id=? AND r.status IN ('queued','running')""",
        (payload["run_id"], job.generation),
    ).fetchone()
    if not row or row["input_sha256"] != payload["input_sha256"]:
        raise Conflict("STALE_RUN", job.id)
    return payload, row


def _record(db, job, row, stamp, status):
    action = "dt.run." + status
    audit(
        db,
        action=action,
        object_type="run",
        object_id=row["id"],
        operation_id=job.id,
        correlation_id=job.id,
        scope_id=row["scope_id"],
        generation=row["exercise_id"],
        now=stamp,
    )
    emit(db, row["exercise_id"], action, row["id"], stamp)


def started(db, job, stamp):
    _, row = _state(db, job)
    if row["version"] != job.attempt:
        raise Conflict("STALE_RUN", job.id)
    db.execute("UPDATE dt_run SET status='running',version=version+1 WHERE id=?", (row["id"],))
    _record(db, job, row, stamp, "running")


def _elapsed(submitted_ns):
    return max(1, (time.monotonic_ns() - submitted_ns) // 1000)


def _success(db, key, data, result, stamp, submitted_ns):
    c = data["conditions"]
    injection = db.execute("SELECT injection_id FROM dt_run WHERE id=?", (key,)).fetchone()[0]
    db.executemany(
        """INSERT INTO dt_run_activity(run_id,activity_code,status,start_xt,end_xt,staff,staff_min,
        planned_start_xt,planned_end_xt,delay_cause,delay_event_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
        [
            (
                key,
                r["activity_code"],
                r["status"],
                r["start_xt"],
                r["end_xt"],
                r["staff"],
                r["staff_min"],
                r["planned_start_xt"],
                r["planned_end_xt"],
                r["delay_cause"],
                injection
                if r["delay_cause"] == "delay_activity" or (r["delay_cause"] or "").startswith("temporary:")
                else None,
            )
            for r in result["activities"]
        ],
    )
    elapsed = _elapsed(submitted_ns)
    db.execute(
        """UPDATE dt_run SET status='succeeded',version=version+1,elapsed_us=?,speed_ratio=?,
        objective_met=?,failure_reasons_json=?,completion_xt=?,staff_min=?,result_sha256=?,finished_at=?
        WHERE id=?""",
        (
            elapsed,
            speed_ratio(c["horizon_xt"] - c["baseline_xt"], elapsed),
            result["objective_met"],
            encoded(result["failure_reasons"]),
            result["completion_xt"],
            result["staff_min"],
            result["result_sha256"],
            stamp,
            key,
        ),
    )


def publish(db, job, result, stamp):
    payload, row = _state(db, job)
    if row["status"] != "running" or row["version"] != job.attempt + 1:
        raise Conflict("STALE_RUN", job.id)
    data = json.loads(row["inputs_json"])
    if (
        row["engine_version"] != ENGINE
        or checksum(data) != row["input_sha256"]
        or payload["data"] != {k: data[k] for k in ("conditions", "plan", "availability")}
        or not isinstance(result, dict)
        or result.get("input_sha256") != row["input_sha256"]
        or checksum({k: v for k, v in result.items() if k not in ("result_sha256", "input_sha256")})
        != result.get("result_sha256")
    ):
        raise Conflict("INVALID_PROJECTION", job.id)
    _success(db, row["id"], data, result, stamp, payload["submitted_ns"])
    _record(db, job, row, stamp, "succeeded")
    if payload.get("automatic_study") and not row["batch_id"]:
        from ..options.automatic import after_run

        after_run(db, row, stamp)


def failed(db, job, stamp):
    payload, row = _state(db, job)
    code = "ENGINE_UNAVAILABLE" if row["engine_version"] != ENGINE else "COMPUTATION_FAILED"
    db.execute(
        """UPDATE dt_run SET status='failed',error_code=?,version=version+1,
        elapsed_us=?,finished_at=? WHERE id=?""",
        (code, _elapsed(payload["submitted_ns"]), stamp, row["id"]),
    )
    _record(db, job, row, stamp, "failed")


def seed_run(
    db,
    generation,
    actor,
    now,
    baseline_id,
    objective_id,
    option_version_id,
    horizon_xt,
    *,
    case_id=None,
    changes=None,
):
    """Materialize only package-authored examples during an import transaction."""
    submitted = time.monotonic_ns()
    data = freeze(
        db,
        generation,
        dict(
            baseline_id=baseline_id,
            objective_id=objective_id,
            option_version_id=option_version_id,
            horizon_xt=iso(horizon_xt),
            case_id=case_id,
        ),
        changes=changes,
    )
    key = _insert(db, generation, actor, now, data)
    _success(db, key, data, simulate(data), now, submitted)
    return key
