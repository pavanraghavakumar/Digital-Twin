"""Durable per-generation reservations. Only confirm publishes staged reports and exercise time."""

import hashlib
import json
import secrets
from contextlib import closing
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Request

from aimi.core.archives.files import ArchiveError
from aimi.core.auth.session import session
from aimi.core.db import audit, connect, immediate
from aimi.core.http import Problem, Strict
from aimi.core.http.operations import match_version, utc_iso
from aimi.core.permissions import SERVICE_ID, access_scope, grants

from .access import change, emit, invalid, missing, read, seq
from .contracts import (
    Assignments,
    Batch,
    Cancel,
    Confirmation,
    FeedStatus,
    LeaseProof,
    Ordinary,
    Part,
    PausePoints,
    ReportImport,
    Speed,
    StagedPart,
)
from .decisions.executions import interval, pin, record_outcome, schedule
from .packages import file_bytes
from .picture import clock_now, ingest, validate_report
from .picture_import import scenario

router = APIRouter(tags=["feed"])
PATH = "/dt/exercises/{xid}"
CONTROL = "dt.feed.control"
RUN = "dt.feed.run"
LEASE_MS = 30_000
PART_SIZE = 128


def signature(data):
    return hashlib.sha256(
        json.dumps(data, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def check_scenario(request, xid):
    """Read immutable content without a writer lock. Compare against the stored scenario, including silent intervals."""

    def verify(db, scope):
        p = db.execute(
            """SELECT p.* FROM dt_package p JOIN dt_exercise e ON e.package_id=p.id WHERE e.id=?""",
            (scope.generation,),
        ).fetchone()
        files = json.loads(p["manifest_json"]).get("files", {})
        if not isinstance(files, dict) or "exercise.json" not in files:
            return {"valid": False}
        root = Path(request.app.state.db_path).parent / "content" / p["id"]
        try:
            config = json.loads(file_bytes(root, "exercise.json", files["exercise.json"]))
            if "updates.json" in files:
                updates = json.loads(file_bytes(root, "updates.json", files["updates.json"]))
            else:
                updates = [
                    json.loads(file_bytes(root, n, files[n]))
                    for n in sorted(files)
                    if n.startswith("updates/")
                ]
            installed = [
                json.loads(r[0])
                for r in db.execute(
                    """SELECT payload_json FROM dt_package_update
                            WHERE exercise_id=? ORDER BY sequence_no""",
                    (scope.generation,),
                )
            ]
            if config["code"] == "EX-NORTH-01" and "executions/north.json" in files:
                updates.append(
                    json.loads(file_bytes(root, "executions/north.json", files["executions/north.json"]))
                )
            f = state(db, scope.generation)
            return {
                "valid": signature(installed) == signature(updates)
                and f["scenario_code"] == config["code"]
                and f["scenario_seed"] == config.get("scenario_seed", 1)
            }
        except OSError, ArchiveError, TypeError, ValueError, KeyError:
            return {"valid": False}

    return read(request, xid, verify, RUN)["valid"]


def block(db, s):
    db.execute("UPDATE core_feed SET state='blocked',version=version+1 WHERE exercise_id=?", (s.generation,))
    return {"blocked": True}


def delivered(result):
    if result.get("blocked"):
        raise Problem(
            409, "SCENARIO_CHANGED", "Restore the verified scenario before resuming this assignment."
        )
    return result


def ingestion_access(db, s):
    access_scope(
        db,
        user_id=s.actor,
        permission="dt.report.ingest",
        scope_id=s.scope_id,
        correlation_id=s.correlation_id,
        operation_id=s.operation_id,
        generation=s.generation,
    )


def require(condition, code="INVALID_FEED_STATE", message="Refresh the feed state before retrying."):
    if not condition:
        raise Problem(409, code, message)


def state(db, g):
    f = db.execute(
        """SELECT f.*,e.clock_xt,e.status,e.start_xt,e.clock_state,e.package_id,p.package_version
       FROM core_feed f JOIN dt_exercise e ON e.id=f.exercise_id JOIN dt_package p ON p.id=e.package_id
       WHERE f.exercise_id=?""",
        (g,),
    ).fetchone()
    if not f:
        missing()
    return f


def pending(db, g):
    return db.execute(
        "SELECT * FROM core_feed_batch WHERE exercise_id=? AND state='pending'", (g,)
    ).fetchone()


def by_id(db, g, bid):
    batch = db.execute("SELECT * FROM core_feed_batch WHERE exercise_id=? AND id=?", (g, bid)).fetchone()
    if not batch:
        missing()
    return batch


def absent(db, b):
    present = {p[0] for p in db.execute("SELECT part_no FROM core_feed_part WHERE batch_id=?", (b["id"],))}
    return [i for i in range(1, b["expected_parts"] + 1) if i not in present]


def calendar_offset(db, f):
    """Map immutable exercise instants to the first Start on the local calendar.

    A restored generation carries its original signed batch. Existing stories
    without an anchor keep their original clock, including on resume.
    """
    if not f["scenario_code"].startswith("EX-AI-"):
        return None
    g = f["exercise_id"]
    if f["batch_no"]:
        first = db.execute(
            """SELECT json_extract(manifest_json,'$.calendar_offset_ms') FROM core_feed_batch
               WHERE exercise_id=? AND batch_no=1 AND state='confirmed'""",
            (g,),
        ).fetchone()
        return first[0] if first else None
    anchor = db.execute(
        """SELECT occurred_at,exercise_xt FROM core_audit_event
           WHERE exercise_id=? AND action='dt.feed.calendar' ORDER BY seq LIMIT 1""",
        (g,),
    ).fetchone()
    if anchor:
        return anchor[0] // 1000 * 1000 - anchor[1]
    # A newly published exercise has a dated schedule even before its first
    # feed batch. Opening it or freezing a baseline must not change time zones.
    dated = db.execute(
        """SELECT 1 FROM core_audit_event WHERE exercise_id=? AND action='dt.creator.published'
           AND exercise_xt=? LIMIT 1""",
        (g, f["start_xt"]),
    ).fetchone()
    return 0 if dated else None


def pause_times(f):
    if not f["pause_points_on"]:
        return []
    return [int(datetime.fromisoformat(t).timestamp() * 1000) for t in json.loads(f["pause_rules_json"])]


def status(db, g, now):
    f = state(db, g)
    b = pending(db, g)
    last = db.execute(
        """SELECT max(r.confirmed_at) FROM core_feed_receipt r JOIN core_feed_batch b
                        ON b.id=r.batch_id WHERE b.exercise_id=?""",
        (g,),
    ).fetchone()[0]
    contact = f["last_contact_real_at"]
    stalled = f["state"] in ("running", "pausing", "awaiting_confirmation") and (
        contact is None or now - contact >= 10000
    )
    error = None
    if stalled:
        assigned = any(
            grant["generation"] == g and {RUN, "dt.report.ingest"} <= set(grant["permissions"])
            for grant in grants(db, SERVICE_ID)
        )
        error = (
            "Feed not responding"
            if assigned
            else "The feed service needs an active assignment for this exercise."
        )
    elif f["state"] == "blocked":
        error = "Check scenario and retry"
    offset = calendar_offset(db, f)
    stop = min((t for t in pause_times(f) if t > f["clock_xt"]), default=None) if offset is not None else None
    return dict(
        data_origin="synthetic",
        generation=g,
        seq=seq(db, g),
        version=f["version"],
        state=f["state"],
        speed=f["speed"],
        pause_points_on=bool(f["pause_points_on"]),
        clock_xt=utc_iso(clock_now(db, g, now)),
        calendar_offset_ms=offset,
        next_pause_xt=utc_iso(stop) if stop is not None else None,
        last_contact_at=utc_iso(contact) if contact is not None else None,
        last_confirmed_at=utc_iso(last) if last is not None else None,
        items_sent=f["items_sent"],
        batch_no=f["batch_no"],
        not_responding=stalled,
        pending_id=b["id"] if b else None,
        pending={
            "id": b["id"],
            "from_xt": utc_iso(b["from_xt"]),
            "to_xt": utc_iso(b["to_xt"]),
            "missing_parts": absent(db, b),
        }
        if b
        else None,
        error=error,
    )


@router.get(PATH + "/feed", operation_id="getFeed", response_model=FeedStatus)
def get_feed(request: Request, xid: str):
    return read(
        request,
        xid,
        lambda db, s: status(db, s.generation, request.app.state.now()),
        ("dt.exercise.read", CONTROL),
    )


def control(request, xid, command, body):
    def update(db, s):
        g = s.generation
        f = state(db, g)
        match_version(request.headers.get("If-Match"), f["version"])
        now = request.app.state.now()
        if command == "start":
            require(f["state"] in ("paused", "blocked"), "FEED_NOT_PAUSED")
            require(
                f["status"] == "open" and f["clock_state"] != "running",
                "EXERCISE_NOT_READY",
                "Open the exercise and pause the manual clock first.",
            )
            if f["scenario_code"] == "EX-NORTH-01" and f["clock_xt"] >= f["start_xt"] + 1800000:
                pin(db, s, f["clock_xt"])
            elif (
                f["scenario_code"] != "EX-NORTH-01"
                and db.execute(
                    "SELECT 1 FROM dt_decision WHERE exercise_id=? AND decided_xt<=?", (g, f["clock_xt"])
                ).fetchone()
            ):
                pin(db, s, f["clock_xt"])
            if (
                f["scenario_code"] == "EX-NORTH-01"
                and f["pause_points_on"]
                and f["clock_xt"] == f["start_xt"] + 1440000
            ):
                require(
                    not db.execute(
                        """SELECT 1 FROM dt_conflict c JOIN dt_entity e ON e.id=c.entity_id
                    WHERE e.exercise_id=? AND c.closed_xt IS NULL AND NOT EXISTS(
                    SELECT 1 FROM dt_assumption a WHERE a.conflict_id=c.id)""",
                        (g,),
                    ).fetchone(),
                    "ASSUMPTION_REQUIRED",
                    "Record a working assumption for the conflict before resuming.",
                )
            # Manual clock exercises may intentionally skip scripted reports.
            # Never silently continue an automated story after a missed receipt.
            last = db.execute(
                """SELECT coalesce(max(to_xt),?) FROM core_feed_batch
                   WHERE exercise_id=? AND state='confirmed'""",
                (f["start_xt"], g),
            ).fetchone()[0]
            require(
                last == f["clock_xt"] or not scenario(db, g, last, f["clock_xt"]),
                "SCENARIO_GAP",
                "The manual clock passed scheduled reports. Continue manually or reset this exercise before starting the feed.",
            )
            if (
                f["last_contact_real_at"] is None
                and f["scenario_code"].startswith("EX-AI-")
                and f["clock_xt"] == f["start_xt"]
                and not db.execute("SELECT 1 FROM dt_baseline WHERE exercise_id=? LIMIT 1", (g,)).fetchone()
            ):
                audit(
                    db,
                    action="dt.feed.calendar",
                    object_type="exercise",
                    object_id=xid,
                    actor=s.actor,
                    role=s.role,
                    scope_id=xid,
                    generation=g,
                    exercise_xt=f["clock_xt"],
                    now=now,
                    correlation_id=s.correlation_id,
                    operation_id=s.operation_id,
                )
            db.execute(
                "UPDATE core_feed SET state='running',last_contact_real_at=?,version=version+1 WHERE exercise_id=?",
                (now, g),
            )
            db.execute("UPDATE dt_exercise SET clock_state='feed' WHERE id=?", (g,))
        elif command == "pause":
            has_pending = pending(db, g) is not None
            db.execute(
                "UPDATE core_feed SET state=?,version=version+1 WHERE exercise_id=?",
                ("pausing" if has_pending else "paused", g),
            )
            if not has_pending:
                db.execute(
                    "UPDATE dt_exercise SET clock_state='paused' WHERE id=? AND clock_state='feed'", (g,)
                )
        elif command == "speed":
            db.execute("UPDATE core_feed SET speed=?,version=version+1 WHERE exercise_id=?", (body.speed, g))
        else:
            db.execute(
                "UPDATE core_feed SET pause_points_on=?,version=version+1 WHERE exercise_id=?",
                (int(body.enabled), g),
            )
        return status(db, g, now)

    return change(request, xid, CONTROL, "dt.feed." + command, body.model_dump() if body else {}, update)


@router.post(PATH + "/feed/start", operation_id="startFeed", response_model=FeedStatus)
def start(request: Request, xid: str, body: Strict | None = None):
    return control(request, xid, "start", body)


@router.post(PATH + "/feed/pause", operation_id="pauseFeed", response_model=FeedStatus)
def pause(request: Request, xid: str, body: Strict | None = None):
    return control(request, xid, "pause", body)


@router.put(PATH + "/feed/speed", operation_id="setFeedSpeed", response_model=FeedStatus)
def speed(request: Request, xid: str, body: Speed):
    return control(request, xid, "speed", body)


@router.put(PATH + "/feed/pause-points", operation_id="setPausePoints", response_model=FeedStatus)
def points(request: Request, xid: str, body: PausePoints):
    return control(request, xid, "pause_points", body)


@router.get("/dt/feed/assignments", operation_id="getFeedAssignments", response_model=Assignments)
def assignments(request: Request):
    def listing(db):
        if session(db, request)["user_id"] != SERVICE_ID:
            raise Problem(403, "PERMISSION_DENIED", "Service identity required.")
        active = [gr for gr in grants(db, SERVICE_ID) if RUN in gr["permissions"]]
        items = []
        for gr in active:
            row = db.execute(
                """SELECT f.state,f.batch_no,b.id AS pending_id FROM core_feed f JOIN dt_exercise e
                ON f.exercise_id=e.id LEFT JOIN core_feed_batch b ON b.exercise_id=f.exercise_id AND b.state='pending'
                WHERE f.exercise_id=? AND e.status='open' AND f.state IN ('running','pausing','awaiting_confirmation')""",
                (gr["generation"],),
            ).fetchone()
            if row:
                items.append(dict(row) | {"id": gr["scope_id"], "generation": gr["generation"]})
        return {"items": items}

    with closing(connect(request.app.state.db_path)) as db:
        return immediate(db, listing, correlation_id=request.state.correlation_id)


def batch_data(db, b):
    receipt = db.execute("SELECT receipt_json FROM core_feed_receipt WHERE batch_id=?", (b["id"],)).fetchone()
    return dict(
        id=b["id"],
        state=b["state"],
        batch_no=b["batch_no"],
        attempt=b["attempt"],
        digest=b["digest"],
        from_xt=utc_iso(b["from_xt"]),
        to_xt=utc_iso(b["to_xt"]),
        lease_until_at=utc_iso(b["lease_until_at"]),
        lease_token=b["lease_token"] if b["state"] == "pending" else None,
        missing_parts=absent(db, b),
        manifest=json.loads(b["manifest_json"]),
        receipt=json.loads(receipt[0]) if receipt else None,
    )


@router.get(PATH + "/feed/batches/{bid}", operation_id="getFeedBatch", response_model=Batch)
def get_batch(request: Request, xid: str, bid: str):
    return read(request, xid, lambda db, s: batch_data(db, by_id(db, s.generation, bid)), RUN)


def make_manifest(db, f, g, key, now):
    start = f["clock_xt"]
    offset = calendar_offset(db, f)
    timing = {}
    if offset is None:
        end = start + 90000 * f["speed"]
    else:
        # Use actual elapsed time between reservations, excluding paused time
        # and service outages. Transfer latency must not accumulate as drift.
        previous = db.execute(
            """SELECT json_extract(b.manifest_json,'$.reserved_at'),r.confirmed_at
               FROM core_feed_batch b JOIN core_feed_receipt r ON r.batch_id=b.id
               WHERE b.exercise_id=? AND b.batch_no=? AND b.state='confirmed'""",
            (g, f["batch_no"]),
        ).fetchone()
        since = f["last_contact_real_at"]
        if previous and previous[1] == since and previous[0] is not None:
            since = previous[0]
        elapsed = now - since
        require(elapsed > 0, "FEED_INTERVAL_PENDING", "Wait for the next exercise clock interval.")
        if elapsed >= 10_000:
            elapsed = f["interval_ms"]
        end = start + elapsed * f["speed"]
        timing = {"calendar_offset_ms": offset, "reserved_at": now}
    execution = db.execute(
        """SELECT x.id,r.completion_xt FROM dt_execution x JOIN dt_run r ON r.id=x.run_id
                    WHERE x.exercise_id=? AND x.state='active' ORDER BY x.started_xt DESC LIMIT 1""",
        (g,),
    ).fetchone()
    stops = []
    if f["scenario_code"] == "EX-YARD-01" and f["pause_points_on"]:
        stops.append(f["start_xt"] + 2_700_000)
    if f["scenario_code"] == "EX-NORTH-01":
        approval = f["start_xt"] + 1800000
        if start >= approval and not execution:
            require(False, "APPROVAL_REQUIRED", "Approve a decision before continuing.")
        if not execution:
            stops.append(approval)
        if f["pause_points_on"]:
            stops.extend([f["start_xt"] + 1440000, approval])
    if execution:
        _, _, finish = schedule(db, g, execution[0])
        if finish is not None:
            stops.append(finish)
    stops.extend(pause_times(f))
    old = db.execute(
        """SELECT * FROM core_feed_batch WHERE exercise_id=? AND batch_no=? AND state='cancelled'
                      AND from_xt=? ORDER BY attempt DESC LIMIT 1""",
        (g, f["batch_no"] + 1, start),
    ).fetchone()
    end = old["to_xt"] if old else min([end] + [stop for stop in stops if stop > start])
    rows, outcomes, _ = interval(db, g, execution[0] if execution else None, start, end)
    refs = [r["source"] + "/" + r["external_ref"] for r in rows]
    require(len(set(refs)) == len(refs), "INVALID_MANIFEST")
    return {
        **timing,
        "generation": g,
        "scenario": f["scenario_code"],
        "version": f["package_version"],
        "seed": f["scenario_seed"],
        "execution_id": execution[0] if execution else None,
        "from_xt": start,
        "to_xt": end,
        "batch_no": f["batch_no"] + 1,
        "attempt": old["attempt"] + 1 if old else 1,
        "pause": end in stops,
        "event_ids": refs,
        "reports": rows,
        "outcomes": outcomes,
        "part_size": PART_SIZE,
        "key": key,
    }


@router.post(PATH + "/feed/next", operation_id="reserveFeedBatch", response_model=Batch)
def reserve(request: Request, xid: str, body: Strict | None = None):
    valid = check_scenario(request, xid)

    def take(db, s):
        g = s.generation
        f = state(db, g)
        now = request.app.state.now()
        key = signature(request.headers["Idempotency-Key"])
        prior = db.execute(
            """SELECT * FROM core_feed_batch WHERE exercise_id=? AND json_extract(manifest_json,'$.key')=?
                            ORDER BY batch_no DESC LIMIT 1""",
            (g, key),
        ).fetchone()
        if prior and prior["state"] != "pending":
            return batch_data(db, prior)
        require(
            f["status"] == "open" and f["state"] in ("running", "pausing", "awaiting_confirmation"),
            "FEED_PAUSED",
        )
        if not valid:
            emit(db, g, "dt.feed.blocked", xid, now)
            return block(db, s)
        b = pending(db, g)
        if b:
            require(b["lease_owner"] == s.actor or b["lease_until_at"] <= now, "LEASE_LOST")
            bid = b["id"]
            if b["lease_until_at"] <= now:
                db.execute(
                    "UPDATE core_feed_batch SET lease_token=?,lease_owner=?,lease_until_at=? WHERE id=?",
                    (secrets.token_urlsafe(), s.actor, now + LEASE_MS, bid),
                )
        else:
            require(f["state"] == "running", "FEED_PAUSED")
            m = make_manifest(db, f, g, key, now)
            bid = str(uuid4())
            count = len(m["reports"])
            db.execute(
                """INSERT INTO core_feed_batch(id,exercise_id,batch_no,attempt,from_xt,to_xt,execution_id,
                       lease_owner,lease_token,lease_until_at,expected_parts,expected_count,manifest_json,digest,state)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending')""",
                (
                    bid,
                    g,
                    m["batch_no"],
                    m["attempt"],
                    m["from_xt"],
                    m["to_xt"],
                    m["execution_id"],
                    s.actor,
                    secrets.token_urlsafe(),
                    now + LEASE_MS,
                    max(1, (count + PART_SIZE - 1) // PART_SIZE),
                    count,
                    json.dumps(m),
                    signature(m),
                ),
            )
        db.execute("UPDATE core_feed SET last_contact_real_at=? WHERE exercise_id=?", (now, g))
        return batch_data(db, by_id(db, g, bid))

    return delivered(change(request, xid, RUN, "dt.feed.reserve", {}, take, publish=False, cache=False))


def leased_batch(db, s, bid, proof, now):
    b = by_id(db, s.generation, bid)
    require(
        b["lease_owner"] == s.actor
        and secrets.compare_digest(b["lease_token"].encode(), proof.lease_token.encode())
        and b["attempt"] == proof.attempt
        and b["digest"] == proof.digest,
        "LEASE_LOST",
    )
    require(b["state"] == "pending" and b["lease_until_at"] > now, "LEASE_LOST")
    return b


def authorized_batch(db, s, bid, proof, now):
    b = leased_batch(db, s, bid, proof, now)
    f = state(db, s.generation)
    require(
        f["status"] == "open" and f["state"] in ("running", "pausing", "awaiting_confirmation"), "FEED_PAUSED"
    )
    manifest = json.loads(b["manifest_json"])
    execution = db.execute(
        "SELECT id FROM dt_execution WHERE exercise_id=? AND state='active' ORDER BY started_xt DESC LIMIT 1",
        (s.generation,),
    ).fetchone()
    require(
        signature(manifest) == b["digest"]
        and manifest["generation"] == b["exercise_id"] == s.generation
        and manifest["scenario"] == f["scenario_code"]
        and manifest["version"] == f["package_version"]
        and manifest["seed"] == f["scenario_seed"]
        and manifest["part_size"] == PART_SIZE
        and len(manifest["reports"]) == len(manifest["event_ids"]) == b["expected_count"]
        and max(1, (b["expected_count"] + PART_SIZE - 1) // PART_SIZE) == b["expected_parts"]
        and all(
            manifest[field] == b[field]
            for field in ("attempt", "from_xt", "to_xt", "batch_no", "execution_id")
        )
        and b["execution_id"] == (execution[0] if execution else None)
        and b["from_xt"] == f["clock_xt"]
        and b["batch_no"] == f["batch_no"] + 1,
        "INVALID_MANIFEST",
    )
    return b, manifest


def expected(m, part):
    start = (part - 1) * m["part_size"]
    span = slice(start, start + m["part_size"])
    return m["event_ids"][span], m["reports"][span]


@router.post(PATH + "/reports", operation_id="submitReports", response_model=ReportImport | StagedPart)
def reports(request: Request, xid: str, body: Part | Ordinary | list[object]) -> dict:
    if not isinstance(body, Part):
        rows = body if isinstance(body, list) else body.reports

        def submit(db, s):
            now = request.app.state.now()
            if s.actor == SERVICE_ID:
                raise Problem(403, "PERMISSION_DENIED", "A reservation is required for service publication.")
            current = state(db, s.generation)
            require(
                current["status"] == "open", "EXERCISE_CLOSED", "Open the exercise before sending reports."
            )
            require(
                current["state"] == "paused" and not pending(db, s.generation),
                "FEED_ACTIVE",
                "Finish pending work and pause the feed before importing reports.",
            )
            return ingest(
                db,
                s.generation,
                rows,
                actor=s.actor,
                now=now,
                atomic=False,
                receipt_xt=clock_now(db, s.generation, now),
            )

        return change(request, xid, "dt.report.ingest", "dt.report.submitted", rows, submit)

    def guard(db, s):
        ingestion_access(db, s)
        authorized_batch(db, s, body.batch_id, body, request.app.state.now())

    def stage(db, s):
        now = request.app.state.now()
        b, m = authorized_batch(db, s, body.batch_id, body, now)
        ids, rows = expected(m, body.part_no)
        require(
            body.part_no <= b["expected_parts"]
            and ids == body.event_ids
            and signature(rows) == body.checksum
            and signature(body.reports) == body.checksum,
            "PART_MISMATCH",
            "Correct the part and resend it.",
        )
        try:
            for row in rows:
                validate_report(db, s.generation, row)
        except ValueError:
            invalid("Invalid report in this part.", "reports")
        db.execute(
            """INSERT OR IGNORE INTO core_feed_part VALUES(?,?,?,?,?)""",
            (b["id"], body.part_no, body.checksum, json.dumps(rows), now),
        )
        saved = db.execute(
            "SELECT digest FROM core_feed_part WHERE batch_id=? AND part_no=?", (b["id"], body.part_no)
        ).fetchone()
        require(saved[0] == body.checksum, "PART_MISMATCH")
        missing_parts = absent(db, b)
        db.execute(
            """UPDATE core_feed SET last_contact_real_at=?,state=CASE WHEN ? AND state='running'
                      THEN 'awaiting_confirmation' ELSE state END WHERE exercise_id=?""",
            (now, int(not missing_parts), s.generation),
        )
        return {"batch_id": b["id"], "staged": body.part_no, "missing_parts": missing_parts}

    return change(
        request,
        xid,
        RUN,
        "dt.feed.staged",
        body.model_dump(),
        stage,
        publish=False,
        durable=True,
        guard=guard,
    )


@router.post(
    PATH + "/feed/batches/{bid}/confirm", operation_id="confirmFeedBatch", response_model=Confirmation
)
def confirm(request: Request, xid: str, bid: str, body: LeaseProof):
    valid = check_scenario(request, xid)

    def commit(db, s):
        g = s.generation
        now = request.app.state.now()
        b = by_id(db, g, bid)
        if b["state"] == "confirmed":
            require(
                body.digest == b["digest"]
                and b["lease_owner"] == s.actor
                and body.attempt == b["attempt"]
                and b["lease_token"] == body.lease_token,
                "LEASE_LOST",
            )
            return batch_data(db, b)["receipt"]
        b, m = authorized_batch(db, s, bid, body, now)
        require(not absent(db, b), "INCOMPLETE_BATCH", "Resume the missing parts before confirming.")
        if not valid:
            emit(db, g, "dt.feed.blocked", bid, now)
            return block(db, s)
        expected_rows, outcomes, finish = interval(db, g, b["execution_id"], b["from_xt"], b["to_xt"])
        require(
            signature(expected_rows) == signature(m["reports"])
            and signature(outcomes) == signature(m.get("outcomes", [])),
            "SCENARIO_CHANGED",
        )
        f = state(db, g)
        parts = db.execute(
            "SELECT * FROM core_feed_part WHERE batch_id=? ORDER BY part_no", (bid,)
        ).fetchall()
        require(len(parts) == b["expected_parts"], "PART_MISMATCH")
        for part in parts:
            rows = json.loads(part["staged_json"])
            require(
                signature(rows) == part["digest"] == signature(expected(m, part["part_no"])[1]),
                "PART_MISMATCH",
            )
            if rows:
                ingest(db, g, rows, actor=s.actor, now=now, batch_id=bid)
        for item in outcomes:
            record_outcome(db, g, item, batch_id=bid)
        if finish is not None and b["to_xt"] == finish:
            require(
                db.execute(
                    """UPDATE dt_execution SET state='completed',finished_xt=?
                     WHERE id=? AND exercise_id=? AND state='active'""",
                    (finish, b["execution_id"], g),
                ).rowcount
                == 1,
                "INVALID_EXECUTION",
            )
        require(b["lease_until_at"] > request.app.state.now(), "LEASE_LOST")
        paused = m["pause"] or f["state"] == "pausing" or b["to_xt"] == finish
        db.execute(
            "UPDATE dt_exercise SET clock_xt=?,clock_state=? WHERE id=?",
            (b["to_xt"], "paused" if paused else "feed", g),
        )
        db.execute(
            """UPDATE core_feed SET state=?,batch_no=?,items_sent=items_sent+?,
                      last_contact_real_at=?,version=version+1 WHERE exercise_id=?""",
            ("paused" if paused else "running", b["batch_no"], b["expected_count"], now, g),
        )
        db.execute("UPDATE core_feed_batch SET state='confirmed' WHERE id=?", (bid,))
        event = emit(db, g, "dt.feed.confirmed", bid, now)
        receipt = dict(
            id=bid,
            generation=g,
            batch_no=b["batch_no"],
            count=b["expected_count"],
            clock_xt=utc_iso(b["to_xt"]),
            state="paused" if paused else "running",
            seq=event,
            data_origin="synthetic",
        )
        db.execute(
            "INSERT INTO core_feed_receipt VALUES(?,?,?,?,?)",
            (bid, now, b["to_xt"], event, json.dumps(receipt)),
        )
        return receipt

    result = delivered(
        change(
            request,
            xid,
            RUN,
            "dt.feed.confirmed",
            body.model_dump(),
            commit,
            publish=False,
            durable=True,
            guard=ingestion_access,
            cache=valid,
        )
    )
    # Wake only after the transaction has committed. A wake carries no report
    # contents and a replay is harmless because streams keep their own cursors.
    request.app.state.feed_changes.confirmed(xid, result["generation"])
    return result


@router.post(PATH + "/feed/batches/{bid}/cancel", operation_id="cancelFeedBatch", response_model=FeedStatus)
def cancel(request: Request, xid: str, bid: str, body: Cancel):
    def release(db, s):
        if not body.reason.strip():
            invalid("Explain why the attempt could not be published.", "reason")
        # The owner must be able to quarantine a broken manifest, even if a
        # changed scenario already blocked further staging and publication.
        leased_batch(db, s, bid, body, request.app.state.now())
        require(state(db, s.generation)["status"] == "open", "FEED_PAUSED")
        db.execute(
            "UPDATE core_feed_batch SET state='cancelled',error_json=? WHERE id=?",
            (json.dumps({"reason": body.reason.strip()}), bid),
        )
        db.execute(
            "UPDATE core_feed SET state='blocked',version=version+1 WHERE exercise_id=?", (s.generation,)
        )
        return status(db, s.generation, request.app.state.now())

    return change(request, xid, RUN, "dt.feed.cancelled", body.model_dump(), release, durable=True)
