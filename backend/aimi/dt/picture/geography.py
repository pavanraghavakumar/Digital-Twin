"""Area context and recorded, receipt-bounded tracks on the exercise's local metre grid."""

from collections import Counter

from .common import instant, invalid, iso, missing
from .records import _point, get_records

_UNSPECIFIED = dict(
    id="unspecified", code="unspecified", name="Unspecified", terrain_file=None, boundary_json="[]"
)


def area(db, generation, aid):
    if aid == "unspecified":
        return _UNSPECIFIED
    row = db.execute("SELECT * FROM dt_area WHERE exercise_id=? AND id=?", (generation, aid)).fetchone()
    if not row:
        raise missing()
    return row


def areas(db, generation, at, domain=None):
    rows = get_records(db, generation, at, domain=domain)
    records = Counter(r["area_id"] or "unspecified" for r in rows)
    originals = dict(
        db.execute(
            """SELECT coalesce(p.area_id,'unspecified'),count(*)
        FROM dt_report r LEFT JOIN dt_entity e ON e.id=r.entity_id AND e.exercise_id=r.exercise_id
        LEFT JOIN dt_position p ON p.report_id=r.id AND p.exercise_id=r.exercise_id
        WHERE r.exercise_id=? AND (? IS NULL OR e.domain=?)
        GROUP BY p.area_id""",
            (generation, domain, domain),
        )
    )
    entries = [
        dict(r)
        for r in db.execute(
            "SELECT id,name,code FROM dt_area WHERE exercise_id=? ORDER BY code", (generation,)
        )
    ]
    entries.append({k: _UNSPECIFIED[k] for k in ("id", "code", "name")})
    return [dict(r, record_count=records[r["id"]], report_count=originals.get(r["id"], 0)) for r in entries]


def tracks(db, generation, scene_id, clock, from_xt, to_xt, at_xt=None, include_history=False):
    try:
        start, end = instant(from_xt), instant(to_xt)
        at = instant(at_xt) if at_xt is not None else clock
    except ValueError as exc:
        raise invalid("from_xt", str(exc)) from None
    if start > end or end - start > 86_400_000 or at > clock:
        raise invalid(
            "to_xt",
            "Choose an ordered window up to 24 hours and a replay time no later than the exercise clock.",
        )
    scene = db.execute(
        """SELECT s.id,s.domain FROM dt_scene s JOIN dt_exercise g ON s.package_id=g.package_id
      WHERE g.id=? AND s.scene_code=?""",
        (generation, scene_id),
    ).fetchone()
    if not scene:
        raise missing()
    rows = db.execute(
        """SELECT p.*,e.exercise_ref,r.external_ref,r.source_id,r.receipt_seq,r.observed_xt,
        r.received_xt,s.code AS source,w.received_xt AS withdrawn_xt FROM dt_position p
      JOIN dt_report r ON r.id=p.report_id AND r.exercise_id=p.exercise_id AND r.entity_id=p.entity_id
      JOIN dt_entity e ON e.id=p.entity_id AND e.exercise_id=p.exercise_id
      JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
      LEFT JOIN dt_report w ON w.exercise_id=p.exercise_id AND w.withdraws_id=r.id AND w.received_xt<=:at
      WHERE p.exercise_id=:generation AND r.observed_xt BETWEEN :start AND :end AND r.received_xt<=:at
      AND EXISTS(SELECT 1 FROM dt_placement m WHERE m.scene_id=:scene AND m.exercise_ref=e.exercise_ref)
      AND (:include_history OR w.id IS NULL)
      ORDER BY r.observed_xt,r.received_xt,r.source_event_key""",
        dict(
            generation=generation,
            start=start,
            end=end,
            at=at,
            scene=scene["id"],
            include_history=include_history,
        ),
    )
    return [
        dict(
            _point(r),
            withdrawn_xt=iso(r["withdrawn_xt"]),
            **{
                k: r[k]
                for k in (
                    "entity_id",
                    "exercise_ref",
                    "area_id",
                    "location_id",
                    "source_id",
                    "external_ref",
                    "receipt_seq",
                )
            },
        )
        for r in rows
    ]
