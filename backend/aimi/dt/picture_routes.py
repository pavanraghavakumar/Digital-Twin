"""Read one authenticated snapshot per request and publish through the exercise transaction."""

import json
from collections import Counter
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request, Response

from aimi.core.http import Problem
from aimi.core.http.operations import decode_cursor, encode_cursor, match_version

from .access import change, read, seq
from .picture import models as m
from .picture.baseline import _snapshot, baseline, baselines, capture
from .picture.common import (
    approval_limit,
    checksum,
    clock_now,
    instant,
    invalid,
    iso,
    missing,
    next_transition,
    sequence,
)
from .picture.evidence import assume, assumptions, conflicts, evidence, history, reports
from .picture.geography import area, areas, tracks
from .picture.ingest import ingest
from .picture.records import get_record, get_records, record_page, summary

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Operating picture"])
Match = Annotated[str | None, Header(max_length=128)]


def _filters(
    q: Annotated[str | None, Query(max_length=120)] = None,
    ref: Annotated[str | None, Query(min_length=1, max_length=128)] = None,
    exercise_ref: Annotated[str | None, Query(min_length=1, max_length=128)] = None,
    ref_prefix: Annotated[str | None, Query(min_length=1, max_length=128)] = None,
    area_id: str | None = None,
    record_type: str | None = None,
    domain: m.Domain | None = None,
    availability: m.Availability | None = None,
    freshness: m.Freshness | None = None,
    has_conflict: bool | None = None,
    source: str | None = None,
    readiness_only: bool = False,
    match_none: bool = False,
):
    if ref is not None and exercise_ref is not None and ref != exercise_ref:
        raise invalid("ref", "Supply one exact exercise identifier.")
    return dict(
        q=q,
        exercise_ref=exercise_ref or ref,
        ref_prefix=ref_prefix,
        area_id=area_id,
        record_type=record_type,
        domain=domain,
        availability=availability,
        freshness=freshness,
        has_conflict=has_conflict,
        source=source,
        readiness_only=readiness_only,
        match_none=match_none,
    )


def _paging(
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: Annotated[str | None, Query(max_length=2048)] = None,
):
    return limit, cursor


Filters = Annotated[dict, Depends(_filters)]
Paging = Annotated[tuple, Depends(_paging)]


def _meta(db, g, at):
    return dict(committed_seq=sequence(db, g), exercise_xt=iso(at), seq=seq(db, g))


def _read(request, xid, lookup):
    def view(db, scope):
        g = scope.generation
        at = clock_now(db, g, request.app.state.now())
        return {**_meta(db, g, at), **lookup(db, g, at)}

    return read(request, xid, view)


def _page(request, db, g, items, paging):
    # The signed key uses immutable IDs and the generation's committed receipt watermark.
    limit, cursor = paging
    query = request.query_params
    if any(len(query.getlist(key)) != 1 for key in query):
        raise invalid("query", "Supply each filter only once.")
    binding = checksum(
        [
            request.state.user_id,
            request.url.path,
            sequence(db, g),
            # A silent time boundary changes freshness membership without a
            # report receipt. Never combine pages from two different results.
            [item.get("id") for item in items] if "freshness" in query else None,
            sorted((k, v) for k, v in query.items() if k not in ("limit", "cursor")),
        ]
    )
    secret = request.app.state.cursor_key
    last = decode_cursor(cursor, binding, g, secret)

    def identifier(item):
        return checksum([item.get(k) for k in ("id", "report_id", "field_code", "receipt_seq")])

    start = 0
    if last:
        for i, item in enumerate(items):
            if identifier(item) == last:
                start = i + 1
                break
        else:
            raise invalid("cursor", "The list changed. Refresh the results.")
    chosen = items[start : start + limit]
    next_key = (
        encode_cursor(binding, g, identifier(chosen[-1]), secret) if start + limit < len(items) else None
    )
    return dict(items=chosen, total=len(items), next_cursor=next_key)


def _open(db, g):
    row = db.execute("SELECT status,clock_state,version FROM dt_exercise WHERE id=?", (g,)).fetchone()
    if row["status"] != "open":
        raise Problem(409, "EXERCISE_CLOSED", "Open the exercise before making a change.")
    return row


def _write(request, xid, permission, action, body, callback):
    def apply(db, scope):
        _open(db, scope.generation)
        now = request.app.state.now()
        at = clock_now(db, scope.generation, now)
        result = callback(db, scope, at, now)
        return {**_meta(db, scope.generation, clock_now(db, scope.generation, now)), **result}

    return change(request, xid, permission, action, body, apply)


@router.get("/records", operation_id="listRecords")
def list_records(
    request: Request, xid: str, filters: Filters, paging: Paging
) -> m.PicturePage[m.PictureRecord]:
    return _read(request, xid, lambda db, g, t: record_page(request, db, g, t, filters, paging))


@router.get("/summary", operation_id="getSummary")
def get_summary(
    request: Request, xid: str, filters: Filters, group_by: Literal["area", "type"] = "area"
) -> m.PictureSummary:
    return _read(request, xid, lambda db, g, t: summary(db, g, t, group_by, **filters))


@router.get("/records/{rid}", operation_id="getRecord")
def detail(request: Request, xid: str, rid: str) -> m.RecordDetail:
    return _read(request, xid, lambda db, g, t: get_record(db, g, t, rid))


def _record(db, g, rid):
    if not db.execute("SELECT 1 FROM dt_entity WHERE id=? AND exercise_id=?", (rid, g)).fetchone():
        raise missing()


@router.get("/records/{rid}/history", operation_id="recordHistory")
def changes(request: Request, xid: str, rid: str, paging: Paging) -> m.PicturePage[m.ChangeItem]:
    def lookup(db, g, t):
        _record(db, g, rid)
        return _page(request, db, g, history(db, g, rid), paging)

    return _read(request, xid, lookup)


@router.get("/changes", operation_id="listPictureChanges")
def list_picture_changes(
    request: Request, xid: str, paging: Paging, field: Literal["area"] = "area"
) -> m.PicturePage[m.ChangeItem]:
    """Page area evidence across the current exercise, newest receipt first."""

    def lookup(db, g, t):
        limit, cursor = paging
        query = request.query_params
        if any(len(query.getlist(key)) != 1 for key in query):
            raise invalid("query", "Supply each filter only once.")
        binding = checksum([request.state.user_id, request.url.path, sequence(db, g), field])
        secret = request.app.state.cursor_key
        marker = decode_cursor(cursor, binding, g, secret)
        # Receipt identifiers are unique within the generation. Read only page
        # subjects, then replay each once so points and late moves use the same
        # provenance rules as the individual record's history.
        source = """FROM dt_state_change h JOIN dt_report r ON r.id=h.cause_report_id
            AND r.exercise_id=h.exercise_id AND r.entity_id=h.entity_id
            WHERE h.exercise_id=? AND h.field_code=?"""
        total = db.execute("SELECT count(*) " + source, (g, field)).fetchone()[0]
        sql = "SELECT h.entity_id,h.id,r.receipt_seq " + source
        args = [g, field]
        if marker:
            sql += " AND r.receipt_seq<?"
            args.append(int(marker))
        rows = db.execute(sql + " ORDER BY r.receipt_seq DESC LIMIT ?", (*args, limit + 1)).fetchall()
        page = rows[:limit]
        selected = {row["id"] for row in page}
        events = {
            event["id"]: event
            for rid in {row["entity_id"] for row in page}
            for event in history(db, g, rid)
            if event["id"] in selected
        }
        next_key = (
            encode_cursor(binding, g, str(page[-1]["receipt_seq"]), secret) if len(rows) > limit else None
        )
        return dict(items=[events[r["id"]] for r in page], total=total, next_cursor=next_key)

    return _read(request, xid, lookup)


@router.get("/records/{rid}/evidence", operation_id="recordEvidence")
def evidence_panel(request: Request, xid: str, rid: str, paging: Paging) -> m.RecordEvidence:
    def lookup(db, g, t):
        _record(db, g, rid)
        return {
            **_page(request, db, g, evidence(db, g, rid), paging),
            "assumptions": assumptions(db, g, rid),
            "conflicts": conflicts(db, g, rid),
        }

    return _read(request, xid, lookup)


def _receipt_cutoff(clock, as_of_xt):
    try:
        return min(clock, instant(as_of_xt)) if as_of_xt is not None else clock
    except ValueError:
        raise invalid("as_of_xt", "Use a valid exercise timestamp with UTC offset.") from None


def _profile_history(db, g, cutoff, aid, association=None):
    # Non-positional status reports and unmatched entries still have an authored
    # area. Never substitute the entity's current area for that recorded value.
    code = area(db, g, aid)["code"] if aid else None
    return [
        row
        for row in reports(db, g, association=association, profile_cutoff=cutoff)
        if row.get("profile") and (code is None or row["profile"]["area"] == code)
    ]


@router.get("/reports", operation_id="listReports")
def list_reports(
    request: Request,
    xid: str,
    paging: Paging,
    association: Literal["resolved", "unresolved"] | None = None,
    area_id: str | None = None,
    profiles_only: bool = False,
    as_of_xt: str | None = None,
) -> m.PicturePage[m.OriginalReport]:
    def lookup(db, g, t):
        cutoff = _receipt_cutoff(t, as_of_xt)
        if profiles_only:
            rows = _profile_history(db, g, cutoff, area_id, association)
        else:
            rows = reports(db, g, association=association, area_id=area_id)
            if as_of_xt:
                rows = [r for r in rows if instant(r["received_xt"]) <= cutoff]
        return _page(request, db, g, rows, paging)

    return _read(request, xid, lookup)


@router.get("/reports/{id}", operation_id="getReport")
def report_detail(request: Request, xid: str, id: str) -> m.ReportDetail:
    def lookup(db, g, t):
        rows = reports(db, g, report_id=id)
        if not rows:
            raise missing()
        return rows[0]

    return _read(request, xid, lookup)


@router.get("/conflicts", operation_id="listConflicts")
def list_conflicts(
    request: Request, xid: str, paging: Paging, status: Literal["open", "closed", "all"] = "open"
) -> m.PicturePage[m.PictureConflict]:
    return _read(
        request, xid, lambda db, g, t: _page(request, db, g, conflicts(db, g, status=status), paging)
    )


@router.post("/records/{rid}/assumptions", operation_id="createAssumption")
def create_assumption(request: Request, xid: str, rid: str, body: m.Interpretation) -> m.AssumptionResult:
    data = body.model_dump()
    return _write(
        request,
        xid,
        "dt.assumption.record",
        "dt.assumption.recorded",
        data,
        lambda db, s, t, now: assume(db, s, rid, data, t, now),
    )


@router.get("/baselines", operation_id="listBaselines")
def list_baselines(request: Request, xid: str, paging: Paging) -> m.PicturePage[m.BaselineHeader]:
    return _read(request, xid, lambda db, g, t: _page(request, db, g, baselines(db, g), paging))


@router.get("/baselines/preview", operation_id="previewBaseline")
def preview_baseline(request: Request, xid: str) -> m.BaselinePreview:
    def preview(db, g, at):
        records, _, gaps = _snapshot(db, g, at, [])
        choices = db.execute(
            """SELECT a.id,a.entity_id,e.exercise_ref,a.field_code,a.value,a.reason,
            u.username AS author,a.adopted_xt FROM dt_assumption a JOIN dt_entity e ON e.id=a.entity_id
            JOIN core_user u ON u.id=a.adopted_by WHERE e.exercise_id=? AND e.in_scope=1
            AND NOT EXISTS(SELECT 1 FROM dt_assumption b WHERE b.supersedes_id=a.id)
            ORDER BY e.exercise_ref,a.field_code""",
            (g,),
        )
        return dict(
            clock_xt=iso(at),
            record_count=len(records),
            assumptions=[
                dict(
                    id=r["id"],
                    entity_id=r["entity_id"],
                    exercise_ref=r["exercise_ref"],
                    field_code=r["field_code"],
                    value=r["value"],
                    reason=r["reason"],
                    author=r["author"],
                    assumed_xt=iso(r["adopted_xt"]),
                )
                for r in choices
            ],
            gaps=[
                dict(gap, field_code="location" if gap["kind"] == "unspecified_location" else "availability")
                for gap in gaps
            ],
        )

    return _read(request, xid, preview)


@router.get("/baselines/{bid}", operation_id="getBaseline")
def get_baseline(request: Request, xid: str, bid: str) -> m.BaselineDetail:
    return _read(request, xid, lambda db, g, t: baseline(db, g, bid))


@router.post("/baselines", operation_id="createBaseline")
def create_baseline(request: Request, xid: str, body: m.BaselineInput) -> m.BaselineDetail:
    data = body.model_dump()
    if not data["business_inputs"]:
        # Retain the original retry fingerprint for existing unlinked requests.
        data.pop("business_inputs")
    return _write(
        request,
        xid,
        "dt.baseline.create",
        "dt.baseline.created",
        data,
        lambda db, s, t, now: capture(db, s, data, t, now, request=request),
    )


def _manual(db, g):
    if db.execute(
        """SELECT 1 FROM core_feed WHERE exercise_id=? AND state!='paused'
       UNION ALL SELECT 1 FROM core_feed_batch WHERE exercise_id=? AND state='pending'""",
        (g, g),
    ).fetchone():
        raise Problem(409, "FEED_ACTIVE", "Pause the feed and finish pending work first.")


@router.post("/clock", operation_id="changeClock")
def update_clock(
    request: Request, response: Response, xid: str, body: m.ClockCommand, if_match: Match = None
) -> m.ClockResult:
    def apply(db, scope, at, now):
        g = scope.generation
        row = _open(db, g)
        match_version(if_match, row["version"])
        _manual(db, g)
        if (
            body.action in ("advance", "run")
            and db.execute(
                "SELECT 1 FROM dt_execution WHERE exercise_id=? AND state='active'", (g,)
            ).fetchone()
        ):
            raise Problem(409, "EXECUTION_ACTIVE", "Resume the feed to advance an active execution.")
        if row["clock_state"] == "feed":
            raise Problem(409, "FEED_ACTIVE", "Pause the feed before changing the clock.")
        if (body.action == "advance") != (body.to_xt is not None):
            raise invalid("to_xt", "Only advance requires a target exercise time.")
        if body.action == "advance":
            try:
                target = instant(body.to_xt)
            except ValueError as exc:
                raise invalid("to_xt", str(exc)) from None
            if target < at:
                raise invalid("to_xt", "The clock cannot move backwards.", "CLOCK_BACKWARD")
            at = target
        mode = "running" if body.action == "run" else "paused"
        limit = approval_limit(db, g)
        if limit is not None and (at > limit or at == limit and mode == "running"):
            raise Problem(
                409, "APPROVAL_REQUIRED", "Approve a decision before continuing past the planning hold."
            )
        db.execute(
            """UPDATE dt_exercise SET clock_xt=?,clock_state=?,clock_anchor_at=?,version=version+1 WHERE id=?""",
            (at, mode, now if mode == "running" else None, g),
        )
        return dict(
            clock_xt=iso(at),
            clock_state=mode,
            version=row["version"] + 1,
            next_transition_xt=iso(next_transition(db, g, at)),
        )

    result = _write(request, xid, "dt.clock.control", "dt.clock.changed", body.model_dump(), apply)
    response.headers["ETag"] = f'"{result["version"]}"'
    return result


@router.get("/areas", operation_id="listAreas")
def list_areas(
    request: Request, xid: str, paging: Paging, domain: m.Domain | None = None
) -> m.PicturePage[m.AreaEntry]:
    return _read(request, xid, lambda db, g, t: _page(request, db, g, areas(db, g, t, domain), paging))


@router.get("/areas/{aid}/context", operation_id="getAreaContext")
def area_context(
    request: Request, xid: str, aid: str, paging: Paging, domain: m.Domain | None = None
) -> m.AreaContext:
    def lookup(db, g, t):
        area(db, g, aid)
        records = get_records(db, g, t, area_id=aid, domain=domain)
        originals = reports(db, g, area_id=aid)
        if domain:
            originals = [r for r in originals if r["domain"] == domain]
        return {
            **_page(request, db, g, records, paging),
            "reports": originals[:200],
            "report_total": len(originals),
        }

    return _read(request, xid, lookup)


@router.get("/areas/{aid}/layers", operation_id="getAreaLayers")
def area_layers(
    request: Request, xid: str, aid: str, paging: Paging, as_of_xt: str | None = None
) -> m.AreaLayers:
    """Return authored layers, with receipt-bounded history and a whole-area legend."""

    def lookup(db, g, t):
        cutoff = _receipt_cutoff(t, as_of_xt)
        rows = _profile_history(db, g, cutoff, aid)
        page = _page(request, db, g, rows, paging)
        counts = Counter(r["profile"]["layer"] for r in rows)
        labels = {
            "land": "Land",
            "air": "Air",
            "sea": "Sea",
            "imagery": "Imagery",
            "coverage": "Observation coverage",
            "communications": "Communications availability",
        }
        ids = [r["entity_id"] for r in page["items"] if r["entity_id"]]
        intervals = dict(
            db.execute(
                """SELECT x.id,t.reporting_interval_min FROM dt_entity x
               JOIN dt_record_type t ON t.exercise_id=x.exercise_id AND t.id=x.record_type_id
               WHERE x.exercise_id=? AND x.id IN (SELECT value FROM json_each(?))""",
                (g, json.dumps(ids)),
            )
        )
        for row in page["items"]:
            interval = intervals.get(row["entity_id"])
            age = max(0, cutoff - instant(row["observed_xt"]))
            row.update(
                age_ms=age,
                reporting_interval_min=interval,
                reporting_gap=None if interval is None else age > interval * 60_000,
            )
        return dict(
            **page,
            area_id=aid,
            as_of_xt=iso(cutoff),
            legend=[dict(layer=k, label=label, reports=counts[k]) for k, label in labels.items()],
        )

    return _read(request, xid, lookup)


@router.get("/areas/{aid}/scene", operation_id="getAreaScene")
def area_scene(request: Request, xid: str, aid: str) -> m.AreaScene:
    from .scenes import fragment

    def lookup(db, g, t):
        a = area(db, g, aid)
        manifest = fragment(db, g)
        scenes = manifest["scenes"]
        return dict(
            area_id=aid,
            name=a["name"],
            code=a["code"],
            boundary=json.loads(a["boundary_json"]),
            scene_id=scenes[0]["id"] if scenes else None,
            version=manifest["package_version"],
            records=get_records(db, g, t, area_id=aid),
            scenes=scenes,
            terrain_available=bool(a["terrain_file"]),
            fallback=manifest["fallback"],
        )

    return _read(request, xid, lookup)


@router.get(
    "/areas/{aid}/terrain",
    operation_id="getAreaTerrain",
    response_class=Response,
    responses={
        200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}
    },
)
def terrain(request: Request, xid: str, aid: str):
    from .scenes import asset

    def lookup(db, s):
        path = area(db, s.generation, aid)["terrain_file"]
        if not path:
            raise missing()
        return asset(db, s.generation, path.replace("/", "--"))

    return read(request, xid, lookup)


@router.get("/scenes/{id}/tracks", operation_id="sceneTracks")
def scene_tracks(
    request: Request,
    xid: str,
    id: str,
    from_xt: str,
    to_xt: str,
    paging: Paging,
    at_xt: str | None = None,
    include_history: bool = False,
) -> m.PicturePage[m.TrackPoint]:
    return _read(
        request,
        xid,
        lambda db, g, t: _page(
            request, db, g, tracks(db, g, id, t, from_xt, to_xt, at_xt, include_history), paging
        ),
    )


_UPDATE_HOLDS = {
    "approval_required": "A decision owner must approve a saved comparison before execution.",
    "execution_required": "Resume the feed to start the approved attempt, then pause before applying.",
    "new_attempt_required": "Start another authorised attempt from Decisions before applying.",
    "window_passed": "The reports precede the attempt. Review the execution history before continuing.",
}


def _update_binding(db, g, at, row):
    """Describe only prerequisites, without disclosing the contents of future observations."""
    if row["applied_at"] is not None or not row["outcomes"]:
        return {}
    bound = [o for o in json.loads(row["outcomes"]) if o.get("binding") == "active"]
    if not bound:
        return {}
    attempt = db.execute(
        """SELECT x.id,x.state,x.started_xt FROM dt_execution x
           JOIN core_feed f ON f.exercise_id=x.exercise_id
           WHERE x.exercise_id=? AND f.scenario_code!='EX-NORTH-01'
           ORDER BY x.rowid DESC LIMIT 1""",
        (g,),
    ).fetchone()
    active = attempt and attempt["state"] == "active"
    # An authorised late receipt can move its receipt time, never its completion time.
    if any(instant(o["completed_xt"]) < (attempt["started_xt"] if active else at) for o in bound):
        return {"apply_blocker": "window_passed"}
    if active:
        return {"execution_id": attempt["id"]}
    if attempt:
        return {"apply_blocker": "new_attempt_required"}
    from .decisions.comparison import head

    return {"apply_blocker": "execution_required" if head(db, g, at) else "approval_required"}


def _updates(db, g, at):
    return [
        dict(
            id=r["id"],
            name=r["name"],
            sequence_no=r["sequence_no"],
            effective_xt=iso(r["effective_xt"]),
            applied_at=iso(r["applied_at"]),
            version=r["version"],
            report_count=r["report_count"],
            summary=f"{r['name']} · {r['report_count']} prepared reports",
            validation_status="verified",
            **_update_binding(db, g, at, r),
        )
        for r in db.execute(
            """
        SELECT id,name,sequence_no,effective_xt,applied_at,version,
               json_array_length(payload_json,'$.reports') report_count,
               json_extract(payload_json,'$.outcomes') outcomes
        FROM dt_package_update WHERE exercise_id=?
            AND coalesce(json_extract(payload_json,'$.mode'),'prepared')='prepared'
        ORDER BY sequence_no""",
            (g,),
        )
    ]


@router.get("/updates", operation_id="listUpdates")
def updates(request: Request, xid: str, paging: Paging) -> m.PicturePage[m.PreparedUpdate]:
    return _read(request, xid, lambda db, g, t: _page(request, db, g, _updates(db, g, t), paging))


@router.post("/updates/{uid}/apply", operation_id="applyUpdate")
def apply_update(
    request: Request,
    response: Response,
    xid: str,
    uid: str,
    if_match: Match = None,
    body: m.ApplyUpdateRequest | None = None,
) -> m.AppliedUpdate:
    def apply(db, scope, at, now):
        g = scope.generation
        _manual(db, g)
        if db.execute(
            "SELECT 1 FROM dt_run WHERE exercise_id=? AND status IN ('queued','running')", (g,)
        ).fetchone():
            raise Problem(
                409, "PENDING_WORK", "Wait for pending projections to finish before applying an update."
            )
        updates = _updates(db, g, at)
        item = next((u for u in updates if u["id"] == uid), None)
        if not item:
            raise missing()
        match_version(if_match, item["version"])
        if item != next((u for u in updates if u["applied_at"] is None), None):
            raise Problem(409, "UPDATE_ORDER", "Apply the next pending update.")
        if body and body.execution_id and body.execution_id != item.get("execution_id"):
            raise Problem(409, "UPDATE_ATTEMPT_CHANGED", "Refresh and check the execution attempt again.")
        if blocker := item.get("apply_blocker"):
            raise Problem(409, "UPDATE_" + blocker.upper(), _UPDATE_HOLDS[blocker])
        payload = json.loads(
            db.execute(
                "SELECT payload_json FROM dt_package_update WHERE id=? AND exercise_id=?", (uid, g)
            ).fetchone()[0]
        )
        target = max(
            at, instant(item["effective_xt"]), *(instant(r["received_xt"]) for r in payload["reports"])
        )
        limit = approval_limit(db, g)
        if limit is not None and target > limit:
            raise Problem(409, "APPROVAL_REQUIRED", "Start the approved execution before continuing.")
        if (
            target > at
            and db.execute(
                """SELECT 1 FROM dt_execution x JOIN core_feed f ON f.exercise_id=x.exercise_id
            WHERE x.exercise_id=? AND x.state='active' AND f.scenario_code='EX-NORTH-01'""",
                (g,),
            ).fetchone()
        ):
            raise Problem(409, "EXECUTION_ACTIVE", "Resume the feed before applying a later update.")
        # Check the original file bindings before moving late receipts. Otherwise an
        # invalid outcome that happens to name the current clock could become valid.
        if payload.get("outcomes"):
            from .picture_import import _validate_outcomes

            try:
                _validate_outcomes(payload)
            except KeyError, TypeError, ValueError:
                raise invalid(
                    "outcomes", "Invalid completion or source metadata.", "INVALID_OUTCOME"
                ) from None
        # Move a late report and its matching outcome together. Keep the original
        # observation, completion and package payload unchanged.
        for row in (*payload["reports"], *payload.get("outcomes", [])):
            if "received_xt" not in row:
                continue
            if instant(row["received_xt"]) < at:
                row["received_xt"] = iso(at)
        ingest(
            db, g, payload["reports"], actor=scope.actor, now=now, receipt_xt=target, package_update_id=uid
        )
        from .decisions.executions import record_outcome

        for outcome in payload.get("outcomes", []):
            record_outcome(db, g, outcome, update_id=uid)
        if payload.get("outcomes"):
            # Finish only when every planned activity has a bound observation. North
            # Hall's authored branches finish solely on their final feed confirmation.
            db.execute(
                """UPDATE dt_execution AS x SET state='completed',finished_xt=?
                 WHERE x.exercise_id=? AND x.state='active'
                 AND NOT EXISTS (SELECT 1 FROM core_feed f WHERE f.exercise_id=x.exercise_id
                                 AND f.scenario_code='EX-NORTH-01')
                 AND NOT EXISTS (SELECT 1 FROM dt_run_activity a WHERE a.run_id=x.run_id
                     AND NOT EXISTS (SELECT 1 FROM dt_outcome o WHERE o.execution_id=x.id AND
                                     o.activity_code=a.activity_code AND o.completed_xt IS NOT NULL))""",
                (target, g),
            )
        db.execute(
            "UPDATE dt_package_update SET applied_at=?,applied_by=?,version=version+1 WHERE id=?",
            (now, scope.actor, uid),
        )
        db.execute(
            """UPDATE dt_exercise SET clock_xt=?,clock_anchor_at=CASE WHEN clock_state='running' THEN ? END,
            version=version+1 WHERE id=?""",
            (target, now, g),
        )
        return dict(
            item,
            applied_at=iso(now),
            version=item["version"] + 1,
            clock_xt=iso(target),
            imported_count=len(payload["reports"]),
        )

    intent = body.model_dump(exclude_none=True) if body else {}
    result = _write(request, xid, "dt.update.apply", "dt.update.applied", intent, apply)
    response.headers["ETag"] = f'"{result["version"]}"'
    return result
