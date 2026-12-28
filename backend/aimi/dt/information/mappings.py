"""Planner-approved availability links. Keep raw operational payloads in their own journal."""

import json

from aimi.core.http import Problem

from ..picture.common import checksum, invalid, missing
from . import fusion, queries
from .storage import Journal, request_journal

TOPIC = "information.mapping.updated"


def _targets(j):
    return {
        row["exercise_ref"]: dict(row)
        for row in j.main.execute(
            """SELECT e.exercise_ref,e.name,s.availability FROM dt_entity e
            JOIN dt_record_type t ON t.id=e.record_type_id AND t.exercise_id=e.exercise_id
            JOIN dt_entity_state s ON s.entity_id=e.id AND s.exercise_id=e.exercise_id
            WHERE e.exercise_id=? AND e.in_scope=1 AND t.tracks_availability=1 ORDER BY e.exercise_ref""",
            (j.g,),
        )
    }


def _links(j):
    # The audit event IS the mapping revision. Unlike the transient stream it
    # survives outbox pruning. Removing a link leaves a tombstone for If-Match.
    return {
        row["target"]: dict(json.loads(row["details"]), mapping_seq=row["seq"])
        for row in j.db.execute(
            """SELECT target,details,seq FROM (
                SELECT target,details,seq,row_number() OVER (PARTITION BY target ORDER BY seq DESC) AS rank
                FROM info_audit WHERE generation=? AND action=?
            ) WHERE rank=1 ORDER BY target""",
            (j.g, TOPIC),
        )
    }


def _changed():
    raise Problem(409, "BUSINESS_CHANGED", "Live availability changed. Refresh and review the mapping.")


def _current(j, rid):
    row = j.db.execute(
        "SELECT * FROM info_record WHERE generation=? AND id=? AND version>0", (j.g, rid)
    ).fetchone()
    if not row:
        raise missing()
    record = queries.public_record(row, j.now)
    status = next((f for f in record["fields"] if f["field"] == "status"), None)
    source = None
    reason = None
    if not status:
        reason = "No reported availability."
    else:
        source = j.db.execute(
            """SELECT s.id,s.code,s.enabled,s.version,s.actor_id,r.source_version,r.digest,r.seq
            FROM info_report r JOIN info_source s ON s.generation=r.generation AND s.id=r.source_id
            WHERE r.generation=? AND r.record_id=? AND r.id=?""",
            (j.g, rid, status["report_id"]),
        ).fetchone()
        if not source:
            raise missing()
        if not source["enabled"] or not fusion.can_write(j, source["actor_id"]):
            reason = "The source or its writer is no longer authorised."
        elif source["source_version"] != source["version"]:
            reason = "A new report is required after the source changed."
        elif status["freshness"] != "current":
            reason = "Availability is stale."
        elif status["conflict"] or record["has_conflict"]:
            reason = "Resolve outstanding conflicts first."
        elif status["value"] == "unknown" or not status["confidence"]:
            reason = "Availability is unknown or unsupported."
    return record, status, source, reason


def configure(j, body):
    ref = body.exercise_ref
    if ref not in _targets(j):
        raise missing()
    links = _links(j)
    prior = links.get(ref, {})
    if prior.get("mapping_seq", 0) != body.previous_seq:
        _changed()
    record, _, source, blocked = _current(j, body.record_id)
    if record["version"] != body.version:
        _changed()
    if body.enabled:
        if blocked:
            raise invalid("record_id", blocked)
        for target, row in links.items():
            if row["enabled"] and target != ref and row["record_id"] == body.record_id:
                raise invalid("record_id", "Remove the existing mapping before changing its target.")
        if not prior.get("enabled") and sum(r["enabled"] for r in links.values()) >= 200:
            raise invalid("record_id", "This exercise already has 200 active availability links.")
        source_id = source["id"]
    else:
        if not prior.get("enabled") or prior["record_id"] != body.record_id:
            _changed()
        source_id = prior["source_id"]
    j.advance(body.record_id)
    j.details = dict(body.model_dump(), source_id=source_id)
    return dict(id=ref, enabled=body.enabled)


def _project(j, ref, link):
    record, status, source, blocked = _current(j, link["record_id"])
    mapped_source = fusion.source(j, link["source_id"])
    if not blocked and source and source["id"] != link["source_id"]:
        blocked = "A different source supplies availability. Review and remap the record."
    # Only the relevant field drives changes. A new coordinate, for example,
    # must not force unnecessary simulation reruns.
    fingerprint = checksum([j.g, ref, link, status, source["digest"] if source else None, blocked])
    return (
        dict(
            exercise_ref=ref,
            record_id=record["id"],
            business_key=record["business_key"],
            name=record["name"],
            version=record["version"],
            mapping_seq=link["mapping_seq"],
            source=mapped_source["code"],
            status=status,
            fingerprint=fingerprint,
            blocked=blocked,
        ),
        source,
    )


def dashboard(j, baseline_id):
    from ..picture.baseline import baseline

    frozen = {}
    if baseline_id:
        detail = baseline(j.main, j.g, baseline_id)
        for row in detail["records"]:
            for field in row["fields"]:
                if stamp := field["evidence"].get("business_availability"):
                    frozen[row["exercise_ref"]] = stamp
    targets = _targets(j)
    links = _links(j)
    items = []
    for ref, link in links.items():
        if not link["enabled"] or ref not in targets:
            continue
        entry, _ = _project(j, ref, link)
        old = frozen.pop(ref, None)
        items.append(
            dict(
                entry,
                captured=old["availability"] if old else None,
                changed=old is not None and old["fingerprint"] != entry["fingerprint"],
            )
        )
    return dict(
        targets=[
            dict(row, mapping_seq=links.get(ref, {}).get("mapping_seq", 0)) for ref, row in targets.items()
        ],
        items=items,
        detached=sorted(frozen),
        baseline_id=baseline_id,
    )


def selections(db, request, scope, selected):
    """Read while holding the main write transaction used by the journal's commit guard.

    No second write lock is taken. A concurrent report therefore either precedes
    the validated snapshot or commits after this baseline, never halfway through.
    """
    if not selected:
        return {}
    from ..access import READ, bind

    if not db.in_transaction:
        raise RuntimeError("Baseline selections require an active exercise transaction.")
    if bind(db, request, scope.scope_id, READ, touch=False).actor != scope.actor:
        raise missing()
    with request_journal(request) as journal:
        journal.execute("BEGIN")
        try:
            j = Journal(journal, db, request, scope)
            links = _links(j)
            targets = _targets(j)
            result = {}
            for item in selected:
                ref = item["exercise_ref"]
                if ref in result:
                    raise invalid("business_inputs", "Select each exercise record once.")
                link = links.get(ref)
                if not link or not link["enabled"] or ref not in targets:
                    _changed()
                current, source = _project(j, ref, link)
                if current["blocked"] or current["fingerprint"] != item["fingerprint"]:
                    _changed()
                field = current["status"]
                # Deliberately keep names, free text, business keys, original
                # payloads and actor IDs out of exercise results and archives.
                result[ref] = dict(
                    availability="known_" + field["value"],
                    fingerprint=current["fingerprint"],
                    confidence=field["confidence"],
                    quality=field["quality"],
                    observed_at=field["observed_at"],
                    received_at=field["received_at"],
                    mapping_seq=link["mapping_seq"],
                    receipt_seq=source["seq"],
                    receipt_sha256=source["digest"],
                )
            return result
        finally:
            journal.rollback()
