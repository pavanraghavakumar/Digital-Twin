"""Recorded source evidence and the independent chain of planner interpretations."""

import json
from uuid import uuid4

from aimi.core.db import Conflict

from .common import FIELDS, invalid, iso, missing, receipt
from .ingest import validate_value
from .profiles import PREFIX, unpack
from .records import _point


def reports(db, generation, *, association=None, report_id=None, area_id=None, profile_cutoff=None):
    rows = db.execute(
        """SELECT r.id,r.entity_id,x.domain,r.external_ref,r.shared_ref,r.association,r.association_reason,
        r.observed_xt,r.received_xt,r.summary,r.receipt_seq,r.source_event_key,r.payload_digest,r.withdraws_id,
        s.code AS source,p.area_id,p.location_id,p.report_id,p.x_m,p.y_m,p.z_m,p.orientation_json,p.motion_state,
        (SELECT json_group_object(v.field_code,v.value) FROM dt_report_value v WHERE v.report_id=r.id) AS fields
        FROM dt_report r JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
        LEFT JOIN dt_entity x ON x.id=r.entity_id AND x.exercise_id=r.exercise_id
        LEFT JOIN dt_position p ON p.report_id=r.id AND p.exercise_id=r.exercise_id
        WHERE r.exercise_id=:generation AND (:association IS NULL OR r.association=:association)
          AND (:id IS NULL OR r.id=:id) AND (:area IS NULL OR coalesce(p.area_id,'unspecified')=:area)
          AND (:cutoff IS NULL OR (r.received_xt<=:cutoff
               AND r.source_event_key=:prefix || s.code || '/' || r.external_ref))
        ORDER BY r.receipt_seq DESC""",
        dict(
            generation=generation,
            association=association,
            id=report_id,
            area=area_id,
            cutoff=profile_cutoff,
            prefix=PREFIX,
        ),
    )
    result = []
    for row in rows:
        item = {
            k: row[k]
            for k in (
                "id",
                "entity_id",
                "domain",
                "external_ref",
                "shared_ref",
                "association",
                "association_reason",
                "summary",
                "receipt_seq",
                "source_event_key",
                "payload_digest",
                "withdraws_id",
                "source",
                "area_id",
                "location_id",
            )
        }
        item.update(
            observed_xt=iso(row["observed_xt"]),
            received_xt=iso(row["received_xt"]),
            values=json.loads(row["fields"]),
            position=_point(row) if row["report_id"] else None,
            basis="recorded",
            data_origin="synthetic",
        )
        profile = unpack(item)
        if profile:
            item["profile"] = profile
            item["summary"] = (
                item["values"].get("status_note") or profile["profile"].replace("_", " ").title()
            )
        result.append(item)
    return result


def evidence(db, generation, entity_id=None):
    rows = db.execute(
        """SELECT r.id AS report_id,r.entity_id,r.external_ref,s.code AS source,
        r.observed_xt,r.received_xt,v.field_code,v.value,f.report_id IS NOT NULL AS winner,
        w.id AS withdrawn_by FROM dt_report r JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
        JOIN dt_report_value v ON v.report_id=r.id
        LEFT JOIN dt_entity_field f ON f.report_id=r.id AND f.entity_id=r.entity_id AND f.field_code=v.field_code
        LEFT JOIN dt_report w ON w.withdraws_id=r.id AND w.exercise_id=r.exercise_id
        WHERE r.exercise_id=? AND r.entity_id IS NOT NULL AND (? IS NULL OR r.entity_id=?)
        ORDER BY r.receipt_seq DESC,v.field_code""",
        (generation, entity_id, entity_id),
    )
    return [
        dict(
            dict(r),
            unit=FIELDS.get(r["field_code"]),
            winner=bool(r["winner"]),
            observed_xt=iso(r["observed_xt"]),
            received_xt=iso(r["received_xt"]),
            basis="recorded",
        )
        for r in rows
    ]


def assumptions(db, generation, entity_id=None):
    rows = db.execute(
        """SELECT a.*,NOT EXISTS(SELECT 1 FROM dt_assumption b WHERE b.supersedes_id=a.id) AS current
       FROM dt_assumption a JOIN dt_entity e ON e.id=a.entity_id WHERE e.exercise_id=?
       AND (? IS NULL OR a.entity_id=?) ORDER BY a.rowid DESC""",
        (generation, entity_id, entity_id),
    )
    return [
        dict(
            dict(r),
            adopted_xt=iso(r["adopted_xt"]),
            adopted_at=iso(r["adopted_at"]),
            current=bool(r["current"]),
            actor_role_code="DT_PLANNER",
            basis="assumed",
        )
        for r in rows
    ]


def conflicts(db, generation, entity_id=None, status="open"):
    rows = db.execute(
        """SELECT c.* FROM dt_conflict c JOIN dt_entity e ON e.id=c.entity_id
         WHERE e.exercise_id=? AND (? IS NULL OR e.id=?) AND (?='all' OR (c.closed_xt IS NULL)=(?='open'))
         ORDER BY c.rowid DESC""",
        (generation, entity_id, entity_id, status, status),
    ).fetchall()
    if not rows:
        return []
    source = evidence(db, generation, entity_id)
    output = []
    for c in rows:
        links = {
            r[0]
            for r in db.execute("SELECT report_id FROM dt_conflict_report WHERE conflict_id=?", (c["id"],))
        }
        items = [r for r in source if r["report_id"] in links and r["field_code"] == c["field_code"]]
        output.append(
            dict(dict(c), opened_xt=iso(c["opened_xt"]), closed_xt=iso(c["closed_xt"]), evidence=items)
        )
    return output


def history(db, generation, entity_id):
    initial = db.execute(
        """SELECT a.code,x.exercise_ref,x.name,x.original_position_json,l.x_m,l.y_m,l.z_m FROM dt_entity x
      LEFT JOIN dt_area a ON a.id=x.registered_area_id AND a.exercise_id=x.exercise_id
      LEFT JOIN dt_location l ON l.id=x.registered_location_id AND l.area_id=a.id
      WHERE x.exercise_id=? AND x.id=?""",
        (generation, entity_id),
    ).fetchone()
    if not initial:
        return []
    area = initial["code"]
    raw = json.loads(initial["original_position_json"] or "{}")
    previous = [raw.get(name, initial[name]) for name in ("x_m", "y_m", "z_m")]
    if None in previous:
        previous = None
    rows = db.execute(
        """SELECT h.*,s.code AS source,p.x_m,p.y_m,p.z_m,r.receipt_seq,a.code AS point_area
        FROM dt_state_change h JOIN dt_report r ON r.id=h.cause_report_id
        AND r.exercise_id=h.exercise_id AND r.entity_id=h.entity_id
        JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
        LEFT JOIN dt_position p ON p.report_id=r.id AND p.exercise_id=r.exercise_id
        LEFT JOIN dt_area a ON a.id=p.area_id AND a.exercise_id=r.exercise_id
        WHERE h.exercise_id=? AND h.entity_id=? ORDER BY r.receipt_seq,h.field_code""",
        (generation, entity_id),
    )
    items = []
    for r in rows:
        item = dict(r)
        point_area = item.pop("point_area")
        replacement = [item.pop(name) for name in ("x_m", "y_m", "z_m")]
        seq = item.pop("receipt_seq")
        if None in replacement:
            replacement = None
        item.update(
            exercise_ref=initial["exercise_ref"],
            name=initial["name"],
            applied_to_current=bool(r["applied_to_current"]),
            observed_xt=iso(r["observed_xt"]),
            received_xt=iso(r["received_xt"]),
        )
        if r["field_code"] == "area":
            item["old_value"] = r["old_value"] or area
            item["previous_point_m"] = previous
            action = "retained" if previous else "absent"
            if r["applied_to_current"]:
                if replacement is not None:
                    action = "replaced"
                    previous = replacement
                elif area != r["new_value"] and previous:
                    action = "cleared"
                    previous = None
                area = r["new_value"]
            item["position_action"] = action
            item["replacement_point_m"] = replacement if action == "replaced" else None
        elif r["field_code"] == "location" and r["applied_to_current"]:
            # A late fix might win the location field but immediately lose
            # eligibility against the current area in the same receipt.
            if replacement is not None and point_area != area:
                item["applied_to_current"] = False
            else:
                previous = replacement
        items.append((seq, item))
    return [item for _, item in sorted(items, key=lambda pair: -pair[0])]


def assume(db, scope, entity_id, body, at, now):
    entity = db.execute(
        """SELECT t.tracks_availability FROM dt_entity e JOIN dt_record_type t ON t.id=e.record_type_id
        WHERE e.id=? AND e.exercise_id=?""",
        (entity_id, scope.generation),
    ).fetchone()
    if not entity:
        raise missing()
    code = body["field_code"]
    if code == "availability" and not entity[0]:
        raise invalid("field_code", "This record does not track availability.")
    try:
        validate_value(db, scope.generation, code, body["value"])
    except ValueError as exc:
        raise invalid("value", str(exc)) from None
    prior = db.execute(
        """SELECT a.id FROM dt_assumption a WHERE a.entity_id=? AND a.field_code=?
       AND NOT EXISTS(SELECT 1 FROM dt_assumption n WHERE n.supersedes_id=a.id)""",
        (entity_id, code),
    ).fetchone()
    if (prior[0] if prior else None) != body.get("supersedes_id"):
        raise Conflict("ASSUMPTION_CHANGED", scope.correlation_id)
    conflict = body.get("conflict_id")
    if (
        conflict
        and not db.execute(
            """SELECT 1 FROM dt_conflict WHERE id=? AND entity_id=?
                        AND field_code=? AND closed_xt IS NULL""",
            (conflict, entity_id, code),
        ).fetchone()
    ):
        raise missing()
    key = str(uuid4())
    db.execute(
        "INSERT INTO dt_assumption VALUES (?,?,?,?,?,?,?,?,?,?)",
        (
            key,
            entity_id,
            code,
            conflict,
            body["value"],
            body["reason"],
            scope.actor,
            at,
            now,
            body.get("supersedes_id"),
        ),
    )
    receipt(db, scope.generation, "assumption", key, at)
    return assumptions(db, scope.generation, entity_id)[0]
