"""Receipt-bounded recorded minus projected evidence and append-only reviewer actions."""

import json
from datetime import date
from uuid import uuid4

from aimi.core.http import Problem

from ..picture.common import invalid, iso, missing, receipt
from .comparison import decision, delta, one, stored
from .executions import MINUTE, attempts


def owners(db, g):
    return [
        dict(r)
        for r in db.execute(
            """SELECT DISTINCT u.id,u.username FROM dt_exercise e
        JOIN core_role_assignment a ON a.scope_id=e.scope_id AND a.revoked_at IS NULL
        JOIN core_user u ON u.id=a.user_id AND u.status='active' WHERE e.id=?
        AND a.role_code IN ('DT_VIEWER','DT_PLANNER','DT_REVIEWER','DT_DECISION_OWNER')
        ORDER BY u.username,u.id""",
            (g,),
        )
    ]


def notes(db, g, at, did=None):
    if did:
        one(db, "SELECT id FROM dt_decision WHERE id=? AND exercise_id=? AND decided_xt<=?", did, g, at)
    rows = db.execute(
        """SELECT n.*,u.username AS author,o.username AS owner_name,
        NOT EXISTS(SELECT 1 FROM dt_review_note k WHERE k.supersedes_id=n.id AND k.created_xt<=?
            AND k.exercise_id=n.exercise_id) AS current
        FROM dt_review_note n JOIN core_user u ON u.id=n.created_by LEFT JOIN core_user o ON o.id=n.owner_user_id
        WHERE n.exercise_id=? AND n.created_xt<=? AND (? IS NULL OR n.decision_id=?)
        ORDER BY n.created_xt DESC,n.rowid DESC""",
        (at, g, at, did, did),
    )
    return [
        dict(
            id=r["id"],
            kind=r["kind"],
            body=r["body"],
            decision_id=r["decision_id"],
            event_entity_id=r["event_entity_id"],
            owner_user_id=r["owner_user_id"],
            owner_name=r["owner_name"],
            created_xt=iso(r["created_xt"]),
            created_at=iso(r["created_at"]),
            created_by=r["author"],
            due_date=r["due_date"],
            supersedes_id=r["supersedes_id"],
            current=bool(r["current"]),
        )
        for r in rows
    ]


def add_note(db, scope, body, at, now):
    g = scope.generation
    if bool(body.decision_id) == bool(body.event_entity_id):
        raise invalid("decision_id", "Choose exactly one decision or event.")
    if body.decision_id:
        decision(db, g, body.decision_id, at)
    else:
        one(
            db,
            """SELECT e.id FROM dt_entity e JOIN dt_record_type t ON t.id=e.record_type_id
            WHERE e.id=? AND e.exercise_id=? AND t.kind='event' AND e.event_xt<=?""",
            body.event_entity_id,
            g,
            at,
        )
    if body.kind == "follow_up" and not (body.owner_user_id and body.due_date):
        raise invalid(
            "due_date" if body.owner_user_id else "owner_user_id",
            "A follow-up needs an assigned owner and due date.",
        )
    if body.owner_user_id and not any(o["id"] == body.owner_user_id for o in owners(db, g)):
        raise missing()
    if body.due_date:
        try:
            if date.fromisoformat(body.due_date).isoformat() != body.due_date:
                raise ValueError
        except ValueError:
            raise invalid("due_date", "Use a valid YYYY-MM-DD date.") from None
    if body.supersedes_id:
        prior = one(db, "SELECT * FROM dt_review_note WHERE exercise_id=? AND id=?", g, body.supersedes_id)
        if any(prior[k] != getattr(body, k) for k in ("decision_id", "event_entity_id", "kind")):
            raise invalid("supersedes_id", "Retain the original type and target when correcting a note.")
        if db.execute("SELECT 1 FROM dt_review_note WHERE supersedes_id=?", (prior["id"],)).fetchone():
            raise Problem(
                409, "VERSION_CONFLICT", "The note changed. Read the current version before correcting it."
            )
    key = str(uuid4())
    db.execute(
        """INSERT INTO dt_review_note(id,exercise_id,kind,body,decision_id,event_entity_id,owner_user_id,
          due_date,created_by,created_xt,created_at,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            key,
            g,
            body.kind,
            body.body,
            body.decision_id,
            body.event_entity_id,
            body.owner_user_id,
            body.due_date,
            scope.actor,
            at,
            now,
            body.supersedes_id,
        ),
    )
    receipt(db, g, "note", key, at)
    return notes(db, g, at)[0]


def outcome_rows(db, g, at, execution_id=None):
    return db.execute(
        """SELECT o.*,r.received_xt,r.observed_xt,r.external_ref,r.entity_id,r.summary,s.code AS source
        FROM dt_outcome o JOIN dt_execution x ON x.id=o.execution_id AND o.run_id=x.run_id AND x.exercise_id=o.exercise_id
        JOIN dt_report r ON r.id=o.source_report_id AND r.exercise_id=x.exercise_id AND r.receipt_seq=o.receipt_seq
        JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
        WHERE x.exercise_id=? AND r.received_xt<=? AND x.started_xt<=r.received_xt
          AND (o.completed_xt IS NULL OR (o.completed_xt>=x.started_xt AND o.completed_xt<=r.received_xt
               AND (x.finished_xt IS NULL OR o.completed_xt<=x.finished_xt)))
          AND (? IS NULL OR x.id=?) ORDER BY r.received_xt,r.receipt_seq""",
        (g, at, execution_id, execution_id),
    ).fetchall()


def source_data(entry):
    return dict(
        dict(entry),
        received_xt=iso(entry["received_xt"]),
        observed_xt=iso(entry["observed_xt"]),
        completed_xt=iso(entry["completed_xt"]),
        basis="recorded",
    )


def variance(end, actual, staff, charged):
    return dict(
        projected_finish_xt=iso(end),
        actual_finish_xt=iso(actual),
        delta_min=delta(actual, end, MINUTE),
        projected_staff_min=staff,
        actual_staff_min=charged,
        delta_staff_min=delta(charged, staff),
    )


def review(db, g, did, execution_id, at):
    item = decision(db, g, did, at)
    run = stored(db, g, item["primary_run_id"])
    conditions = json.loads(run["conditions_json"])
    available = attempts(db, g, did, at)
    execution = next((e for e in available if not execution_id or e["id"] == execution_id), None)
    if execution_id and not execution:
        # A valid attempt selected from a later view can be rewound to before it started.
        one(
            db,
            "SELECT id FROM dt_execution WHERE id=? AND decision_id=? AND exercise_id=?",
            execution_id,
            did,
            g,
        )
    outcomes = outcome_rows(db, g, at, execution["id"]) if execution else []
    current = {r["activity_code"]: r for r in outcomes}
    activities = []
    for planned in db.execute(
        """SELECT * FROM dt_run_activity WHERE run_id=? ORDER BY end_xt,activity_code""", (run["id"],)
    ):
        code = planned["activity_code"]
        o = current.get(code)
        entries = variance(
            planned["end_xt"],
            o["completed_xt"] if o else None,
            planned["staff_min"],
            o["staff_min"] if o else None,
        )
        activities.append(
            dict(
                **entries,
                activity_code=code,
                source_report_id=o["source_report_id"] if o else None,
                received_xt=iso(o["received_xt"]) if o else None,
                outcome_id=o["id"] if o else None,
                observation="Recorded" if o else "No outcome observed",
            )
        )
    required = conditions["completion"]
    delivered = all(code in current and current[code]["completed_xt"] is not None for code in required)
    finish = max(current[code]["completed_xt"] for code in required) if delivered and required else None
    charged = None
    if activities and all(a["actual_staff_min"] is not None for a in activities):
        charged = sum(a["actual_staff_min"] for a in activities)
    deadline = conditions["deadline_xt"]
    met = None
    if finish is not None and charged is not None:
        limit = conditions.get("max_staff_min")
        met = finish <= deadline and (limit is None or charged <= limit)
    # A quarantined outcome has no trustworthy attempt. Its source still needs a
    # matching, already received report in this generation before we disclose even a count.
    unlinked = db.execute(
        """SELECT count(*) FROM dt_migration_issue m JOIN dt_report r
        ON r.id=json_extract(m.raw_json,'$.source_report_id')
        AND r.receipt_seq=json_extract(m.raw_json,'$.receipt_seq')
        AND r.exercise_id=json_extract(m.raw_json,'$.exercise_id')
        WHERE m.source_key LIKE 'outcome/%' AND r.exercise_id=?
        AND json_extract(m.raw_json,'$.decision_id')=? AND r.received_xt<=?""",
        (g, did, at),
    ).fetchone()[0]
    return dict(
        **variance(run["completion_xt"], finish, run["staff_min"], charged),
        decision=item,
        execution=execution,
        at=iso(at),
        deadline_xt=iso(deadline),
        remaining_min=delta(deadline, finish, MINUTE),
        objective_met=met,
        activities=activities,
        notes=notes(db, g, at, did),
        unlinked_count=unlinked,
        sources=[source_data(r) for r in outcomes],
    )
