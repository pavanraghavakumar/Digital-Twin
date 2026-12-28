"""Capture every material field and its evidence before sealing a named baseline."""

import json
from collections import defaultdict
from uuid import uuid4

from aimi.core.db import Conflict

from .common import checksum, encoded, instant, invalid, iso, missing, receipt, sequence
from .evidence import assumptions, conflicts, evidence
from .projection import check_projections
from .records import get_records


def _header(row):
    return dict(
        id=row["id"],
        name=row["name"],
        package_id=row["package_id"],
        baseline_xt=iso(row["baseline_xt"]),
        created_by=row["created_by"],
        created_at=iso(row["created_at"]),
        content_sha256=row["content_sha256"],
        gaps=json.loads(row["evidence_gaps_json"]),
    )


def baselines(db, generation):
    return [
        _header(r)
        for r in db.execute(
            "SELECT * FROM dt_baseline WHERE exercise_id=? ORDER BY rowid DESC", (generation,)
        )
    ]


def _snapshot(db, generation, at, selected, business=None):
    records = [r for r in get_records(db, generation, at) if r["in_scope"]]
    count = db.execute(
        "SELECT count(*) FROM dt_entity WHERE exercise_id=? AND in_scope=1", (generation,)
    ).fetchone()[0]
    if not records or len(records) != count or check_projections(db, generation):
        raise invalid("records", "Refresh the complete picture before saving a baseline.")
    interpretations = assumptions(db, generation)
    current = {a["id"] for a in interpretations if a["current"]}
    if len(selected) != len(set(selected)) or not set(selected) <= current:
        raise invalid("assumption_ids", "Choose distinct current assumptions in this exercise.")
    by_field = defaultdict(list)
    for item in interpretations:
        by_field[item["entity_id"], item["field_code"]].append(item)
    support = defaultdict(list)
    for item in evidence(db, generation):
        support[item["entity_id"], item["field_code"]].append(item)
    issues = {(r["entity_id"], r["field_code"]): r for r in conflicts(db, generation)}
    children = []
    material = []
    gaps = []
    applied = set()
    business = business or {}
    mapped = set()
    for row in records:
        entity = row["id"]
        if row["position"] is None:
            gaps.append(
                {"entity_id": entity, "exercise_ref": row["exercise_ref"], "kind": "unspecified_location"}
            )
        for flag in (["conflict"] if row["has_conflict"] else []) + (
            [row["freshness"]] if row["freshness"] != "current" else []
        ):
            gaps.append({"entity_id": entity, "exercise_ref": row["exercise_ref"], "kind": flag})
        availability_id = None
        decision = row["decision_availability"]
        placement = {
            k: row[k]
            for k in (
                "exercise_ref",
                "name",
                "location_id",
                "location_name",
                "area_name",
                "area_code",
                "position",
                "record_type",
                "domain",
                "kind",
                "received_xt",
            )
        }
        for field in row["fields"]:
            code = field["field_code"]
            key = entity, code
            choices = by_field[key]
            chosen = next((a for a in choices if a["id"] in selected), None)
            adopted = chosen["id"] if chosen else None
            effective = chosen["value"] if chosen else field["value"]
            live = business.get(row["exercise_ref"]) if code == "availability" else None
            if live:
                if chosen:
                    raise invalid(
                        "business_inputs", "Choose a working assumption or live availability, not both."
                    )
                decision = effective = live["availability"]
                mapped.add(row["exercise_ref"])
            if adopted:
                applied.add(adopted)
                if code == "availability":
                    availability_id = adopted
                    decision = effective
            captured = {
                "reports": support[key],
                "conflict": issues.get(key),
                "assumptions": choices,
                "winner_id": field["report_id"],
                "placement": placement,
                "committed_seq": sequence(db, generation),
            }
            if live:
                captured["business_availability"] = live
            material.append(
                (
                    entity,
                    code,
                    field["value"],
                    effective,
                    instant(field["observed_xt"]) if field["observed_xt"] else None,
                    instant(field["received_xt"]) if field["received_xt"] else None,
                    field["freshness"],
                    encoded(captured),
                    adopted,
                    encoded([a["id"] for a in choices if a["id"] != adopted]),
                )
            )
        children.append(
            (
                entity,
                row["area_id"],
                row["availability"],
                row["freshness"],
                instant(row["observed_xt"]) if row["observed_xt"] else None,
                row["source_report_id"],
                int(row["has_conflict"]),
                availability_id,
                decision,
            )
        )
    if applied != set(selected):
        raise invalid("assumption_ids", "A selected assumption is outside the baseline.")
    if mapped != set(business):
        raise invalid("business_inputs", "A mapped field is outside the baseline.")
    return sorted(children), sorted(material), gaps


def _digest(db, generation, package, at, children, fields, gaps):
    """Hash semantic identities. Archive restore regenerates all operational UUIDs.

    The immutable register and receipt order survive a restore. Conflict ordinals
    are per subject and field so subsequent disagreements cannot renumber them.
    """
    stable = dict(
        db.execute(
            """
        SELECT id,'entity:'||exercise_ref FROM dt_entity WHERE exercise_id=:g
        UNION ALL SELECT id,'area:'||code FROM dt_area WHERE exercise_id=:g
        UNION ALL SELECT l.id,'location:'||json_array(a.code,l.code)
           FROM dt_location l JOIN dt_area a ON a.id=l.area_id WHERE a.exercise_id=:g
        UNION ALL SELECT object_id,kind||':'||seq FROM dt_receipt_order
           WHERE exercise_id=:g AND kind IN ('report','assumption')
        UNION ALL SELECT c.id,'conflict:'||json_array(e.exercise_ref,c.field_code,
                row_number() OVER(PARTITION BY e.id,c.field_code ORDER BY c.rowid))
           FROM dt_conflict c JOIN dt_entity e ON e.id=c.entity_id WHERE e.exercise_id=:g
        """,
            {"g": generation},
        )
    )

    def canonical(obj):
        if isinstance(obj, dict):
            return {key: canonical(value) for key, value in obj.items()}
        if isinstance(obj, (list, tuple)):
            return [canonical(value) for value in obj]
        return stable.get(obj, obj)

    rows = sorted(canonical(children))
    material = sorted(canonical([(*f[:7], json.loads(f[7]), f[8], json.loads(f[9])) for f in fields]))
    return checksum(
        {"package": package, "instant": at, "records": rows, "fields": material, "gaps": canonical(gaps)}
    )


def capture(db, scope, body, at, now, *, request=None):
    generation = scope.generation
    if body.get("committed_seq") is not None and body["committed_seq"] != sequence(db, generation):
        raise Conflict("PICTURE_CHANGED", scope.correlation_id)
    if db.execute(
        "SELECT 1 FROM dt_baseline WHERE exercise_id=? AND name=?", (generation, body["name"])
    ).fetchone():
        raise invalid("name", "Choose an unused baseline name.")
    package = db.execute("SELECT package_id FROM dt_exercise WHERE id=?", (generation,)).fetchone()[0]
    business = {}
    if body.get("business_inputs"):
        from ..information.mappings import selections

        if body.get("committed_seq") is None or request is None:
            raise invalid(
                "committed_seq", "Review the current exercise picture before adopting availability."
            )
        business = selections(db, request, scope, body["business_inputs"])
    children, fields, gaps = _snapshot(db, generation, at, body["assumption_ids"], business)
    identity = str(uuid4())
    digest = _digest(db, generation, package, at, children, fields, gaps)
    db.execute(
        "INSERT INTO dt_baseline VALUES(?,?,?,?,?,?,?,?,?)",
        (identity, generation, package, body["name"], at, encoded(gaps), digest, scope.actor, now),
    )
    db.executemany(
        "INSERT INTO dt_baseline_record VALUES(?,?,?,?,?,?,?,?,?,?)", [(identity, *r) for r in children]
    )
    db.executemany(
        "INSERT INTO dt_baseline_field VALUES(?,?,?,?,?,?,?,?,?,?,?)", [(identity, *r) for r in fields]
    )
    receipt(db, generation, "baseline", identity, at)
    return baseline(db, generation, identity)


def baseline(db, generation, bid):
    row = db.execute(
        """SELECT * FROM dt_baseline WHERE exercise_id=? AND id=?""", (generation, bid)
    ).fetchone()
    if not row:
        raise missing()
    header = _header(row)
    children = db.execute(
        "SELECT * FROM dt_baseline_record WHERE baseline_id=? ORDER BY entity_id", (bid,)
    ).fetchall()
    fields = db.execute(
        """SELECT * FROM dt_baseline_field WHERE baseline_id=? ORDER BY entity_id,field_code""", (bid,)
    ).fetchall()
    digest = _digest(
        db,
        generation,
        row["package_id"],
        row["baseline_xt"],
        [r[1:] for r in children],
        [r[1:] for r in fields],
        header["gaps"],
    )
    if digest != row["content_sha256"]:
        raise invalid(
            "baseline", "The sealed baseline no longer matches its captured evidence.", "BASELINE_INTEGRITY"
        )
    grouped = defaultdict(list)
    for field in fields:
        item = dict(field)
        item["observed_xt"] = iso(item["observed_xt"])
        item["received_xt"] = iso(item["received_xt"])
        item["evidence"] = json.loads(item.pop("evidence_json"))
        item["excluded_ids"] = json.loads(item.pop("excluded_ids_json"))
        grouped[item["entity_id"]].append(item)
    records = []
    for child in children:
        material = grouped[child["entity_id"]]
        records.append(
            dict(
                dict(child),
                **material[0]["evidence"]["placement"],
                fields=material,
                observed_xt=iso(child["observed_xt"]),
                has_conflict=bool(child["has_conflict"]),
            )
        )
    return {**header, "records": records}
