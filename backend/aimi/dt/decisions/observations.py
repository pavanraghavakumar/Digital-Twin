"""Fictional, manually observed activity receipts for training packages without completion feeds."""

from uuid import uuid4

from aimi.core.db import audit
from aimi.core.http import Problem

from ..picture.common import checksum, instant, invalid, iso, sequence
from ..picture.ingest import CONTROL_SOURCE, CONTROL_TYPE, has_control_receipts, ingest
from .comparison import head, one
from .executions import _append_outcome

DOMAINS = {"EX-YARD-01": "land", "EX-LANTERN-01": "land", "EX-AIR-01": "air"}


def _attempt(db, g, execution_id, body, at):
    row = one(
        db,
        """SELECT x.*,e.clock_state,p.code,p.package_version
            FROM dt_execution x JOIN dt_exercise e ON e.id=x.exercise_id
            JOIN dt_package p ON p.id=e.package_id
            JOIN dt_exercise_scope s ON s.id=e.scope_id AND s.active_id=e.id AND s.code=p.code
            JOIN core_feed f ON f.exercise_id=e.id AND f.scenario_code=p.code AND f.state='paused'
            JOIN dt_decision d ON d.id=x.decision_id AND d.exercise_id=e.id AND d.primary_run_id=x.run_id
            JOIN dt_run r ON r.id=x.run_id AND r.exercise_id=e.id AND r.option_version_id=d.option_version_id
              AND r.package_id=p.id AND r.status='succeeded'
            WHERE x.id=? AND e.id=?""",
        execution_id,
        g,
    )
    if row["code"] not in DOMAINS or row["package_version"] != "1.1.0":
        raise Problem(409, "OBSERVATIONS_UNAVAILABLE", "Use the exercise's own recorded evidence workflow.")
    if row["clock_state"] != "paused":
        raise Problem(409, "CLOCK_ACTIVE", "Pause the exercise clock before recording observations.")
    if (
        row["state"] != "active"
        or row["decision_id"] != body.decision_id
        or row["run_id"] != body.run_id
        or head(db, g, at) != body.decision_id
        or db.execute("SELECT 1 FROM dt_outcome WHERE execution_id=?", (execution_id,)).fetchone()
    ):
        raise Problem(
            409, "STALE_EXECUTION", "Refresh and select the active attempt for the current decision."
        )
    if db.execute(
        "SELECT 1 FROM dt_run WHERE exercise_id=? AND status IN ('queued','running')", (g,)
    ).fetchone():
        raise Problem(409, "PENDING_WORK", "Wait for pending projections to finish.")
    codes = {
        r[0] for r in db.execute("SELECT activity_code FROM dt_run_activity WHERE run_id=?", (body.run_id,))
    }
    if len(body.observations) != len(codes) or {item.activity_code for item in body.observations} != codes:
        raise invalid("observations", "Supply exactly one observation per approved activity.")
    for index, item in enumerate(body.observations):
        field = f"observations.{index}.completed_xt"
        try:
            completed = instant(item.completed_xt)
        except ValueError as exc:
            raise invalid(field, str(exc)) from None
        if not row["started_xt"] <= completed <= at:
            raise invalid(
                field, "Completion must fall between the start of the attempt and the paused clock."
            )
        if "\x00" in item.summary:
            raise invalid(f"observations.{index}.summary", "Use plain text for the observation.")
    return row


def _register(db, g):
    source = db.execute(
        "SELECT id FROM dt_source WHERE exercise_id=? AND code=?", (g, CONTROL_SOURCE)
    ).fetchone()
    kind = db.execute(
        "SELECT id FROM dt_record_type WHERE exercise_id=? AND code=?", (g, CONTROL_TYPE)
    ).fetchone()
    if source or kind:
        if not (source and kind and has_control_receipts(db, g)):
            raise Problem(
                409,
                "SOURCE_CONFLICT",
                "An existing source or subject type uses the exercise-control identifier.",
            )
        return source[0], kind[0]
    source_id, type_id = str(uuid4()), str(uuid4())
    db.execute(
        "INSERT INTO dt_source VALUES(?,?,'staff',?,?)",
        (source_id, g, CONTROL_SOURCE, "Fictional exercise control · operator observations"),
    )
    db.execute(
        "INSERT INTO dt_record_type VALUES(?,?,?,?,'event',0,60)",
        (type_id, g, CONTROL_TYPE, "Exercise control receipt"),
    )
    return source_id, type_id


def record(db, scope, at, now, execution_id, body):
    """Use an atomic report import, never a fabricated feed batch or a change to the package."""
    g = scope.generation
    attempt = _attempt(db, g, execution_id, body, at)
    source, kind = _register(db, g)
    watermark = sequence(db, g)
    reports = []
    for item in body.observations:
        key = uuid4().hex
        ref = f"{CONTROL_SOURCE}:{key}"
        # A receipt is an out-of-scope event known at ingestion, never an asset or readiness input.
        db.execute(
            """INSERT INTO dt_entity(id,exercise_id,record_type_id,exercise_ref,name,domain,in_scope,
                event_xt,registered_source_id) VALUES(?,?,?,?,?,?,0,?,?)""",
            (
                str(uuid4()),
                g,
                kind,
                ref,
                f"Operator observation · {item.activity_code}",
                DOMAINS[attempt["code"]],
                at,
                source,
            ),
        )
        reports.append(
            dict(
                data_origin="synthetic",
                source=CONTROL_SOURCE,
                shared_ref=ref,
                external_ref=f"execution:{key}",
                observed_xt=iso(instant(item.completed_xt)),
                received_xt=iso(at),
                summary=item.summary,
                values={"status_note": f"{item.activity_code} · {item.staff_min} staff-minutes observed"},
            )
        )
    imported = ingest(db, g, reports, actor=scope.actor, now=now, receipt_xt=at)
    count = len(reports)
    # Prove every outcome binds to a new, resolved receipt of this import. Existing reports,
    # prepared updates and feed rows cannot satisfy this path, including after a restore.
    if (
        len(imported["accepted"]) != count
        or imported["unresolved"]
        or imported["rejected"]
        or imported["committed_seq"] != watermark + count
        or not db.execute(
            """SELECT 1 FROM core_import_batch WHERE id=? AND kind='dt_reports'
                 AND sha256=? AND imported_by=? AND imported_at=? AND accepted_count=? AND rejected_count=0""",
            (imported["import_id"], checksum(reports), scope.actor, now, count),
        ).fetchone()
    ):
        raise Problem(409, "INVALID_RECEIPT", "Unable to bind the exercise control reports to this import.")
    for i, (item, raw, saved) in enumerate(
        zip(body.observations, reports, imported["accepted"], strict=True), 1
    ):
        stamp = instant(item.completed_xt)
        report = one(
            db,
            """SELECT r.id,r.receipt_seq FROM dt_report r JOIN dt_entity e ON e.id=r.entity_id
               AND e.exercise_id=r.exercise_id AND e.registered_source_id=r.source_id
               AND e.exercise_ref=r.shared_ref AND e.record_type_id=?
               WHERE r.exercise_id=? AND r.id=? AND r.source_id=? AND r.external_ref=? AND r.shared_ref=?
                 AND r.receipt_seq=? AND r.observed_xt=? AND r.received_xt=? AND r.ingested_at=?
                 AND r.batch_id IS NULL AND r.package_update_id IS NULL AND r.withdraws_id IS NULL""",
            kind,
            g,
            saved["report_id"],
            source,
            raw["external_ref"],
            raw["shared_ref"],
            watermark + i,
            stamp,
            at,
            now,
        )
        _append_outcome(db, g, attempt, item.activity_code, stamp, item.staff_min, report)
    db.execute(
        "UPDATE dt_execution SET state='completed',finished_xt=? WHERE id=? AND exercise_id=?",
        (at, execution_id, g),
    )
    audit(
        db,
        actor=scope.actor,
        role=scope.role,
        scope_id=scope.scope_id,
        generation=g,
        exercise_xt=at,
        now=now,
        action="dt.observations.imported",
        object_type="import",
        object_id=imported["import_id"],
        correlation_id=scope.correlation_id,
        operation_id=scope.operation_id,
        new={"execution_id": execution_id, "first_receipt": watermark + 1, "last_receipt": watermark + count},
    )
    return {"execution_id": execution_id, "imported_count": count}
