"""Append business receipts and derive one immutable, reproducible record version per change."""

import json
from collections import defaultdict
from itertools import batched
from uuid import uuid4

from aimi.core.http import Problem
from aimi.core.http.operations import match_version, utc_iso
from aimi.core.permissions import grants

from ..picture.common import checksum, encoded, instant, invalid, missing
from ..picture.projection import order
from .storage import READ, WRITE


def source(j, sid):
    row = j.db.execute("SELECT * FROM info_source WHERE generation=? AND id=?", (j.g, sid)).fetchone()
    if row is None:
        raise missing()
    return row


def source_public(j, row):
    value = dict(row)
    value.pop("generation")
    value.update(
        enabled=bool(row["enabled"]),
        created_at=utc_iso(row["created_at"]),
        writable=bool(row["enabled"] and row["actor_id"] == j.actor and can_write(j, j.actor)),
    )
    return value


def can_write(j, actor):
    return any(
        g["scope_id"] == j.scope.scope_id
        and g["generation"] == j.g
        and {READ, WRITE} <= set(g["permissions"])
        for g in grants(j.main, actor)
    )


def actors(j):
    candidates = j.main.execute(
        """SELECT DISTINCT u.id,u.username FROM core_user u JOIN core_role_assignment a ON u.id=a.user_id
       WHERE a.scope_id=? AND u.status='active' AND a.revoked_at IS NULL ORDER BY u.username,u.id""",
        (j.scope.scope_id,),
    )
    return [dict(row) for row in candidates if can_write(j, row["id"])]


def register(j, body):
    if body.adapter == "business_v1" and not body.actor_id:
        raise invalid("actor_id", "Explicitly authorise a business writer for this source.")
    actor = body.actor_id or j.actor
    if (body.adapter == "operator_v1" and actor != j.actor) or not can_write(j, actor):
        raise missing()
    if j.db.execute("SELECT id FROM info_source WHERE generation=? AND code=?", (j.g, body.code)).fetchone():
        raise Problem(409, "SOURCE_EXISTS", "Choose another source code.")
    sid = str(uuid4())
    j.db.execute(
        "INSERT INTO info_source VALUES(?,?,?,?,?,?,?,?,1,1,?,?)",
        (
            j.g,
            sid,
            body.code,
            body.name,
            body.adapter,
            actor,
            body.trust,
            body.interval_minutes,
            j.actor,
            j.now,
        ),
    )
    j.advance()
    j.details = {"writer": actor, "adapter": body.adapter, "version": 1}
    return source_public(j, source(j, sid))


def edit(j, sid, body):
    row = source(j, sid)
    match_version(j.request.headers.get("If-Match"), row["version"])
    if body.enabled and not can_write(j, row["actor_id"]):
        raise missing()
    j.db.execute(
        "UPDATE info_source SET enabled=?,version=version+1 WHERE generation=? AND id=?",
        (body.enabled, j.g, sid),
    )
    j.advance()
    j.details = {"enabled": body.enabled, "reason": body.reason, "version": row["version"] + 1}
    return source_public(j, source(j, sid))


def writer(j, sid):
    row = source(j, sid)
    if row["actor_id"] != j.actor or not row["enabled"]:
        raise missing()
    return row


class _Batch:
    """Transaction-local lookups. Later rows must see earlier rows, never a future alias."""

    def __init__(self, j, source_id, reports):
        self.j = j
        self.prior = {}
        self.ids = defaultdict(set)
        self.links = set()
        self.projections = {}
        # BusinessBatch validates one writer. Bound the doubled IN list below even on
        # SQLite builds with a 999-variable limit. Read only identifiers named in this request.
        for group in batched(dict.fromkeys(r.native_id for r in reports), 900):
            marks = ",".join("?" * len(group))
            for row in j.db.execute(
                f"""SELECT native_id,digest,id,record_id,seq,reason FROM info_report
                WHERE generation=? AND source_id=? AND native_id IN ({marks})""",
                (j.g, source_id, *group),
            ):
                self.prior[row["native_id"]] = row
        keys = dict.fromkeys(k for r in reports for k in (r.business_key, *r.aliases))
        for group in batched(keys, 450):
            marks = ",".join("?" * len(group))
            for key, rid, linked in j.db.execute(
                f"""SELECT business_key,id,0 FROM info_record WHERE generation=? AND business_key IN ({marks})
                UNION ALL SELECT alias,record_id,1 FROM info_alias WHERE generation=? AND alias IN ({marks})""",
                (j.g, *group, j.g, *group),
            ):
                self.ids[key].add(rid)
                if linked:
                    self.links.add((key, rid))

    def match(self, key, aliases):
        j = self.j
        keys = dict.fromkeys((key, *aliases))
        matches = {rid for k in keys for rid in self.ids[k]}
        if len(matches) > 1:
            return None, "More than one registered business key matches these aliases."
        if matches:
            rid = matches.pop()
        else:
            rid = str(uuid4())
            j.db.execute(
                """INSERT INTO info_record VALUES(?,?,?,?,?,'unknown',0,0,?,NULL,0,'[]')""",
                (j.g, rid, key, key, "", j.now),
            )
            self.projections[rid] = (defaultdict(dict), {})
        for alias in keys:
            if (alias, rid) not in self.links:
                j.db.execute("INSERT INTO info_alias VALUES(?,?,?,?)", (j.g, alias, rid, j.seq + 1))
                self.links.add((alias, rid))
                self.ids[alias].add(rid)
        return rid, None

    def project(self, rid, report, receipt, values, observed, source):
        j = self.j
        # The first write to a pre-existing record reads its active claims once.
        # A correction may expose an older claim on *any* field of the original.
        # Rebuild only this record, including the correction just inserted.
        if rid not in self.projections or report.corrects_id:
            latest = defaultdict(dict)
            for row in claims(j.db, j.g, rid, j.seq):
                _observe(latest, row)
            self.projections[rid] = latest, heads(j.db, j.g, rid, j.seq)
        else:
            latest, _ = self.projections[rid]
            _observe(
                latest,
                dict(
                    id=receipt["id"],
                    seq=receipt["seq"],
                    source_id=source["id"],
                    source_code=source["code"],
                    source_event_key=source["code"] + "/" + report.native_id,
                    interval_minutes=source["interval_minutes"],
                    trust=source["trust"],
                    quality=report.quality,
                    observed_xt=observed,
                    received_xt=j.now,
                    observed_at=observed,
                    received_at=j.now,
                    values=values,
                ),
            )
        _store_projection(j, rid, _winners(*self.projections[rid]))


def claims(db, g, rid, at_seq):
    rows = db.execute(
        """SELECT r.* FROM info_report r
         WHERE r.generation=? AND r.record_id=? AND r.seq<=?
           AND NOT EXISTS(SELECT 1 FROM info_report c WHERE c.generation=r.generation AND c.corrects_id=r.id AND c.seq<=?)
         ORDER BY r.seq""",
        (g, rid, at_seq, at_seq),
    )
    return [
        dict(
            row,
            values=json.loads(row["claims_json"]),
            observed_xt=row["observed_at"],
            received_xt=row["received_at"],
            source_event_key=row["source_code"] + "/" + row["native_id"],
        )
        for row in rows
    ]


def heads(db, g, rid, at_seq):
    return {
        r["field"]: dict(r)
        for r in db.execute(
            """SELECT * FROM info_resolution WHERE generation=?
        AND record_id=? AND seq<=? ORDER BY seq""",
            (g, rid, at_seq),
        )
    }


def derive(reports, resolutions):
    """Keep each source's latest view of a field. Confidence describes support, not probability."""
    by_field = defaultdict(dict)
    for report in reports:
        _observe(by_field, report)
    return _winners(by_field, resolutions)


def _observe(by_field, report):
    for field in report["values"]:
        latest = by_field[field]
        sid = report["source_id"]
        if sid not in latest or order(report) > order(latest[sid]):
            latest[sid] = report


def _winners(by_field, resolutions):
    result = {}
    for field, latest in sorted(by_field.items()):
        rows = list(latest.values())
        newest = max(rows, key=order)
        recent = [
            r for r in rows if newest["observed_at"] - r["observed_at"] <= newest["interval_minutes"] * 60000
        ]
        resolution = resolutions.get(field)
        selected = None
        if resolution and all(r["seq"] < resolution["seq"] for r in rows):
            selected = next((r for r in rows if r["id"] == resolution["report_id"]), None)
        winner = selected or newest
        value = winner["values"][field]
        support = sum(1 for r in recent if r["values"][field] == value)
        confidence = round(winner["trust"] * winner["quality"] * support / (100 * len(recent)))
        result[field] = dict(
            field=field,
            value=value,
            report_id=winner["id"],
            source=winner["source_code"],
            observed_at=winner["observed_at"],
            received_at=winner["received_at"],
            stale_at=winner["observed_at"] + winner["interval_minutes"] * 60000 + 1,
            quality=winner["quality"],
            trust=winner["trust"],
            support=support,
            sources=len(recent),
            confidence=confidence,
            conflict=support != len(recent) and not selected,
            resolution_id=resolution["id"] if selected else None,
            head_resolution_id=resolution["id"] if resolution else None,
        )
    # A point is inseparable from its area claim. A transfer without a replacement clears it.
    for code in ("x_m", "y_m"):
        if code in result and result[code]["report_id"] != result.get("area", {}).get("report_id"):
            del result[code]
    return result


def reproject(j, rid):
    fields = derive(claims(j.db, j.g, rid, j.seq), heads(j.db, j.g, rid, j.seq))
    _store_projection(j, rid, fields)


def _store_projection(j, rid, fields):
    def value(key, default=None):
        return fields.get(key, {}).get("value", default)

    stale_at = fields.get("status", {}).get("stale_at")
    j.db.execute("DELETE FROM info_winner WHERE generation=? AND record_id=?", (j.g, rid))
    j.db.executemany(
        "INSERT INTO info_winner VALUES(?,?,?,?,?)",
        [(j.g, rid, key, row["report_id"], row["stale_at"]) for key, row in fields.items()],
    )
    j.db.execute(
        """UPDATE info_record SET name=coalesce(?,business_key),area=?,status=?,version=version+1,
       seq=?,received_at=?,stale_at=?,has_conflict=?,state_json=? WHERE generation=? AND id=?""",
        (
            value("name"),
            value("area", ""),
            value("status", "unknown"),
            j.seq,
            j.now,
            stale_at,
            any(f["conflict"] for f in fields.values()),
            encoded(list(fields.values())),
            j.g,
            rid,
        ),
    )
    j.db.execute(
        "INSERT INTO info_state_log SELECT * FROM info_record WHERE generation=? AND id=?", (j.g, rid)
    )


def submit(j, body):
    s = writer(j, body.reports[0].source_id)
    match_version(j.request.headers.get("If-Match"), s["version"])
    batch = _Batch(j, s["id"], body.reports)
    results = []
    for i, r in enumerate(body.reports):
        observed = instant(r.observed_at)
        if observed > j.now:
            raise invalid(f"reports.{i}.observed_at", "Observation must be at or before server receipt.")
        digest = checksum(r.model_dump(exclude_none=True))
        prior = batch.prior.get(r.native_id)
        if prior:
            if prior["digest"] != digest:
                raise Problem(409, "NATIVE_ID_CONFLICT", "The native identifier has different content.")
            results.append(
                dict(
                    id=prior["id"],
                    native_id=r.native_id,
                    record_id=prior["record_id"],
                    seq=prior["seq"],
                    result="duplicate",
                    reason=prior["reason"],
                )
            )
            continue
        rid, reason = batch.match(r.business_key, r.aliases)
        if r.corrects_id:
            original = j.db.execute(
                """SELECT id FROM info_report r WHERE generation=? AND id=? AND source_id=? AND record_id=?
             AND NOT EXISTS(SELECT 1 FROM info_report c WHERE c.generation=r.generation AND c.corrects_id=r.id)""",
                (j.g, r.corrects_id, s["id"], rid),
            ).fetchone()
            if not original:
                raise invalid(
                    f"reports.{i}.corrects_id", "Correct a current receipt of this source and record."
                )
        report_id = str(uuid4())
        values = r.values.model_dump(exclude_none=True)
        seq = j.advance(rid)
        j.db.execute(
            """INSERT INTO info_report VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                j.g,
                report_id,
                s["id"],
                s["code"],
                r.native_id,
                s["version"],
                j.actor,
                s["adapter"],
                s["trust"],
                s["interval_minutes"],
                r.quality,
                r.business_key,
                rid,
                reason,
                digest,
                observed,
                j.now,
                seq,
                r.corrects_id,
                encoded(values),
                encoded(r.aliases),
            ),
        )
        j.db.executemany(
            "INSERT INTO info_claim VALUES(?,?,?,?)",
            [(j.g, report_id, k, encoded(v)) for k, v in values.items()],
        )
        receipt = dict(
            id=report_id,
            native_id=r.native_id,
            record_id=rid,
            seq=seq,
            result="accepted" if rid else "quarantined",
            reason=reason,
        )
        batch.prior[r.native_id] = dict(receipt, digest=digest)
        if rid:
            batch.project(rid, r, receipt, values, observed, s)
        results.append(receipt)
    counts = {
        key: sum(r["result"] == value for r in results)
        for key, value in [
            ("accepted", "accepted"),
            ("duplicated", "duplicate"),
            ("quarantined", "quarantined"),
        ]
    }
    j.details = dict(counts, source=s["id"], version=s["version"])
    return dict(counts, items=results)


def resolve(j, rid, body):
    record = j.db.execute("SELECT * FROM info_record WHERE generation=? AND id=?", (j.g, rid)).fetchone()
    if not record:
        raise missing()
    match_version(j.request.headers.get("If-Match"), record["version"])
    rows = claims(j.db, j.g, rid, j.seq)
    current = heads(j.db, j.g, rid, j.seq)
    if current.get(body.field, {}).get("id") != body.supersedes_id:
        raise Problem(
            409, "VERSION_CONFLICT", "Review the most recent judgement.", current_version=record["version"]
        )
    options = [r for r in rows if body.field in r["values"]]
    choice = next((r for r in options if r["id"] == body.report_id), None)
    if not choice:
        raise missing()
    winner = max(options, key=order)
    if (
        body.field in {"x_m", "y_m"}
        or any(r["source_id"] == choice["source_id"] and order(r) > order(choice) for r in options)
        or winner["observed_at"] - choice["observed_at"] > winner["interval_minutes"] * 60000
    ):
        raise invalid(
            "report_id", "Choose a current claim. Resolve a point by its area or submit a correction."
        )
    if not current.get(body.field) and not derive(rows, current).get(body.field, {}).get("conflict"):
        raise invalid("field", "Choose a disputed field.")
    key = str(uuid4())
    j.db.execute(
        "INSERT INTO info_resolution VALUES(?,?,?,?,?,?,?,?,?,?)",
        (
            j.g,
            key,
            rid,
            body.field,
            body.report_id,
            j.actor,
            body.reason,
            body.supersedes_id,
            j.advance(rid),
            j.now,
        ),
    )
    reproject(j, rid)
    j.details = {"record_id": rid, "field": body.field, "report_id": body.report_id}
    return dict(body.model_dump(), id=key, actor_id=j.actor, received_at=utc_iso(j.now))
