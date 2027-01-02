"""One projection and one exercise instant for search, maps, readiness totals and snapshots."""

import json
from collections import Counter, defaultdict

from aimi.core.http.operations import decode_cursor, encode_cursor

from .common import (
    AVAILABILITY,
    FIELDS,
    FRESHNESS,
    checksum,
    decision_availability,
    freshness,
    invalid,
    iso,
    missing,
    next_transition,
    sequence,
)

_UNSPECIFIED = "unspecified"
_LABEL = "Unspecified"
_FRESH = """CASE WHEN s.freshness_observed_xt IS NULL THEN 'unreported'
          WHEN s.freshness_observed_xt>=:instant-t.reporting_interval_min*60000 THEN 'current'
          ELSE 'stale' END"""
_KEYS = {
    "area_id": "coalesce(s.area_id,'unspecified')",
    "record_type": "t.code",
    "domain": "x.domain",
    "availability": "s.availability",
    "freshness": _FRESH,
    "has_conflict": "s.has_conflict",
    "id": "x.id",
    "source": "registered.code",
}


def _select(db, generation, instant, filters, *, after=None, limit=None, count=False):
    if filters.get("match_none"):
        return 0 if count else []
    conditions = ["x.exercise_id=:generation"]
    params = {"generation": generation, "instant": instant}
    for name, expression in _KEYS.items():
        if filters.get(name) is not None:
            conditions.append(f"{expression}=:{name}")
            params[name] = filters[name]
    if filters.get("readiness_only"):
        conditions.append("x.in_scope=1 AND t.kind IN ('site','asset') AND t.tracks_availability=1")
    if filters.get("q"):
        conditions.append("instr(lower(x.exercise_ref || ' ' || x.name),lower(:q))>0")
        params["q"] = filters["q"]
    if filters.get("exercise_ref"):
        conditions.append("x.exercise_ref=:exact")
        params["exact"] = filters["exercise_ref"]
    if filters.get("ref_prefix"):
        # Exercise references are ASCII codes. Literal range queries also work for '_' and '%'.
        conditions.append("x.exercise_ref>=:prefix AND x.exercise_ref<:end")
        params.update(prefix=filters["ref_prefix"], end=filters["ref_prefix"] + chr(0x10FFFF))
    if after:
        conditions.append("(x.exercise_ref,x.id)>(:key,:last)")
        params.update(key=after[0], last=after[1])
    fields = (
        "count(*)"
        if count
        else f"""x.id,x.exercise_ref,x.name,x.domain,x.in_scope,x.event_xt,
          x.original_position_json,x.registered_area_id,registered.code AS source,t.code AS record_type,t.kind,
          t.tracks_availability,t.reporting_interval_min,s.area_id,a.name AS area_name,a.code AS area_code,
          s.location_id,l.name AS location_name,l.x_m,l.y_m,l.z_m,s.availability,
          s.freshness_observed_xt AS observed_xt,s.has_conflict,{_FRESH} AS freshness,s.projection_seq"""
    )
    order = "" if count else " ORDER BY x.exercise_ref,x.id"
    if limit is not None:
        order += " LIMIT :limit"
        params["limit"] = limit
    result = db.execute(
        f"""SELECT {fields} FROM dt_entity x JOIN dt_entity_state s ON s.entity_id=x.id AND s.exercise_id=x.exercise_id
        JOIN dt_record_type t ON t.id=x.record_type_id AND t.exercise_id=x.exercise_id
        LEFT JOIN dt_area a ON a.id=s.area_id AND a.exercise_id=x.exercise_id
        LEFT JOIN dt_location l ON l.id=s.location_id AND l.area_id=a.id
        LEFT JOIN dt_source registered ON registered.id=x.registered_source_id AND registered.exercise_id=x.exercise_id
        WHERE {" AND ".join(conditions)}{order}""",
        params,
    )
    return result.fetchone()[0] if count else result.fetchall()


def record_page(request, db, generation, instant, filters, paging):
    """Bound work by the selected page, even when the register contains thousands of entities."""
    limit, cursor = paging
    query = request.query_params
    if any(len(query.getlist(k)) != 1 for k in query):
        raise invalid("query", "Supply each filter only once.")
    total = _select(db, generation, instant, filters, count=True)
    # A stable receipt sequence keeps all memberships except freshness fixed. Within one
    # sequence current membership is decreasing, stale membership increasing.
    key = checksum(
        [
            request.state.user_id,
            request.url.path,
            sequence(db, generation),
            total,
            sorted((k, v) for k, v in query.items() if k not in ("limit", "cursor")),
        ]
    )
    secret = request.app.state.cursor_key
    after = decode_cursor(cursor, key, generation, secret)
    selected = _select(
        db, generation, instant, filters, after=json.loads(after) if after else None, limit=limit + 1
    )
    token = None
    if len(selected) > limit:
        last = selected[limit - 1]
        token = encode_cursor(key, generation, json.dumps([last["exercise_ref"], last["id"]]), secret)
    return dict(total=total, next_cursor=token, items=_hydrate(db, generation, instant, selected[:limit]))


def _point(row):
    return dict(
        x_m=row["x_m"],
        y_m=row["y_m"],
        z_m=row["z_m"],
        orientation=json.loads(row["orientation_json"]),
        motion_state=row["motion_state"],
        report_id=row["report_id"],
        source=row["source"],
        observed_xt=iso(row["observed_xt"]),
        received_xt=iso(row["received_xt"]),
    )


def _registered_point(row):
    if row["area_id"] != row["registered_area_id"]:
        return None
    original = json.loads(row["original_position_json"] or "{}")
    values = {k: original.get(k, row[k]) for k in ("x_m", "y_m", "z_m")}
    if values["x_m"] is None:
        return None
    return dict(
        **values,
        orientation=original.get("orientation", {}),
        motion_state="registered",
        report_id=None,
        source=row["source"],
        observed_xt=None,
        received_xt=None,
    )


def get_records(db, generation, instant, **filters):
    return _hydrate(db, generation, instant, _select(db, generation, instant, filters))


def _hydrate(db, generation, instant, selected):
    if not selected:
        return []
    ids = json.dumps([row["id"] for row in selected])
    by_entity = defaultdict(dict)
    for field in db.execute(
        """SELECT f.*,r.source_event_key,p.x_m,p.y_m,p.z_m,p.orientation_json,p.motion_state,
            s.code AS source FROM dt_entity_field f JOIN dt_report r ON r.id=f.report_id AND r.entity_id=f.entity_id
            JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
            LEFT JOIN dt_position p ON p.report_id=f.report_id AND p.exercise_id=r.exercise_id
            WHERE r.exercise_id=? AND f.entity_id IN (SELECT value FROM json_each(?))""",
        (generation, ids),
    ):
        by_entity[field["entity_id"]][field["field_code"]] = field
    conflicts = {
        (r[0], r[1])
        for r in db.execute(
            """SELECT c.entity_id,c.field_code FROM dt_conflict c
        JOIN dt_entity x ON x.id=c.entity_id WHERE x.exercise_id=? AND c.closed_xt IS NULL AND c.entity_id IN (SELECT value FROM json_each(?))""",
            (generation, ids),
        )
    }
    # The registered placement is a fallback only until the first position or
    # a confirmed area round trip. Read the immutable history for this page
    # so old stores and new projections use the same rule as cursor replay.
    retired_placements = {
        r[0]
        for r in db.execute(
            """SELECT entity_id FROM dt_position WHERE exercise_id=:g
               AND entity_id IN (SELECT value FROM json_each(:ids))
               UNION
               SELECT entity_id FROM dt_state_change WHERE exercise_id=:g
               AND entity_id IN (SELECT value FROM json_each(:ids))
               AND field_code='area' AND applied_to_current=1
               AND old_value IS NOT NULL AND old_value IS NOT new_value""",
            {"g": generation, "ids": ids},
        )
    }
    result = []
    for row in selected:
        key = row["id"]
        winners = by_entity[key]
        head = (
            winners.get("availability")
            if row["tracks_availability"]
            else max(
                winners.values(),
                key=lambda r: (r["observed_xt"], r["received_xt"], r["source_event_key"]),
                default=None,
            )
        )
        fields = []
        for code, unit in FIELDS.items():
            if code == "availability" and not row["tracks_availability"]:
                continue
            winner = winners.get(code)
            observed = winner["observed_xt"] if winner else None
            fields.append(
                dict(
                    field_code=code,
                    value=winner["value"] if winner else None,
                    unit=unit,
                    allowed_values=list(AVAILABILITY) if code == "availability" else None,
                    observed_xt=iso(observed),
                    received_xt=iso(winner["received_xt"]) if winner else None,
                    age_ms=instant - observed if winner else None,
                    freshness=freshness(observed, instant, row["reporting_interval_min"]),
                    report_id=winner["report_id"] if winner else None,
                    has_conflict=(key, code) in conflicts,
                )
            )
        point = _point(winners["location"]) if "location" in winners else None
        if key not in retired_placements:
            point = _registered_point(row)
        item = {
            name: row[name]
            for name in (
                "id",
                "exercise_ref",
                "name",
                "domain",
                "record_type",
                "kind",
                "area_id",
                "area_code",
                "area_name",
                "location_id",
                "location_name",
                "availability",
                "freshness",
                "projection_seq",
                "reporting_interval_min",
            )
        }
        if key in retired_placements and point is None:
            item["location_id"] = item["location_name"] = None
        item.update(
            in_scope=bool(row["in_scope"]),
            tracks_availability=bool(row["tracks_availability"]),
            position=point,
            has_conflict=bool(row["has_conflict"]),
            observed_xt=iso(row["observed_xt"]),
            received_xt=iso(head["received_xt"]) if head else None,
            source_report_id=head["report_id"] if head else None,
            age_ms=None if row["observed_xt"] is None else instant - row["observed_xt"],
            decision_availability=decision_availability(row["availability"], row["freshness"]),
            fields=fields,
            event_xt=iso(row["event_xt"]),
        )
        result.append(item)
    return result


def get_record(db, generation, instant, record_id):
    rows = get_records(db, generation, instant, id=record_id)
    if not rows:
        raise missing()
    return rows[0]


def _counts(rows):
    counts = Counter(r["availability"] for r in rows)
    return {value: counts[value] for value in AVAILABILITY}


def summary(db, generation, instant, group_by="area", **filters):
    filters = {k: v for k, v in filters.items() if v is not None}
    filters["readiness_only"] = True
    rows = _select(db, generation, instant, filters)
    groups = defaultdict(list)
    areas = [
        dict(row)
        for row in db.execute(
            "SELECT id,code,name FROM dt_area WHERE exercise_id=? ORDER BY code", (generation,)
        )
    ]
    areas.append({"id": _UNSPECIFIED, "code": _UNSPECIFIED, "name": _LABEL})
    types = [
        dict(row)
        for row in db.execute(
            "SELECT code,name FROM dt_record_type WHERE exercise_id=? ORDER BY code", (generation,)
        )
    ]
    by_area = group_by == "area"
    group = "area_id" if by_area else "record_type"
    for row in rows:
        groups[row[group] or _UNSPECIFIED].append(row)
    base = {k: str(v).lower() if isinstance(v, bool) else v for k, v in filters.items()}
    labels = {(r["id"] if by_area else r["code"]): r["name"] for r in (areas if by_area else types)}
    current = Counter(r["freshness"] for r in rows)
    if base.get("match_none") == "false":
        del base["match_none"]

    def link(field, value):
        # Do not turn a zero count into an unfiltered list by replacing an existing filter.
        if field in base and base[field] != value:
            return {**base, "match_none": "true"}
        return {**base, field: value}

    filters_by_key = {v: link("availability", v) for v in AVAILABILITY}
    filters_by_key.update({v: link("freshness", v) for v in FRESHNESS})
    filters_by_key["conflicts"] = link("has_conflict", "true")
    return dict(
        total=len(rows),
        counts=_counts(rows),
        freshness={k: current[k] for k in FRESHNESS},
        conflicts=sum(r["has_conflict"] for r in rows),
        areas=areas,
        record_types=types,
        filters=filters_by_key,
        next_transition_xt=iso(next_transition(db, generation, instant)),
        groups=[
            dict(
                key=k,
                name=labels[k],
                total=len(group_rows),
                counts=_counts(group_rows),
                filters={**base, group: k},
            )
            for k, group_rows in sorted(groups.items())
        ],
    )


def report_gaps(db, generation, instant):
    """Identify affected records using the same readiness filter and clock as the dashboard."""
    return [
        (row["id"], row["freshness"], row["observed_xt"])
        for row in _select(db, generation, instant, {"readiness_only": True})
        if row["freshness"] in ("stale", "unreported")
    ]


def freshness_summary(db, generation, instant):
    result = summary(db, generation, instant)
    last = db.execute("SELECT MAX(received_xt) FROM dt_report WHERE exercise_id=?", (generation,)).fetchone()[
        0
    ]
    return dict(
        latest_report_xt=iso(last),
        stale=result["freshness"]["stale"],
        unreported=result["freshness"]["unreported"],
    )
