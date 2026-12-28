"""A read-only event and report history. No projection, feed or clock mutation."""

import json

from aimi.core.auth.session import SESSION
from aimi.core.http.operations import decode_cursor, encode_cursor

from ..access import seq
from ..picture.common import (
    checksum,
    decision_availability,
    encoded,
    freshness,
    instant,
    invalid,
    iso,
    sequence,
)
from ..picture.evidence import assumptions
from ..picture.projection import order, project_state, replay, reports_for
from ..picture.records import _point, _registered_point
from .comparison import decisions
from .review import notes, outcome_rows, source_data


def timeline_page(request, db, g, now, start, end, kind, paging):
    """Reconstruct one immutable timeline across short, independently authorised read transactions."""
    limit, cursor = paging
    query = request.query_params
    if any(len(query.getlist(key)) != 1 for key in query):
        raise invalid("query", "Supply each filter only once.")
    # The cursor contains only a hash of this binding. Even two sessions belonging to the
    # same person cannot exchange continuations. No process cache or long-lived WAL reader.
    binding = checksum(
        [
            "timeline-snapshot/v1",
            request.state.user_id,
            request.cookies[SESSION],
            request.url.path,
            sorted((k, v) for k, v in query.items() if k not in ("limit", "cursor")),
        ]
    )
    secret = request.app.state.cursor_key
    receipts, changes = sequence(db, g), seq(db, g)
    # Exercise-control event subjects can arrive at the very same paused clock tick as
    # the first page. Events have receipt_seq=0, so also pin the append-only entity boundary.
    entity = db.execute("SELECT coalesce(max(rowid),0) FROM dt_entity WHERE exercise_id=?", (g,)).fetchone()[
        0
    ]
    clock, offset, expected = now, 0, None
    if cursor is not None:
        packed = decode_cursor(cursor, binding, g, secret)
        try:
            clock, old_receipts, old_changes, old_entity, offset, expected = json.loads(packed)
            if (
                not all(
                    type(value) is int for value in (clock, old_receipts, old_changes, old_entity, offset)
                )
                or not isinstance(expected, str)
                or offset <= 0
                or clock > now
                or not 0 <= old_receipts <= receipts
                or not 0 <= old_changes <= changes
                or not 0 <= old_entity <= entity
                or cursor != encode_cursor(binding, g, packed, secret)
            ):
                raise ValueError
        except TypeError, ValueError:
            raise invalid("cursor", "The timeline snapshot is unavailable. Refresh the list.") from None
        receipts, changes, entity = old_receipts, old_changes, old_entity
    items = timeline(db, g, start, min(end, clock), kind, receipts=receipts, entity=entity)
    # An offset is usable only inside the exact ordered snapshot. Never splice changed
    # or deleted history into a partially collected result, even if row counts match.
    fingerprint = checksum(items)
    if expected is not None and (expected != fingerprint or offset >= len(items)):
        raise invalid("cursor", "The timeline snapshot changed. Refresh the list.")
    next_cursor = None
    if offset + limit < len(items):
        packed = encoded([clock, receipts, changes, entity, offset + limit, fingerprint])
        next_cursor = encode_cursor(binding, g, packed, secret)
    return dict(
        items=items[offset : offset + limit],
        total=len(items),
        next_cursor=next_cursor,
        exercise_xt=iso(clock),
        committed_seq=receipts,
        seq=changes,
    )


def timeline(db, g, start, end, kind, *, receipts=None, entity=None):
    rows = []

    def add(k, key, when, seq, label, **detail):
        if receipts is not None and seq > receipts:
            return
        if (kind is None or kind == k) and (start is None or when >= start) and when <= end:
            rows.append(dict(id=key, receipt_xt=iso(when), receipt_seq=seq, kind=k, label=label, **detail))

    for row in db.execute(
        """SELECT r.*,s.code FROM dt_report r JOIN dt_source s ON r.source_id=s.id
            WHERE r.exercise_id=? AND r.received_xt<=? ORDER BY r.receipt_seq""",
        (g, end),
    ):
        add(
            "report",
            row["id"],
            row["received_xt"],
            row["receipt_seq"],
            f"{row['code']} · {row['shared_ref'] or row['external_ref']}"
            + (" · Withdrawal" if row["withdraws_id"] else ""),
            observed_xt=iso(row["observed_xt"]),
            entity_id=row["entity_id"],
            report_id=row["id"],
        )
    for row in db.execute(
        """SELECT e.* FROM dt_entity e JOIN dt_record_type t ON e.record_type_id=t.id
            WHERE e.exercise_id=? AND t.kind='event' AND e.event_xt<=?
              AND (? IS NULL OR e.rowid<=?) ORDER BY e.rowid""",
        (g, end, entity, entity),
    ):
        add("event", row["id"], row["event_xt"], 0, row["name"], entity_id=row["id"])
    for row in db.execute(
        """SELECT l.*,coalesce(a.reason,d.rationale,n.body,x.reason) AS label,a.entity_id
            FROM dt_receipt_order l
            LEFT JOIN dt_assumption a ON l.kind='assumption' AND a.id=l.object_id
            LEFT JOIN dt_decision d ON l.kind='decision' AND d.id=l.object_id AND d.exercise_id=l.exercise_id
            LEFT JOIN dt_review_note n ON l.kind='note' AND n.id=l.object_id AND n.exercise_id=l.exercise_id
            LEFT JOIN dt_execution x ON l.kind='execution' AND x.id=l.object_id AND x.exercise_id=l.exercise_id
            WHERE l.exercise_id=? AND l.received_xt<=? AND l.kind IN ('decision','assumption','note','execution')
            ORDER BY l.seq""",
        (g, end),
    ):
        if row["label"]:
            add(
                row["kind"],
                row["object_id"],
                row["received_xt"],
                row["seq"],
                row["label"],
                entity_id=row["entity_id"],
            )
    for item in outcome_rows(db, g, end):
        add(
            "outcome",
            item["id"],
            item["received_xt"],
            item["receipt_seq"],
            item["activity_code"],
            observed_xt=iso(item["observed_xt"]),
            completed_xt=iso(item["completed_xt"]),
            report_id=item["source_report_id"],
            entity_id=item["entity_id"],
        )
    # The source report precedes the outcome at their shared commit sequence.
    return sorted(rows, key=lambda r: (r["receipt_xt"], r["receipt_seq"]))


def snapshot(db, g, at):
    if at < db.execute("SELECT start_xt FROM dt_exercise WHERE id=?", (g,)).fetchone()[0]:
        raise invalid("at", "Choose an instant at or after the start of the exercise.")
    people = {
        r["id"]: r["code"] for r in db.execute("SELECT id,code FROM dt_source WHERE exercise_id=?", (g,))
    }
    fixes = {
        r["report_id"]: r
        for r in db.execute(
            """SELECT p.*,r.observed_xt,r.received_xt,s.code AS source
         FROM dt_position p JOIN dt_report r ON r.id=p.report_id AND r.exercise_id=p.exercise_id
         JOIN dt_source s ON s.id=r.source_id WHERE p.exercise_id=? AND r.received_xt<=?""",
            (g, at),
        )
    }
    records = []
    for entity in db.execute(
        """SELECT e.*,t.tracks_availability,t.reporting_interval_min,t.kind,l.x_m,l.y_m,l.z_m,
            s.code AS source FROM dt_entity e JOIN dt_record_type t ON e.record_type_id=t.id
            LEFT JOIN dt_location l ON l.id=e.registered_location_id AND l.area_id=e.registered_area_id
            LEFT JOIN dt_source s ON s.id=e.registered_source_id
            WHERE e.exercise_id=? AND (e.event_xt IS NULL OR e.event_xt<=?) ORDER BY e.exercise_ref""",
        (g, at),
    ):
        stream = [r for r in reports_for(db, g, entity["id"]) if r["received_xt"] <= at]
        view = replay(stream, entity["reporting_interval_min"])
        state = project_state(db, entity, view)
        winners = view.winners
        head = (
            winners.get("availability")
            if entity["tracks_availability"]
            else max(winners.values(), key=order, default=None)
        )
        status = freshness(state[7], at, entity["reporting_interval_min"])
        point = None
        if "location" in winners:
            point = _point(fixes[winners["location"]["id"]])
        elif view.allows_registration():
            point = _registered_point(dict(entity, area_id=state[4]))
        records.append(
            dict(
                id=entity["id"],
                exercise_ref=entity["exercise_ref"],
                name=entity["name"],
                kind=entity["kind"],
                event_xt=iso(entity["event_xt"]),
                availability=state[6],
                decision_availability=decision_availability(state[6], status),
                freshness=status,
                conflict=bool(state[8]),
                area_id=state[4],
                position=point,
                observed_xt=iso(state[7]),
                age_ms=None if state[7] is None else at - state[7],
                source_report_id=head["id"] if head else None,
                received_xt=iso(head["received_xt"]) if head else None,
                source=people[head["source_id"]] if head else None,
                fields={k: r["values"][k] for k, r in winners.items()},
                field_sources={
                    k: dict(
                        report_id=r["id"],
                        source=people[r["source_id"]],
                        observed_xt=iso(r["observed_xt"]),
                        received_xt=iso(r["received_xt"]),
                        freshness=freshness(r["observed_xt"], at, entity["reporting_interval_min"]),
                    )
                    for k, r in winners.items()
                },
            )
        )
    adopted = [r for r in assumptions(db, g) if instant(r["adopted_xt"]) <= at]
    previous = {r["supersedes_id"] for r in adopted}
    for item in adopted:
        item["current"] = item["id"] not in previous
    outcomes = outcome_rows(db, g, at)
    retired = {r["supersedes_id"] for r in outcomes}
    return dict(
        at=iso(at),
        records=records,
        assumptions=adopted,
        decisions=decisions(db, g, at),
        outcomes=[source_data(r) for r in outcomes if r["id"] not in retired],
        notes=notes(db, g, at),
    )
