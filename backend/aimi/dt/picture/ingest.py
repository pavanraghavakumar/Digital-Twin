"""One parser for package, feed, update and ordinary synthetic evidence."""

import json
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, StringConstraints, ValidationError, model_validator

from aimi.core.http import Strict

from .common import AVAILABILITY, FIELDS, checksum, encoded, instant, invalid, receipt, sequence
from .profiles import PREFIX, normalise
from .projection import project

Code = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.:-]+$")]
Coordinate = Annotated[float, Field(ge=-10_000_000, le=10_000_000)]
CONTROL_SOURCE = "EX-CONTROL"
CONTROL_TYPE = "exercise_control_receipt"


def has_control_receipts(db, generation):
    # Reserve the identity only after an operator publication. Historical packages
    # can have a similarly named ordinary source without acquiring this restriction.
    return (
        db.execute(
            """SELECT 1 FROM dt_source s JOIN dt_report r ON r.source_id=s.id AND r.exercise_id=s.exercise_id
           JOIN dt_outcome o ON o.source_report_id=r.id AND o.exercise_id=s.exercise_id
           JOIN dt_entity e ON e.id=r.entity_id AND e.registered_source_id=s.id
           JOIN dt_record_type t ON t.id=e.record_type_id AND t.exercise_id=s.exercise_id
           WHERE s.exercise_id=? AND s.code=? AND t.code=? AND r.package_update_id IS NULL
             AND r.batch_id IS NULL LIMIT 1""",
            (generation, CONTROL_SOURCE, CONTROL_TYPE),
        ).fetchone()
        is not None
    )


class Orientation(Strict):
    yaw: float = Field(ge=0, lt=360)
    pitch: float = Field(ge=-90, le=90)
    roll: float = Field(ge=-180, le=180)


class Position(Strict):
    area: Code
    location: Code | None = None
    x_m: Coordinate | None = None
    y_m: Coordinate | None = None
    z_m: Coordinate | None = None
    orientation: Orientation
    motion_state: Code
    unit: Literal["m"] = "m"

    @model_validator(mode="after")
    def named_or_explicit(self):
        coords = (self.x_m, self.y_m, self.z_m)
        if (self.location is None and None in coords) or (
            self.location is not None and any(v is not None for v in coords)
        ):
            raise ValueError("Use one named location or three coordinates in metres.")
        return self


class Incoming(Strict):
    data_origin: Literal["synthetic"]
    source: Code
    external_ref: Code
    shared_ref: str | None = Field(default=None, max_length=128)
    observed_xt: str
    received_xt: str | None = None
    summary: str | None = Field(default=None, max_length=1000)
    values: dict[str, str] = Field(default_factory=dict)
    units: dict[str, str] = Field(default_factory=dict)
    position: Position | None = None
    withdraws_id: Code | None = None


def _one(db, query, args, message):
    item = db.execute(query, args).fetchone()
    if not item:
        raise ValueError(message)
    return item


def validate_value(db, generation, code, value):
    if code not in FIELDS or not isinstance(value, str) or not value.strip() or len(value) > 1000:
        raise ValueError("Invalid material field or value.")
    if code == "availability" and value not in AVAILABILITY:
        raise ValueError("Choose a supported availability.")
    definition = _one(
        db, "SELECT allowed_values_json FROM dt_field_def WHERE code=?", (code,), "Unknown field."
    )
    if definition[0] and value not in json.loads(definition[0]):
        raise ValueError("Value is outside the allowed list.")
    if code == "area":
        _one(
            db, "SELECT id FROM dt_area WHERE exercise_id=? AND code=?", (generation, value), "Unknown area."
        )
    if code == "location":
        _one(
            db,
            """SELECT l.id FROM dt_location l JOIN dt_area a ON a.id=l.area_id
            WHERE a.exercise_id=? AND l.code=?""",
            (generation, value),
            "Unknown location.",
        )


def _position(db, generation, entity, body, values):
    fix = body.position
    if not fix and "location" not in values:
        return None
    if not entity:
        raise ValueError("A position needs a registered actor.")
    area_code = fix.area if fix else values.get("area")
    if not area_code or ("area" in values and values["area"] != area_code):
        raise ValueError("A position must match its report area.")
    area = _one(
        db, "SELECT id FROM dt_area WHERE exercise_id=? AND code=?", (generation, area_code), "Unknown area."
    )[0]
    named = fix.location if fix else values["location"]
    if "location" in values and values["location"] != named:
        raise ValueError("Conflicting location references.")
    if named:
        location, x, y, z = _one(
            db,
            "SELECT id,x_m,y_m,z_m FROM dt_location WHERE area_id=? AND code=?",
            (area, named),
            "Location is not in the reported area.",
        )
    else:
        location, x, y, z = None, fix.x_m, fix.y_m, fix.z_m
    if entity["domain"] == "air" and z < 0:
        raise ValueError("Aircraft altitude must be nonnegative.")
    values["area"] = area_code
    values["location"] = named or encoded([x, y, z])
    return (
        area,
        location,
        x,
        y,
        z,
        encoded(fix.orientation.model_dump() if fix else {}),
        fix.motion_state if fix else "stationary",
    )


def validate_report(db, generation, row, receipt_xt=None):
    profile = isinstance(row, dict) and ("profile" in row or "profile_version" in row)
    if profile:
        row = normalise(db, generation, row)
    try:
        body = Incoming.model_validate(row)
    except ValidationError as exc:
        path = ".".join(
            str(part)
            for part in exc.errors()[0]["loc"]
            if isinstance(part, str) and part in Incoming.model_fields
        )
        raise ValueError(f"Invalid report {path or 'row'}.") from None
    observed = instant(body.observed_xt)
    received = instant(body.received_xt) if body.received_xt is not None else receipt_xt
    if received is None or observed > received or (receipt_xt is not None and received > receipt_xt):
        raise ValueError("Observation must be at or before receipt, within the authorised clock.")
    source = _one(
        db,
        "SELECT id FROM dt_source WHERE exercise_id=? AND code=?",
        (generation, body.source),
        "Unknown source.",
    )[0]
    if not profile and body.summary and body.summary.startswith("AIMI/FICTIONAL/1 "):
        raise ValueError("summary: reserved for validated fictional profiles.")
    entity = db.execute(
        """SELECT x.id,x.domain,t.tracks_availability FROM dt_entity x JOIN dt_record_type t
        ON t.id=x.record_type_id AND t.exercise_id=x.exercise_id WHERE x.exercise_id=? AND x.exercise_ref=?""",
        (generation, body.shared_ref),
    ).fetchone()
    if not body.values and not body.position and not body.withdraws_id:
        raise ValueError("A report needs field values, a position or a withdrawal.")
    values = body.values.copy()
    for code, value in values.items():
        validate_value(db, generation, code, value)
    if any(k not in values or FIELDS[k] != unit for k, unit in body.units.items()):
        raise ValueError("Units do not match the submitted fields.")
    if entity and "availability" in values and not entity["tracks_availability"]:
        raise ValueError("This record does not track availability.")
    fix = _position(db, generation, entity, body, values)
    digest = checksum(body.model_dump(exclude_none=True))
    existing = db.execute(
        "SELECT id,payload_digest FROM dt_report WHERE exercise_id=? AND source_id=? AND external_ref=?",
        (generation, source, body.external_ref),
    ).fetchone()
    if existing and existing[1] != digest:
        raise ValueError("Existing source reference has different content.")
    if body.withdraws_id and not existing:
        if values or not entity:
            raise ValueError("A withdrawal needs a registered subject and no replacement values.")
        _one(
            db,
            """SELECT r.id FROM dt_report r WHERE r.id=? AND r.exercise_id=? AND r.entity_id=?
              AND r.source_id=? AND r.withdraws_id IS NULL AND r.received_xt<=?
              AND NOT EXISTS(SELECT 1 FROM dt_report w WHERE w.withdraws_id=r.id)""",
            (body.withdraws_id, generation, entity["id"], source, received),
            "Invalid or already withdrawn report.",
        )
    return dict(
        source=source,
        profile=profile,
        entity_id=entity["id"] if entity else None,
        body=body,
        values=values,
        observed=observed,
        received=received,
        position=fix,
        digest=digest,
        existing=existing[0] if existing else None,
    )


def _save(db, generation, r, now, batch_id, package_update_id):
    body = r["body"]
    entity = r["entity_id"]
    reason = (
        None if entity else ("Unknown shared reference" if body.shared_ref else "Missing shared reference")
    )
    identity = r["existing"] or str(uuid4())
    if not r["existing"]:
        seq = receipt(db, generation, "report", identity, r["received"])
        db.execute(
            """INSERT INTO dt_report(id,exercise_id,source_id,external_ref,shared_ref,entity_id,association,
            association_reason,observed_xt,received_xt,ingested_at,summary,package_update_id,receipt_seq,
            source_event_key,payload_digest,batch_id,withdraws_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                identity,
                generation,
                r["source"],
                body.external_ref,
                body.shared_ref,
                entity,
                "resolved" if entity else "unresolved",
                reason,
                r["observed"],
                r["received"],
                now,
                body.summary,
                package_update_id,
                seq,
                (PREFIX if r["profile"] else "") + f"{body.source}/{body.external_ref}",
                r["digest"],
                batch_id,
                body.withdraws_id,
            ),
        )
        db.executemany(
            "INSERT INTO dt_report_value VALUES (?,?,?)", [(identity, k, v) for k, v in r["values"].items()]
        )
        if r["position"]:
            db.execute(
                "INSERT INTO dt_position VALUES(?,?,?,?,?,?,?,?,?,?)",
                (identity, generation, entity, *r["position"]),
            )
    return {"external_ref": body.external_ref, "report_id": identity, "reason": reason}


def ingest(
    db, generation, rows, *, actor, now, atomic=True, receipt_xt=None, batch_id=None, package_update_id=None
):
    """Caller owns BEGIN IMMEDIATE. A failed atomic submission leaves no receipt or projection."""
    if not db.in_transaction:
        raise ValueError("Ingest reports in the caller's transaction.")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 1000:
        raise invalid("reports", "Submit 1 to 1,000 reports.")
    for table, key in (("core_feed_batch", batch_id), ("dt_package_update", package_update_id)):
        if (
            key
            and not db.execute(
                f"SELECT 1 FROM {table} WHERE id=? AND exercise_id=?", (key, generation)
            ).fetchone()
        ):
            raise invalid("reports", "Publication context does not match this exercise.")
    db.execute("SAVEPOINT report_import")
    result = {
        "accepted": [],
        "unresolved": [],
        "rejected": [],
        "import_id": str(uuid4()),
        "data_origin": "synthetic",
    }
    affected = set()
    try:
        # An ordinary upload must never take a future feed or prepared-update
        # identity. The same external reference on another source remains valid.
        reserved = set()
        if not atomic:
            reserved = {
                (r[0], r[1])
                for r in db.execute(
                    """SELECT json_extract(event.value,'$.source'),json_extract(event.value,'$.external_ref')
                    FROM dt_package_update u, json_each(u.payload_json,'$.reports') AS event
                    WHERE u.exercise_id=? AND u.applied_at IS NULL""",
                    (generation,),
                )
            }
        for index, row in enumerate(rows):
            try:
                parsed = validate_report(db, generation, row, receipt_xt)
                body = parsed["body"]
                if not atomic and body.external_ref.startswith("execution:"):
                    raise ValueError("Execution references require a confirmed batch or prepared update.")
                if (
                    not atomic
                    and (
                        body.source == CONTROL_SOURCE
                        or (body.shared_ref or "").startswith(CONTROL_SOURCE + ":")
                    )
                    and has_control_receipts(db, generation)
                ):
                    raise ValueError("Exercise control observations belong to the approved attempt.")
                if not parsed["existing"] and (body.source, body.external_ref) in reserved:
                    raise ValueError("Source reference is reserved for a scheduled report.")
            except ValueError as exc:
                if atomic:
                    raise invalid(f"reports.{index}", str(exc)) from None
                reference = row.get("external_ref") if isinstance(row, dict) else None
                result["rejected"].append(
                    {"external_ref": reference if isinstance(reference, str) else None, "reason": str(exc)}
                )
                continue
            saved = _save(db, generation, parsed, now, batch_id, package_update_id)
            result["accepted" if parsed["entity_id"] else "unresolved"].append(saved)
            if parsed["entity_id"] and not parsed["existing"]:
                affected.add(parsed["entity_id"])
        if affected:
            project(db, generation, affected)
        db.execute(
            """INSERT INTO core_import_batch(id,kind,sha256,accepted_count,rejected_count,problems_json,
                 imported_by,imported_at) VALUES(?,'dt_reports',?,?,?,?,?,?)""",
            (
                result["import_id"],
                checksum(rows),
                len(rows) - len(result["rejected"]),
                len(result["rejected"]),
                encoded(result["rejected"]),
                actor,
                now,
            ),
        )
        result["committed_seq"] = sequence(db, generation)
        db.execute("RELEASE report_import")
        return result
    except BaseException:
        db.execute("ROLLBACK TO report_import")
        db.execute("RELEASE report_import")
        raise
