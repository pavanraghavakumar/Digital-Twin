"""Freeze only sealed, scoped availability evidence. Read results without re-running a model."""

import json

from aimi.core.db import Conflict
from aimi.core.http import Problem

from ..access import missing
from ..picture.baseline import baseline
from ..picture.common import checksum, instant, iso
from . import model, review
from .models import ContentionStep


def _error(code):
    messages = {
        "MODEL_UNAVAILABLE": "The exact local model is missing or failed integrity checks. Restore the pinned package.",
        "MODEL_INPUT_UNAVAILABLE": "The sealed input observations are missing or inconsistent. Restore the original evidence.",
        "MODEL_RESULT_UNAVAILABLE": "The original trace is unavailable or failed integrity checks.",
        "MODEL_NOT_READY": "A successful completed run is required to view a trace.",
    }
    return Problem(409, code, messages[code])


def _exercise(db, g):
    row = db.execute(
        """SELECT e.id,e.package_id,e.clock_xt,e.status,p.sha256 FROM dt_exercise e
        JOIN dt_exercise_scope s ON e.id=s.active_id AND s.id=e.scope_id
        JOIN dt_package p ON e.package_id=p.id AND p.data_origin='synthetic'
        WHERE e.id=? AND p.code!='EX-LANTERN-01'""",
        (g,),
    ).fetchone()
    if not row:
        missing()
    return row


def catalogue(db, g):
    _exercise(db, g)
    try:
        active = model.load().metadata()
    except model.ModelUnavailable:
        active = None
    return dict(
        model=active,
        issue=None if active else "The active local model is unavailable. Restore its verified package.",
        historical_review=review.load_summary(active),
    )


def history(db, g):
    _exercise(db, g)
    return db.execute(
        """SELECT id,baseline_id,model_version,model_sha256,engine_version,input_sha256,
        result_sha256,status,error_code,version,created_at,finished_at
        FROM dt_adversary_run WHERE exercise_id=? ORDER BY created_at DESC,rowid DESC""",
        (g,),
    )


def get(db, g, rid):
    _exercise(db, g)
    row = db.execute("SELECT * FROM dt_adversary_run WHERE exercise_id=? AND id=?", (g, rid)).fetchone()
    if not row:
        missing()
    return row


def summary(row):
    return dict(
        **{
            key: row[key]
            for key in (
                "id",
                "baseline_id",
                "model_version",
                "model_sha256",
                "engine_version",
                "input_sha256",
                "result_sha256",
                "status",
                "error_code",
                "version",
            )
        },
        validation_status="Unvalidated",
        created_at=iso(row["created_at"]),
        finished_at=iso(row["finished_at"]),
    )


def _require(value):
    if not value:
        raise _error("MODEL_INPUT_UNAVAILABLE")


def freeze(db, g, bid, config, package):
    """Check the baseline seal and original receipt rows. Assumptions never become observations."""
    exercise = _exercise(db, g)
    if not db.execute("SELECT 1 FROM dt_baseline WHERE exercise_id=? AND id=?", (g, bid)).fetchone():
        missing()
    try:
        snap = baseline(db, g, bid)
    except (Problem, ValueError, KeyError, IndexError, TypeError) as exc:
        raise _error("MODEL_INPUT_UNAVAILABLE") from exc
    at = instant(snap["baseline_xt"])
    seal = db.execute(
        """SELECT seq FROM dt_receipt_order WHERE exercise_id=? AND kind='baseline'
        AND object_id=?""",
        (g, bid),
    ).fetchone()
    _require(seal and at <= exercise["clock_xt"] and snap["package_id"] == exercise["package_id"])
    rows = db.execute(
        """SELECT f.observed_xt,f.received_xt,f.reported_value,
        json_extract(f.evidence_json,'$.winner_id') AS winner,
        json_extract(f.evidence_json,'$.conflict') IS NOT NULL AS conflict,
        e.exercise_ref,t.reporting_interval_min,r.receipt_seq,r.data_origin,r.observed_xt AS source_xt,
        r.received_xt AS receipt_xt,v.value AS original_value
        FROM dt_baseline_field f JOIN dt_entity e ON e.id=f.entity_id AND e.exercise_id=?
        JOIN dt_record_type t ON t.id=e.record_type_id AND t.exercise_id=e.exercise_id AND t.tracks_availability=1
        LEFT JOIN dt_report r ON r.id=json_extract(f.evidence_json,'$.winner_id')
             AND r.exercise_id=e.exercise_id AND r.entity_id=e.id
        LEFT JOIN dt_report_value v ON v.report_id=r.id AND v.field_code=f.field_code
        WHERE f.baseline_id=? AND f.field_code='availability' ORDER BY e.exercise_ref""",
        (g, bid),
    ).fetchall()
    _require(
        len(rows) == sum(any(f["field_code"] == "availability" for f in r["fields"]) for r in snap["records"])
    )
    observations = []
    for row in rows:
        observed = row["observed_xt"]
        if row["winner"] is None:
            _require(observed is None and row["received_xt"] is None and row["reported_value"] is None)
        else:
            _require(
                row["data_origin"] == "synthetic"
                and row["original_value"] == row["reported_value"]
                and observed is not None
                and observed == row["source_xt"]
                and row["receipt_xt"] == row["received_xt"]
                and observed <= row["received_xt"] <= at
                and row["receipt_seq"] < seal[0]
            )
        observations.append(
            dict(
                exercise_ref=row["exercise_ref"],
                availability=row["reported_value"] or "unknown",
                observed_xt=observed,
                received_xt=row["received_xt"],
                receipt_seq=row["receipt_seq"],
                expires_xt=None
                if observed is None
                else observed + row["reporting_interval_min"] * model.MINUTE,
                conflicting=bool(row["conflict"]),
                basis="recorded",
            )
        )
    frozen = dict(
        data_origin="synthetic",
        baseline_xt=at,
        baseline_sha256=snap["content_sha256"],
        package_sha256=exercise["sha256"],
        model=package.metadata(),
        config=config,
        observations=observations,
    )
    try:
        model.read_snapshot(frozen)
    except model.ModelUnavailable as exc:
        raise _error("MODEL_UNAVAILABLE") from exc
    except ValueError as exc:
        raise _error("MODEL_INPUT_UNAVAILABLE") from exc
    return frozen


def checked(db, row):
    try:
        package = model.load(row["model_version"])
        if row["model_sha256"] != package.model_sha256 or row["engine_version"] != model.ENGINE:
            raise model.ModelUnavailable()
    except model.ModelUnavailable as exc:
        raise _error("MODEL_UNAVAILABLE") from exc
    try:
        data = json.loads(row["inputs_json"])
        _require(checksum(data) == row["input_sha256"])
        current = freeze(db, row["exercise_id"], row["baseline_id"], data["config"], package)
        _require(checksum(current) == row["input_sha256"])
    except (KeyError, ValueError, TypeError) as exc:
        raise _error("MODEL_INPUT_UNAVAILABLE") from exc
    return data


def create(db, s, now, values):
    from .jobs import enqueue_run

    try:
        package = model.load()
    except model.ModelUnavailable as exc:
        raise _error("MODEL_UNAVAILABLE") from exc
    if (package.model_version, package.model_sha256) != (values["model_version"], values["model_sha256"]):
        raise _error("MODEL_UNAVAILABLE")
    bid = values["baseline_id"]
    data = freeze(db, s.generation, bid, values["config"], package)
    key = enqueue_run(db, s, now, bid, data)
    return summary(get(db, s.generation, key))


def repeat(db, s, now, rid):
    from .jobs import enqueue_run

    original = get(db, s.generation, rid)
    if original["status"] not in ("succeeded", "failed", "cancelled"):
        raise Conflict("RUN_NOT_FINAL", s.correlation_id)
    data = checked(db, original)
    key = enqueue_run(db, s, now, original["baseline_id"], data)
    return summary(get(db, s.generation, key))


def cancel(db, s, now, rid, version):
    row = get(db, s.generation, rid)
    if row["version"] != version or row["status"] not in ("queued", "running"):
        raise Conflict("VERSION_CONFLICT", s.correlation_id, row["version"])
    revoked = db.execute(
        """UPDATE core_task SET status='failed',error='CANCELLED',version=version+1,
        finished_at=?,lease_token=NULL,lease_until_at=NULL WHERE kind='dt.adversary' AND exercise_id=?
        AND dedupe_key=? AND status IN ('queued','running')""",
        (now, s.generation, "adversary:" + rid),
    )
    if revoked.rowcount != 1:
        raise Conflict("STALE_RUN", s.correlation_id)
    db.execute(
        """UPDATE dt_adversary_run SET status='cancelled',error_code='CANCELLED',
        finished_at=?,version=version+1 WHERE id=?""",
        (now, rid),
    )
    return summary(get(db, s.generation, rid))


def verify_trace(data, trace, digest):
    if (
        not isinstance(trace, list)
        or len(trace) != data["config"]["duration_min"]
        or checksum(trace) != digest
    ):
        raise _error("MODEL_RESULT_UNAVAILABLE")
    from bisect import bisect_left

    try:
        tree = model.load(data["model"]["model_version"])
    except model.ModelUnavailable as exc:
        raise _error("MODEL_UNAVAILABLE") from exc
    # Independently verify the worker's chosen branch against the original facts.
    # A consistent hash alone cannot catch an incorrectly computed trace.
    expiry = sorted(
        item["expires_xt"]
        for item in data["observations"]
        if item["availability"] == "known_available"
        and not item["conflicting"]
        and item["expires_xt"] is not None
    )
    waiting = data["config"]["waiting"]
    for i, row in enumerate(trace):
        stamp = data["baseline_xt"] + i * model.MINUTE
        capacity = len(expiry) - bisect_left(expiry, stamp)
        branch = model.choose(tree, waiting, capacity)
        try:
            entry = ContentionStep.model_validate(row)
        except ValueError as exc:
            raise _error("MODEL_RESULT_UNAVAILABLE") from exc
        if (
            entry.instant_xt != iso(stamp)
            or entry.available != capacity
            or entry.action != branch.action
            or entry.reason != branch.reason
            or entry.served != {"idle": 0, "wait": 0, "submit_one": 1, "submit_pair": 2}[branch.action]
            or entry.excluded < 0
            or not 0 <= entry.served <= min(entry.available, waiting)
            or entry.waiting != waiting
            or entry.remaining != waiting - entry.served
            or entry.available + entry.excluded != len(data["observations"])
        ):
            raise _error("MODEL_RESULT_UNAVAILABLE")
        waiting = entry.remaining + data["config"]["arrivals_per_minute"]


def result(db, g, rid):
    row = get(db, g, rid)
    if row["status"] != "succeeded":
        raise _error("MODEL_NOT_READY")
    data = checked(db, row)
    trace = json.loads(row["trace_json"])
    verify_trace(data, trace, row["result_sha256"])
    observations = [
        {k: iso(v) if k.endswith("_xt") else v for k, v in item.items()} for item in data["observations"]
    ]
    return dict(
        **summary(row),
        model=data["model"],
        baseline_xt=iso(data["baseline_xt"]),
        baseline_sha256=data["baseline_sha256"],
        config=data["config"],
        observations=observations,
        trace=trace,
        recorded_outcome=None,
    )
