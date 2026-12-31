"""Append business receipts and derive one immutable, reproducible record version per change."""

import json
from collections import Counter, defaultdict
from functools import lru_cache
from itertools import batched, chain
from uuid import uuid4, uuid7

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


def source_public(j, row, *, actor_can_write=None):
    value = dict(row)
    value.pop("generation")
    own = row["enabled"] and row["actor_id"] == j.actor
    value.update(
        enabled=bool(row["enabled"]),
        created_at=utc_iso(row["created_at"]),
        writable=bool(own and (can_write(j, j.actor) if actor_can_write is None else actor_can_write)),
    )
    return value


def source_directory(j, rows):
    # Read permissions at most once per page and subscriber. This flag
    # describes controls only. Mutations independently recheck the writer.
    own = any(row["enabled"] and row["actor_id"] == j.actor for row in rows)
    allowed = own and can_write(j, j.actor)
    return [source_public(j, row, actor_can_write=allowed) for row in rows]


def can_write(j, actor):
    return any(
        g["scope_id"] == j.scope.scope_id
        and g["generation"] == j.g
        and {READ, WRITE} <= set(g["permissions"])
        for g in grants(j.main, actor, scope_id=j.scope.scope_id)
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


def _insert(db, table, rows, *, refresh_winners=False):
    """Batch bound values only. Table names are fixed by the callers below."""
    if rows:
        suffix = ""
        if refresh_winners:
            assert table == "info_winner"
            suffix = """ ON CONFLICT(generation,record_id,field) DO UPDATE SET
                         report_id=excluded.report_id,stale_at=excluded.stale_at"""
        width = len(rows[0])
        marks = "(" + ",".join("?" * width) + ")"
        for group in batched(rows, 900 // width):
            db.execute(
                f"INSERT INTO {table} VALUES " + ",".join([marks] * len(group)) + suffix,
                tuple(chain.from_iterable(group)),
            )


class _Batch:
    """Transaction-local lookups. Later rows must see earlier rows, never a future alias."""

    def __init__(self, j, source_id, reports):
        self.j = j
        self.source_id = source_id
        self.prior = {}
        self.ids = defaultdict(set)
        self.links = set()
        self.fresh = {}
        self.aliases = []
        self.reports = []
        self.fields = []
        self.changes = []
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
        if not aliases and len(self.ids[key]) == 1:
            rid = next(iter(self.ids[key]))
            if (key, rid) in self.links:
                return rid, None
        keys = dict.fromkeys((key, *aliases))
        matches = {rid for k in keys for rid in self.ids[k]}
        if len(matches) > 1:
            return None, "More than one registered business key matches these aliases."
        if matches:
            rid = matches.pop()
        else:
            # Record and receipt IDs are public locators, never credentials.
            # Keep adjacent inserts close in the journal's composite indexes.
            # Only the journal sequence orders changes, including legacy IDs.
            rid = str(uuid7())
            self.fresh[rid] = (key, 0)
        for alias in keys:
            if (alias, rid) not in self.links:
                self.aliases.append((j.g, alias, rid, j.seq + 1))
                self.links.add((alias, rid))
                self.ids[alias].add(rid)
        return rid, None

    def _load(self, ids, corrected):
        """Stream existing evidence once per set of touched subjects, not once per submission."""
        j = self.j
        records = self.fresh.copy()
        indexed = {}
        projections = defaultdict(lambda: (defaultdict(dict), {}))
        existing = ids - self.fresh.keys()
        covered = set()
        # With one source, each current winner is also that source's latest
        # field claim. A detached position cannot win again without correcting
        # the area. Corrections and multiple sources always need full evidence.
        single = (
            existing
            and not corrected
            and (
                not j.db.execute(
                    "SELECT 1 FROM info_source WHERE generation=? AND id<>? LIMIT 1",
                    (j.g, self.source_id),
                ).fetchone()
                # Only probe the receipt index for a multi-source directory.
                # Disabled sources still contribute their historical evidence.
                or not j.db.execute(
                    """SELECT 1 FROM info_source s WHERE generation=? AND id<>?
                       AND EXISTS(SELECT 1 FROM info_report r
                                  WHERE r.generation=s.generation AND r.source_id=s.id)
                       LIMIT 1""",
                    (j.g, self.source_id),
                ).fetchone()
            )
        )
        # Only the first accepted row for a subject can supersede a stored
        # projection before its first new history entry is written. In a
        # one-source journal, covering every winner at a strictly later
        # observation time makes a second read of those receipts unnecessary.
        # Equal instants still need the receipt and native-key tie breakers.
        first = {}
        if single:
            for _, receipt, values, observed, _ in self.changes:
                first.setdefault(receipt["record_id"], (values, observed))
        for group in batched(existing, 900):
            marks = ",".join("?" * len(group))
            args = (j.g, *group)
            prior = []
            for rid, key, version, area, status, conflict, expiry, position, state in j.db.execute(
                f"""SELECT id,business_key,version,area,status,has_conflict,stale_at,rowid,
                    CASE WHEN ? THEN state_json END
                    FROM info_record WHERE generation=? AND id IN ({marks})""",
                (bool(single), *args),
            ):
                records[rid] = (key, version)
                indexed[rid] = (area, status, conflict, expiry, position)
                if single:
                    values, observed = first[rid]
                    if not all(
                        field["field"] in values and observed > field["observed_at"]
                        for field in json.loads(state)
                    ):
                        prior.append(rid)
                    elif len(ids) == len(self.changes):
                        # For a sole strictly newer claim covering every old
                        # field, each old winner still has a slot in the result.
                        # This includes both coordinates or neither. A later
                        # row for this subject could detach them again.
                        covered.add(rid)
            # Resolutions always contribute their head ID, even if they no
            # longer select the winning receipt after a complete refresh.
            for row in j.db.execute(
                f"""SELECT record_id,field,id,report_id,seq FROM info_resolution
                    WHERE generation=? AND record_id IN ({marks}) ORDER BY record_id,field,seq""",
                args,
            ):
                projections[row["record_id"]][1][row["field"]] = row
            if single:
                if not prior:
                    continue
                marks = ",".join("?" * len(prior))
                active = f"""r.id IN (SELECT report_id FROM info_winner
                                    WHERE generation=? AND record_id IN ({marks}))"""
                candidates = _prior_rows(j.db, j.g, active, (j.g, *prior))
            else:
                candidates = _active_heads(j.db, marks, args, corrected)
            for row in candidates:
                _observe(projections[row["record_id"]][0], _claim(row))
        return records, projections, indexed, covered

    def _write_winners(self, current, existing, covered):
        """Maintain only changed field pointers. Every receipt still gets its own history."""
        j = self.j
        previous = defaultdict(dict)
        # A complete, strictly newer refresh replaces every pointer. For all
        # other updates compare the final projection to the actual index, so
        # late reports and unchanged fields need no writes or expiry reindexing.
        for group in batched(existing - covered, 900):
            marks = ",".join("?" * len(group))
            for rid, field, report_id, expiry in j.db.execute(
                f"""SELECT record_id,field,report_id,stale_at FROM info_winner
                    WHERE generation=? AND record_id IN ({marks})""",
                (j.g, *group),
            ):
                previous[rid][field] = (report_id, expiry)

        winners = []
        obsolete = []
        for rid, (_, fields) in current.items():
            before = previous.get(rid)
            if not before:
                winners.extend((j.g, rid, *winner) for winner in fields)
                continue
            for field, report_id, expiry in fields:
                if before.pop(field, None) != (report_id, expiry):
                    winners.append((j.g, rid, field, report_id, expiry))
            # Corrections can withdraw fields. A new area can detach a point.
            obsolete.extend((j.g, rid, field) for field in before)
        if obsolete:
            j.db.executemany(
                "DELETE FROM info_winner WHERE generation=? AND record_id=? AND field=?", obsolete
            )
        _insert(j.db, "info_winner", winners, refresh_winners=bool(existing))

    def flush(self, source):
        """Preserve each intermediate state. Only the final state needs current indexes."""
        if not self.reports:
            return
        j = self.j
        ids = {receipt["record_id"] for _, receipt, _, _, _ in self.changes}
        # submit flushes before validating a correction, so it can only be first.
        corrected = self.changes[0][0].corrects_id if self.changes else None
        records, projections, indexed, covered = self._load(ids, corrected)
        history = []
        current = {}
        distinct = len(ids) > 1 and len(ids) == len(self.changes)
        templates = {}
        for report, receipt, values, observed, claims_json in self.changes:
            rid = receipt["record_id"]
            key, version = records[rid]
            # A source and receipt time are fixed for the flush. Only reuse a projection
            # if this is the subject's sole row, no other claims or resolutions contributed
            # and even the signed floating-point values encode identically.
            shape = (claims_json, observed, report.quality) if distinct and rid not in projections else None
            if shape in templates:
                segments, keys, expiry = templates[shape]
                identity = receipt["id"]
                state = (
                    j.g,
                    rid,
                    key,
                    values.get("name", key),
                    values.get("area", ""),
                    values.get("status", "unknown"),
                    version + 1,
                    receipt["seq"],
                    j.now,
                    expiry if "status" in values else None,
                    False,
                    identity.join(segments),
                )
                history.append(state)
                current[rid] = state, [(field, identity, expiry) for field in keys]
                continue
            latest, resolutions = projections[rid]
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
            fields = _winners(latest, resolutions)
            records[rid] = (key, version + 1)
            state_json = encoded(list(fields.values()))
            if shape and len(templates) < 128:
                # IDs are server-generated UUIDs. A label containing that UUID must never
                # change, so cache only when all occurrences are the report ID fields.
                segments = state_json.split(receipt["id"])
                if len(segments) == len(fields) + 1:
                    templates[shape] = (
                        segments,
                        tuple(fields),
                        observed + source["interval_minutes"] * 60000 + 1,
                    )
            state = (
                j.g,
                rid,
                key,
                fields.get("name", {}).get("value", key),
                fields.get("area", {}).get("value", ""),
                fields.get("status", {}).get("value", "unknown"),
                version + 1,
                receipt["seq"],
                j.now,
                fields.get("status", {}).get("stale_at"),
                any(f["conflict"] for f in fields.values()),
                state_json,
            )
            history.append(state)
            current[rid] = state, [(k, f["report_id"], f["stale_at"]) for k, f in fields.items()]

        # Insert each new record at its final version. Only UPDATE fires info_rollup,
        # so merge the initial counts once per bucket in this same transaction.
        initial = []
        increments = Counter()
        plain_updates = []
        expiry_updates = []
        transfers = []
        for rid, (state, _) in current.items():
            _, _, _, _, area, status, _, _, _, expiry, conflict, _ = state
            if rid in self.fresh:
                initial.append(state)
                # SQLite integer division truncates toward zero, including pre-epoch dates.
                minute = -1 if expiry is None else (expiry // 60000 if expiry >= 0 else -(-expiry // 60000))
                increments[j.g, area, status, conflict, minute] += 1
            else:
                old = indexed[rid]
                # Reuse the row locator read under this same IMMEDIATE write
                # transaction. Keep both public identity predicates as guards.
                address = (old[4], j.g, rid)
                if old[:3] != (area, status, conflict):
                    transfers.append((*state[3:], *address))
                elif old[3] != expiry:
                    expiry_updates.append((state[3], *state[6:10], state[11], *address))
                else:
                    plain_updates.append((state[3], *state[6:9], state[11], *address))
        _insert(j.db, "info_record", initial)
        _insert(j.db, "info_alias", self.aliases)
        _insert(j.db, "info_report", self.reports)
        _insert(j.db, "info_claim", self.fields)
        _insert(j.db, "info_state_log", history)
        self._write_winners(current, indexed.keys(), covered)
        if increments:
            j.db.executemany(
                """INSERT INTO info_bucket(generation,area,status,has_conflict,minute,n)
                   VALUES(?,?,?,?,?,?) ON CONFLICT(generation,area,status,has_conflict,minute)
                   DO UPDATE SET n=info_bucket.n+excluded.n""",
                ((*key, count) for key, count in increments.items()),
            )
        # SQLite maintains indexes for columns named in SET even when the
        # value is identical. Each subject has exactly one final update, so one
        # transfer need not rewrite every other subject's status and area indexes.
        # The ordered history above and the version-triggered rollup stay atomic.
        if plain_updates:
            j.db.executemany(
                """UPDATE info_record SET name=?,version=?,seq=?,received_at=?,state_json=?
                   WHERE rowid=? AND generation=? AND id=?""",
                plain_updates,
            )
        if expiry_updates:
            j.db.executemany(
                """UPDATE info_record SET name=?,version=?,seq=?,received_at=?,stale_at=?,state_json=?
                   WHERE rowid=? AND generation=? AND id=?""",
                expiry_updates,
            )
        if transfers:
            j.db.executemany(
                """UPDATE info_record SET name=?,area=?,status=?,version=?,seq=?,received_at=?,
                   stale_at=?,has_conflict=?,state_json=? WHERE rowid=? AND generation=? AND id=?""",
                transfers,
            )
        self.fresh.clear()
        self.aliases.clear()
        self.reports.clear()
        self.fields.clear()
        self.changes.clear()


def _prior_rows(db, generation, predicate, bindings):
    return db.execute(
        f"""SELECT r.id,r.record_id,r.source_id,r.source_code,r.native_id,r.seq,r.interval_minutes,
            r.trust,r.quality,r.observed_at,r.received_at,r.claims_json FROM info_report r
            WHERE r.generation=? AND {predicate}""",
        (generation, *bindings),
    )


def _active_heads(db, marks, args, corrected):
    locators = _head_locators(db, marks, args, corrected)
    for batch in batched(locators, 900):
        slots = ",".join("?" * len(batch))
        yield from _prior_rows(db, args[0], f"r.rowid IN ({slots})", batch)


def _head_locators(db, marks, args, corrected):
    """Each subject and source is sorted newest first using the same ties as order()."""
    rows = db.execute(
        f"""SELECT a.rowid,a.record_id,a.source_id,
            (SELECT group_concat(f.field) FROM info_claim f
             WHERE f.generation=a.generation AND f.report_id=a.id AND f.field NOT IN ('x_m','y_m'))
            FROM info_report a INDEXED BY info_subject
            WHERE a.generation=? AND a.record_id IN ({marks}) AND a.id IS NOT ?
              AND NOT EXISTS (SELECT 1 FROM info_report c
                              WHERE c.generation=a.generation AND c.corrects_id=a.id)
            ORDER BY a.record_id,a.source_id,a.observed_at DESC,a.received_at DESC,
                     (a.source_code||'/'||a.native_id) DESC""",
        (*args, corrected),
    )
    # Only the fixed business field names enter this list. A point is part
    # of the area claim, never an independent head. Locators stay inside
    # the same IMMEDIATE transaction, including the subsequent payload read.
    previous = None
    covered = set()
    for locator, record, source_id, names in rows:
        if previous != (record, source_id):
            previous = (record, source_id)
            covered.clear()
        size = len(covered)
        if not names:
            continue
        covered.update(names.split(","))
        if len(covered) != size:
            yield locator


def _claim(row):
    return dict(
        row,
        values=json.loads(row["claims_json"]),
        observed_xt=row["observed_at"],
        received_xt=row["received_at"],
        source_event_key=row["source_code"] + "/" + row["native_id"],
    )


def claims(db, g, rid, at_seq):
    rows = db.execute(
        """SELECT r.* FROM info_report r
         WHERE r.generation=? AND r.record_id=? AND r.seq<=?
           AND NOT EXISTS(SELECT 1 FROM info_report c WHERE c.generation=r.generation AND c.corrects_id=r.id AND c.seq<=?)
         ORDER BY r.seq""",
        (g, rid, at_seq, at_seq),
    )
    return [_claim(row) for row in rows]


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
        # An area and its optional point are one claim. Keeping an independent
        # "latest x/y" can discard the point chosen in an area resolution.
        if field in ("x_m", "y_m"):
            continue
        latest = by_field[field]
        sid = report["source_id"]
        if sid not in latest or order(report) > order(latest[sid]):
            latest[sid] = report


def _winners(by_field, resolutions):
    result = {}
    for field, latest in sorted(by_field.items()):
        rows = latest.values()
        if len(rows) == 1:
            newest = next(iter(rows))
            recent = rows
        else:
            newest = max(rows, key=order)
            recent = [
                r
                for r in rows
                if newest["observed_at"] - r["observed_at"] <= newest["interval_minutes"] * 60000
            ]
        resolution = resolutions.get(field)
        selected = None
        if resolution and all(r["seq"] < resolution["seq"] for r in rows):
            selected = next((r for r in rows if r["id"] == resolution["report_id"]), None)
        winner = selected or newest
        value = winner["values"][field]
        if field == "area" and len(recent) > 1:
            # Two reports can disagree on the position within the same area.
            # This must be resolvable on the area, never one axis at a time.
            support = sum(
                1
                for r in recent
                if all(r["values"].get(k) == winner["values"].get(k) for k in ("area", "x_m", "y_m"))
            )
        else:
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
        if field == "area" and "x_m" in winner["values"]:
            for axis in ("x_m", "y_m"):
                result[axis] = dict(result[field], field=axis, value=winner["values"][axis])
    return dict(sorted(result.items())) if "x_m" in result else result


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
    timestamps = {}
    scalar = lru_cache(maxsize=128, typed=True)(encoded)

    @lru_cache(maxsize=128)
    def encode_claims(items):
        return encoded(dict(items))

    # HTTP writes already serialised this validated batch for the retry ledger.
    # Use exactly those same fields for each native receipt and its evidence.
    payloads = (
        j.payload["reports"] if j.payload is not None else body.model_dump(exclude_none=True)["reports"]
    )
    for i, (r, payload) in enumerate(zip(body.reports, payloads, strict=True)):
        if r.observed_at not in timestamps:
            timestamps[r.observed_at] = instant(r.observed_at)
        observed = timestamps[r.observed_at]
        if observed > j.now:
            raise invalid(f"reports.{i}.observed_at", "Observation must be at or before server receipt.")
        digest = checksum(payload)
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
        if r.corrects_id:
            # Make earlier corrections and their claims visible to the validation
            # query, still in the caller's transaction, before matching this row.
            batch.flush(s)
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
        report_id = str(uuid7())
        values = payload["values"]
        # Status/area combinations often repeat across a transfer. Coordinates
        # are always paired and may contain signed zeros that compare equal.
        claims_json = encoded(values) if "x_m" in values else encode_claims(tuple(values.items()))
        seq = j.advance(rid)
        batch.reports.append(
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
                claims_json,
                encoded(r.aliases) if r.aliases else "[]",
            ),
        )
        # Equal floating-point zeros may have distinct signed JSON encodings.
        batch.fields.extend(
            (j.g, report_id, k, encoded(v) if isinstance(v, float) else scalar(v)) for k, v in values.items()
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
            batch.changes.append((r, receipt, values, observed, claims_json))
        results.append(receipt)
    batch.flush(s)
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
