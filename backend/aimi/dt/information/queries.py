"""Authenticated SQL keyset windows. Counts, map and list share one SQLite read transaction."""

import json
from datetime import UTC, datetime, timedelta
from functools import lru_cache

from aimi.core.http.operations import decode_cursor, encode_cursor
from aimi.core.http.operations import utc_iso as format_time

from ..picture.common import checksum, invalid, missing
from .fusion import source, source_directory
from .storage import MAX_BACKLOG


def utc_iso(ms):
    """The Windows timestamp conversion cannot represent early historical observations."""
    if ms < 0:
        value = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(milliseconds=ms)
        return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return format_time(ms)


def as_of(j, seq):
    if seq is None:
        return j.seq, j.now
    if seq > j.seq or seq < 0:
        raise invalid("as_of_seq", "Choose an available receipt.")
    row = j.db.execute(
        """SELECT at FROM info_audit WHERE generation=? AND seq>=? ORDER BY seq,at LIMIT 1""", (j.g, seq)
    ).fetchone()
    return seq, row[0] if row else j.now


def _check_parameters(query):
    if any(len(query.getlist(k)) != 1 for k in query):
        raise invalid("query", "Supply each filter only once.")


def cursor(j, paging, seq):
    query = j.request.query_params
    _check_parameters(query)
    args = sorted((k, v) for k, v in query.items() if k not in {"limit", "cursor"})
    binding = checksum([j.actor, j.request.url.path, seq, args])
    secret = j.request.app.state.cursor_key
    last = decode_cursor(paging[1], binding, j.g, secret)
    return last, lambda key: encode_cursor(binding, j.g, key, secret)


def small_page(j, rows, paging):
    last, token = cursor(j, paging, j.seq)
    start = next((n + 1 for n, row in enumerate(rows) if row["id"] == last), 0)
    if last and not start:
        raise invalid("cursor", "Refresh this list.")
    items = rows[start : start + paging[0]]
    return dict(
        items=items,
        total=len(rows),
        next_cursor=token(items[-1]["id"]) if len(rows) > start + len(items) else None,
    )


def sources(j, paging):
    # Preserve the original ID cursor format. Codes are unique per generation.
    last, token = cursor(j, paging, j.seq)
    code = ""
    if last:
        anchor = j.db.execute(
            "SELECT code FROM info_source WHERE generation=? AND id=?", (j.g, last)
        ).fetchone()
        if not anchor:
            raise invalid("cursor", "Refresh this list.")
        code = anchor[0]
    rows = j.db.execute(
        "SELECT * FROM info_source WHERE generation=? AND code>? ORDER BY code LIMIT ?",
        (j.g, code, paging[0] + 1),
    ).fetchall()
    items = source_directory(j, rows[: paging[0]])
    total = j.db.execute("SELECT count(*) FROM info_source WHERE generation=?", (j.g,)).fetchone()[0]
    return dict(
        items=items, total=total, next_cursor=token(items[-1]["id"]) if len(rows) > paging[0] else None
    )


def public_record(row, when, iso=utc_iso):
    fields = json.loads(row["state_json"])
    point = {}
    for field in fields:
        stale = when >= field["stale_at"]
        field["freshness"] = "stale" if stale else "current"
        if stale:
            field["confidence"] = 0
        for key in ("observed_at", "received_at", "stale_at"):
            field[key] = iso(field[key])
        if field["field"] in ("x_m", "y_m"):
            point[field["field"]] = field["value"]
    return dict(
        id=row["id"],
        business_key=row["business_key"],
        name=row["name"],
        area=row["area"],
        status=row["status"],
        version=row["version"],
        seq=row["seq"],
        received_at=iso(row["received_at"]),
        has_conflict=bool(row["has_conflict"]),
        fields=fields,
        freshness="unreported"
        if row["stale_at"] is None
        else ("stale" if when >= row["stale_at"] else "current"),
        x_m=point.get("x_m"),
        y_m=point.get("y_m"),
    )


def _summary(grouped):
    counts = dict(available=0, limited=0, unavailable=0, unknown=0)
    areas = {}
    conflicts = stale = 0
    for area, status, n, disputed, expired in grouped:
        areas[area] = areas.get(area, 0) + n
        counts[status] += n
        conflicts += disputed
        stale += expired
    return dict(
        total=sum(counts.values()),
        counts=counts,
        areas=[dict(area=area, total=n) for area, n in sorted(areas.items())],
        conflicts=conflicts,
        stale=stale,
    )


def _projection(rows, summary, seq, when, next_change, *, replay=False, more=None):
    # Fields from the same receipt share timestamps. Limit reuse to this read.
    iso = lru_cache(maxsize=512)(utc_iso)
    return dict(
        items=[public_record(row, when, iso) for row in rows],
        **summary,
        next_cursor=more,
        next_transition_at=iso(next_change) if next_change is not None else None,
        as_of_seq=seq,
        as_of_at=iso(when),
        replay=replay,
    )


def compact_snapshot(j, next_change):
    """Only the live, unfiltered stream, inside its existing read transaction."""
    limit = 25
    if j.db.execute("SELECT 1 FROM info_record WHERE generation=? LIMIT 1 OFFSET ?", (j.g, limit)).fetchone():
        return None
    # This is the complete first page, with no incoming or outgoing page
    # token. Reject duplicate parameters without deriving an unused binding.
    _check_parameters(j.request.query_params)
    rows = j.db.execute(
        "SELECT * FROM info_record INDEXED BY info_window WHERE generation=? ORDER BY business_key LIMIT ?",
        (j.g, limit),
    ).fetchall()
    # Legacy version-zero shells predate the rollup. Use the original query
    # until those shells have been projected into full records.
    if any(row["version"] == 0 for row in rows):
        return snapshot(j, (limit, None), {})
    summary = _summary(
        (
            row["area"],
            row["status"],
            1,
            row["has_conflict"],
            int(row["stale_at"] is not None and row["stale_at"] <= j.now),
        )
        for row in rows
    )
    return _projection(rows, summary, j.seq, j.now, next_change)


def snapshot(j, paging, filters, as_of_seq=None):
    seq, when = as_of(j, as_of_seq)
    last, token = cursor(j, paging, seq)
    conditions = ["generation=:g"]
    params = {"g": j.g, "limit": paging[0] + 1, "when": when, "seq": seq}
    if as_of_seq is not None:
        table = "info_state_log r"
        # Bound both the summary and keyset page by the requested receipt.
        # The correlated lookup alone can walk every later state, even for
        # a replay of the first receipt in a long-running exercise.
        conditions.append("r.seq<=:seq")
        conditions.append("""seq=(SELECT max(t.seq) FROM info_state_log t
          WHERE t.generation=r.generation AND t.id=r.id AND t.seq<=:seq)""")
    else:
        table = "info_record r"
    for field in ("business_key", "area", "status", "has_conflict"):
        if filters.get(field) is not None:
            conditions.append(field + "=:" + field)
            params[field] = filters[field]
    if filters.get("prefix"):
        # Business codes are bounded ASCII, so this range is literal and uses the order index.
        conditions.append("business_key>=:lo AND business_key<:hi")
        params.update(lo=filters["prefix"], hi=filters["prefix"] + chr(127))
    scope = " AND ".join(conditions)
    if freshness := filters.get("freshness"):
        conditions.append(
            {"current": "stale_at>:when", "stale": "stale_at<=:when", "unreported": "stale_at IS NULL"}[
                freshness
            ]
        )
    if as_of_seq is None:
        # Keep the keyset order even for a highly selective age filter. Predicates
        # can all be checked in the index before retrieving a page of state_json.
        index = (
            "info_window_area"
            if filters.get("area") is not None
            else ("info_window_status" if filters.get("status") else "info_window")
        )
        table += " INDEXED BY " + index
    base = f" FROM {table} WHERE " + " AND ".join(conditions)
    # Revision 2 uses minute -1 for unreported status. Historical observations
    # can share that bucket. An indexed range probe keeps ordinary current
    # registers on the fast path without rewriting previously saved evidence.
    if (
        as_of_seq is None
        and not (filters.get("business_key") or filters.get("prefix"))
        and not j.db.execute(
            "SELECT 1 FROM info_record WHERE generation=? AND stale_at<0 LIMIT 1", (j.g,)
        ).fetchone()
    ):
        params.update(
            minute=when // 60000, lo_time=when // 60000 * 60000, hi_time=when // 60000 * 60000 + 60000
        )
        age = {
            "current": "minute>:minute",
            "stale": "minute>=0 AND minute<:minute",
            "unreported": "minute=-1",
            None: "minute<>:minute",
        }[freshness]
        # Only the current minute needs exact sub-minute expiry checks.
        grouped = j.db.execute(
            f"""SELECT area,status,sum(n),sum(n*has_conflict),
              sum(CASE WHEN minute>=0 AND minute<:minute THEN n ELSE 0 END)
              FROM info_bucket WHERE {scope} AND {age} GROUP BY area,status
              UNION ALL
              SELECT area,status,count(*),sum(has_conflict),sum(stale_at<=:when)
              FROM info_record INDEXED BY info_cutoff WHERE {" AND ".join(conditions)}
                AND stale_at>=:lo_time AND stale_at<:hi_time GROUP BY area,status""",
            params,
        )
    else:
        grouped = j.db.execute(
            """SELECT area,status,count(*) AS n,sum(has_conflict) AS disputed,
            sum(CASE WHEN stale_at<=:when THEN 1 ELSE 0 END) AS stale"""
            + base
            + " GROUP BY area,status",
            params,
        )
    summary = _summary(grouped)
    if last:
        key, rid, prior = json.loads(last)
        if filters.get("freshness") and prior != summary["total"]:
            raise invalid("cursor", "Freshness changed. Refresh the list.")
        params.update(key=key, rid=rid)
        base += " AND business_key>:key"
    result = j.db.execute("SELECT *" + base + " ORDER BY business_key LIMIT :limit", params).fetchall()
    rows = result[: paging[0]]
    more = None
    if len(result) > paging[0]:
        more = token(json.dumps([rows[-1]["business_key"], rows[-1]["id"], summary["total"]]))
    next_change = None
    if as_of_seq is None:
        next_change = j.db.execute(
            "SELECT min(stale_at) FROM info_winner WHERE generation=? AND stale_at>?", (j.g, when)
        ).fetchone()[0]
    return _projection(rows, summary, seq, when, next_change, replay=as_of_seq is not None, more=more)


def history(j, paging, *, record_id=None, source_id=None, as_of_seq=None):
    seq, when = as_of(j, as_of_seq)
    last, token = cursor(j, paging, seq)
    if source_id is not None:
        source(j, source_id)
        subject = "source_id=?"
        bound = (j.g, seq, source_id)
    elif record_id is not None:
        subject = "record_id=?"
        bound = (j.g, seq, record_id)
    else:
        subject = "record_id IS NULL"
        bound = (j.g, seq)
    base = " FROM info_report WHERE generation=? AND seq<=? AND " + subject
    total = j.db.execute("SELECT count(*)" + base, bound).fetchone()[0]
    if last:
        base += " AND seq<?"
        bound = (*bound, int(last))
    result = j.db.execute(
        "SELECT *" + base + " ORDER BY seq DESC LIMIT ?", (*bound, paging[0] + 1)
    ).fetchall()
    items = []
    iso = lru_cache(maxsize=512)(utc_iso)
    for row in result[: paging[0]]:
        public = {
            key: row[key]
            for key in (
                "id",
                "source_id",
                "source_code",
                "native_id",
                "business_key",
                "actor_id",
                "adapter",
                "source_version",
                "seq",
                "trust",
                "quality",
                "corrects_id",
                "record_id",
                "reason",
            )
        }
        items.append(
            dict(
                public,
                observed_at=iso(row["observed_at"]),
                received_at=iso(row["received_at"]),
                values=json.loads(row["claims_json"]),
                aliases=json.loads(row["aliases_json"]),
            )
        )
    key = token(str(items[-1]["seq"])) if len(result) > paging[0] else None
    value = dict(items=items, total=total, next_cursor=key)
    if record_id:
        record = j.db.execute(
            """SELECT * FROM info_state_log WHERE generation=? AND id=? AND seq<=?
          ORDER BY seq DESC LIMIT 1""",
            (j.g, record_id, seq),
        ).fetchone()
        if not record:
            raise missing()
        resolved = j.db.execute(
            """SELECT * FROM info_resolution WHERE generation=? AND record_id=?
                    AND seq<=? ORDER BY seq DESC LIMIT ?""",
            (j.g, record_id, seq, MAX_BACKLOG),
        )
        changes = []
        for row in resolved:
            item = dict(row)
            item.pop("generation")
            item.pop("record_id")
            item["received_at"] = utc_iso(item["received_at"])
            changes.append(item)
        value.update(
            record=public_record(record, when), resolutions=changes, as_of_seq=seq, as_of_at=utc_iso(when)
        )
    return value
