"""Rebuild a record exclusively from immutable reports, in receipt order."""

import json
from dataclasses import dataclass, field
from uuid import uuid4


@dataclass
class Disagreement:
    code: str
    opened: int
    closed: int | None = None
    closing_report: str | None = None
    evidence: set[str] = field(default_factory=set)


@dataclass
class Projection:
    winners: dict = field(default_factory=dict)
    changes: list = field(default_factory=list)
    conflicts: list[Disagreement] = field(default_factory=list)
    seen: set[str] = field(default_factory=set)
    last_seq: int = 0

    def allows_registration(self):
        """A move away and back cannot restore an obsolete registered point."""
        return "location" not in self.seen and not any(
            field == "area" and applied and old is not None and old != new
            for field, old, new, *_, applied in self.changes
        )


def order(report):
    return report["observed_xt"], report["received_xt"], report["source_event_key"]


def replay(reports, interval_min):
    """Late non-winning evidence still participates in the latest-per-source comparison."""
    result = Projection()
    active = {}
    opened = {}
    invalidated_through = None
    for report in reports:
        result.last_seq = report["receipt_seq"]
        key = report["id"]
        if report["withdraws_id"]:
            withdrawn = active.pop(report["withdraws_id"])
            changed = withdrawn["values"]
            if result.winners.get("location") is withdrawn:
                # Withdrawing the displayed fix creates a gap, not a rewind to
                # a previous point. A losing withdrawal leaves the winner alone.
                invalidated_through = order(withdrawn)
        else:
            active[key] = report
            changed = report["values"]
        for code in sorted(changed):
            result.seen.add(code)
            previous = result.winners.get(code)
            old = previous["values"][code] if previous else None
            by_source = {}
            for item in active.values():
                if code == "location" and invalidated_through and order(item) <= invalidated_through:
                    continue
                if code in item["values"]:
                    source = item["source_id"]
                    if source not in by_source or order(item) > order(by_source[source]):
                        by_source[source] = item
            winner = max(by_source.values(), key=order, default=None)
            if winner:
                result.winners[code] = winner
            else:
                result.winners.pop(code, None)
            applied = winner != previous
            result.changes.append(
                (
                    code,
                    old,
                    report["values"].get(code),
                    key,
                    report["observed_xt"],
                    report["received_xt"],
                    int(applied),
                )
            )
            latest = [
                r
                for r in by_source.values()
                if winner["observed_xt"] - r["observed_xt"] <= interval_min * 60_000
            ]
            if len({r["values"][code] for r in latest}) > 1:
                if code not in opened:
                    opened[code] = Disagreement(code, report["received_xt"])
                    result.conflicts.append(opened[code])
                opened[code].evidence.update(r["id"] for r in latest)
            elif code in opened:
                conflict = opened.pop(code)
                conflict.closed = report["received_xt"]
                conflict.closing_report = key
        point = result.winners.get("location")
        area = result.winners.get("area")
        if point and area and point["values"]["area"] != area["values"]["area"]:
            # A trip back into the original area cannot revive a now-invalid
            # position. Preserve the old report in the receipt history.
            invalidated_through = order(area)
            result.winners.pop("location")
    return result


def reports_for(db, generation, entity_id):
    rows = db.execute(
        """SELECT r.id,r.source_id,r.observed_xt,r.received_xt,r.source_event_key,
        r.receipt_seq,r.withdraws_id,COALESCE((SELECT json_group_object(v.field_code,v.value)
        FROM dt_report_value v JOIN dt_field_def d ON d.code=v.field_code AND d.is_material=1
        WHERE v.report_id=r.id),'{}') AS values_json
        FROM dt_report r WHERE r.exercise_id=? AND r.entity_id=? ORDER BY r.receipt_seq""",
        (generation, entity_id),
    )
    return [dict(row, values=json.loads(row["values_json"])) for row in rows]


def project_state(db, entity, view):
    winners = view.winners
    availability = winners.get("availability")
    head = availability if entity["tracks_availability"] else max(winners.values(), key=order, default=None)
    area = entity["registered_area_id"] if "area" not in view.seen else None
    location = entity["registered_location_id"] if "location" not in view.seen else None
    if "area" in winners:
        area = db.execute(
            "SELECT id FROM dt_area WHERE exercise_id=? AND code=?",
            (entity["exercise_id"], winners["area"]["values"]["area"]),
        ).fetchone()[0]
    if "location" in winners:
        fix = db.execute(
            "SELECT area_id,location_id FROM dt_position WHERE report_id=?", (winners["location"]["id"],)
        ).fetchone()
        if fix and fix[0] == area:
            location = fix[1]
        else:
            # Keep the immutable report and history. A fix in a different area cannot be displayed.
            winners.pop("location")
    elif area != entity["registered_area_id"]:
        location = None
    return (
        entity["id"],
        view.last_seq,
        entity["exercise_id"],
        entity["record_type_id"],
        area,
        location,
        availability["values"]["availability"] if availability else "unknown",
        head["observed_xt"] if head else None,
        int(any(x.closed is None for x in view.conflicts)),
    )


def _stored_conflicts(db, entity_id):
    return db.execute(
        """SELECT id,field_code,opened_xt,closed_xt,closed_by_report_id FROM dt_conflict
        WHERE entity_id=? ORDER BY rowid""",
        (entity_id,),
    ).fetchall()


def _publish(db, entity, view, state, fields):
    key = entity["id"]
    old = db.execute("SELECT projection_seq FROM dt_entity_state WHERE entity_id=?", (key,)).fetchone()
    db.execute("DELETE FROM dt_entity_field WHERE entity_id=?", (key,))
    db.executemany("INSERT INTO dt_entity_field VALUES(?,?,?,?,?,?)", [(key, *r) for r in fields])
    db.execute(
        """INSERT INTO dt_entity_state VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(entity_id)
        DO UPDATE SET projection_seq=excluded.projection_seq,area_id=excluded.area_id,
        location_id=excluded.location_id,availability=excluded.availability,
        freshness_observed_xt=excluded.freshness_observed_xt,has_conflict=excluded.has_conflict""",
        state,
    )
    if old and old[0]:
        prior = {
            r[0]
            for r in db.execute(
                "SELECT id FROM dt_report WHERE entity_id=? AND receipt_seq<=?", (key, old[0])
            )
        }
    else:
        prior = set()
    db.executemany(
        "INSERT INTO dt_state_change VALUES(?,?,?,?,?,?,?,?,?,?)",
        [
            (str(uuid4()), entity["exercise_id"], key, *change)
            for change in view.changes
            if change[3] not in prior
        ],
    )
    stored = _stored_conflicts(db, key)
    for i, conflict in enumerate(view.conflicts):
        if i < len(stored):
            identity = stored[i][0]
            if stored[i][3] is None and conflict.closed is not None:
                db.execute(
                    "UPDATE dt_conflict SET closed_xt=?,closed_by_report_id=? WHERE id=?",
                    (conflict.closed, conflict.closing_report, identity),
                )
        else:
            identity = str(uuid4())
            db.execute(
                "INSERT INTO dt_conflict VALUES(?,?,?,?,?,?)",
                (identity, key, conflict.code, conflict.opened, conflict.closed, conflict.closing_report),
            )
        db.executemany(
            "INSERT OR IGNORE INTO dt_conflict_report VALUES(?,?)",
            [(identity, r) for r in sorted(conflict.evidence)],
        )


def _compare(db, key, view, state, fields):
    actual = db.execute("SELECT * FROM dt_entity_state WHERE entity_id=?", (key,)).fetchone()
    if not actual or tuple(actual) != state:
        yield "state"
    stored = db.execute(
        """SELECT field_code,value,report_id,observed_xt,received_xt FROM dt_entity_field
        WHERE entity_id=? ORDER BY field_code""",
        (key,),
    )
    if [tuple(r) for r in stored] != fields:
        yield "fields"
    history = db.execute(
        """SELECT h.field_code,h.old_value,h.new_value,h.cause_report_id,h.observed_xt,h.received_xt,
        h.applied_to_current FROM dt_state_change h JOIN dt_report r ON r.id=h.cause_report_id
        WHERE h.entity_id=? ORDER BY r.receipt_seq,h.field_code""",
        (key,),
    )
    if [tuple(r) for r in history] != view.changes:
        yield "history"
    recorded = []
    for identity, code, opened, closed, closing in _stored_conflicts(db, key):
        support = {
            r[0]
            for r in db.execute("SELECT report_id FROM dt_conflict_report WHERE conflict_id=?", (identity,))
        }
        recorded.append(Disagreement(code, opened, closed, closing, support))
    if recorded != view.conflicts:
        yield "conflicts"


def project(db, generation, entity_ids=None, *, check=False):
    problems = []
    rows = db.execute(
        """SELECT x.*,t.reporting_interval_min,t.tracks_availability FROM dt_entity x
        JOIN dt_record_type t ON t.id=x.record_type_id AND t.exercise_id=x.exercise_id WHERE x.exercise_id=?""",
        (generation,),
    )
    for entity in rows:
        key = entity["id"]
        if entity_ids is not None and key not in entity_ids:
            continue
        view = replay(reports_for(db, generation, key), entity["reporting_interval_min"])
        state = project_state(db, entity, view)
        fields = sorted(
            (code, r["values"][code], r["id"], r["observed_xt"], r["received_xt"])
            for code, r in view.winners.items()
        )
        if check:
            problems.extend(f"{key}: {p}" for p in _compare(db, key, view, state, fields))
        else:
            _publish(db, entity, view, state, fields)
    return problems


def check_projections(db, generation):
    problems = project(db, generation, check=True)
    # A field-by-field replay alone cannot detect orphan or skipped receipts.
    # Include unresolved reports, which intentionally have no projected entity.
    mismatch = db.execute(
        """
        WITH ledger AS (
            SELECT * FROM dt_receipt_order WHERE exercise_id=:g
        )
        SELECT 1 FROM dt_exercise WHERE id=:g AND (
            committed_seq != (SELECT count(*) FROM ledger)
            OR committed_seq != (SELECT coalesce(max(seq),0) FROM ledger)
            OR EXISTS(SELECT 1 FROM ledger WHERE seq<1))
        UNION ALL
        SELECT 1 FROM ledger l LEFT JOIN dt_report r ON r.id=l.object_id AND r.exercise_id=:g
            WHERE l.kind='report' AND (r.id IS NULL OR r.receipt_seq!=l.seq OR r.received_xt!=l.received_xt)
        UNION ALL
        SELECT 1 FROM dt_report r LEFT JOIN ledger l ON l.seq=r.receipt_seq AND l.kind='report'
            WHERE r.exercise_id=:g AND (l.object_id IS NULL OR l.object_id!=r.id)
        LIMIT 1""",
        {"g": generation},
    ).fetchone()
    if mismatch:
        problems.append("receipt order")
    return problems
