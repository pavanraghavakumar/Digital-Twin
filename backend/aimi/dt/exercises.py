"""Assignment-filtered exercise catalogue, resumable state and observation-only navigation."""

from contextlib import closing
from pathlib import Path

from fastapi import APIRouter, Query, Request

from aimi.core.archives.files import ArchiveError, digest, local_file, package_files
from aimi.core.auth.session import session
from aimi.core.db import connect
from aimi.core.http import Page, Problem, Strict, principal
from aimi.core.http.operations import decode_cursor, encode_cursor, match_version, utc_iso
from aimi.core.permissions import grants

from .access import READ, change, missing, read, seq
from .contracts import AssignedExercise, ExerciseStatus, ManagementExercise
from .creator.brief import saved_brief
from .feed import pending, status
from .picture import clock_now, freshness_summary

router = APIRouter(tags=["exercises"])
MANAGE = "dt.exercise.manage"
PATH = "/dt/exercises/{xid}"


def details(db, g, now, *, management=False):
    row = db.execute(
        """SELECT s.id,s.code,e.name,e.version,e.status,e.clock_state,e.has_external_source,
           p.package_version,EXISTS(SELECT 1 FROM dt_scene WHERE package_id=p.id) AS scenes
           FROM dt_exercise e JOIN dt_exercise_scope s ON s.id=e.scope_id AND s.active_id=e.id
           JOIN dt_package p ON p.id=e.package_id WHERE e.id=?""",
        (g,),
    ).fetchone()
    if not row:
        missing()
    info = {k: row[k] for k in ("id", "name", "version", "status", "clock_state", "code", "package_version")}
    instant = clock_now(db, g, now)
    feed = status(db, g, now)
    info.update(data_origin="synthetic", generation=g, clock_xt=utc_iso(instant), feed=feed, seq=seq(db, g))
    if not management:
        info.update(freshness_summary(db, g, instant))
        info["views"] = ["picture", "geography"] + (["training_areas"] if row["scenes"] else [])
        info["connectivity"] = "External source registered" if row["has_external_source"] else "Isolated"
    return info


def planning_totals(db, items):
    """Count only current, open assignments within this page's authorised read transaction."""
    selected = {item["generation"]: item for item in items if item["status"] == "open"}
    if not selected:
        return
    sources = {
        "plans": "dt_option",
        "completed_runs": "dt_run",
        "studies": "dt_batch",
        "recommendations": "dt_recommendation",
        "comparisons": "dt_comparison",
        "rehearsals": "dt_rehearsal",
    }
    for item in selected.values():
        item["planning"] = dict.fromkeys(sources, 0)
    # Six bounded group queries per page, independent of the number of assignments.
    placeholders = ",".join("?" for _ in selected)
    for metric, table in sources.items():
        condition = "AND status='succeeded'" if metric == "completed_runs" else ""
        for generation, count in db.execute(
            f"SELECT exercise_id,count(*) FROM {table} WHERE exercise_id IN ({placeholders}) "
            f"{condition} GROUP BY exercise_id",
            tuple(selected),
        ):
            selected[generation]["planning"][metric] = count


def listing(request, limit, cursor, management):
    permission = MANAGE if management else READ
    with closing(connect(request.app.state.db_path)) as db:
        actor = principal(db, request, permission)
        db.execute("BEGIN")
        try:
            user = session(db, request, touch=False)["user_id"]
            allowed = grants(db, user)
            scopes = {g["scope_id"] for g in allowed if permission in g["permissions"]}
            if user != actor.user_id or not scopes:
                raise Problem(403, "PERMISSION_DENIED", "Access changed. Sign in again.")
            secret = request.app.state.cursor_key
            order = permission + ":created-desc"
            last = decode_cursor(cursor, order, user, secret)
            # Use the first activation, not the last reset, the simulated clock,
            # or the random suffix on a creator code. A new insert ahead of a
            # cursor must not repeat a row on the following page.
            visible = [
                r
                for r in db.execute(
                    """SELECT s.id,s.active_id,min(a.seq) AS created
                       FROM dt_exercise_scope s JOIN dt_activation a ON a.scope_id=s.id
                       GROUP BY s.id ORDER BY created DESC"""
                )
                if (management and None in scopes) or r["id"] in scopes
            ]
            remaining = [r for r in visible if r["created"] < int(last)] if last else visible
            now = request.app.state.now()
            items = [details(db, r["active_id"], now, management=management) for r in remaining[:limit]]
            if not management:
                planning_totals(db, items)
                for item in items:
                    if item["code"].startswith("EX-AI-"):
                        item.update(saved_brief(db, item["generation"]))
            next_cursor = (
                encode_cursor(order, user, str(remaining[limit - 1]["created"]), secret)
                if len(remaining) > limit
                else None
            )
            return {"items": items, "total": len(visible), "next_cursor": next_cursor}
        finally:
            db.rollback()


@router.get("/dt/exercises", operation_id="listExercises", response_model=Page[AssignedExercise])
def exercises(request: Request, limit: int = Query(50, ge=1, le=200), cursor: str | None = None):
    return listing(request, limit, cursor, False)


@router.get("/admin/exercises", operation_id="manageExercises", response_model=Page[ManagementExercise])
def management(request: Request, limit: int = Query(50, ge=1, le=200), cursor: str | None = None):
    return listing(request, limit, cursor, True)


@router.get(PATH, operation_id="getExercise", response_model=ExerciseStatus)
@router.get(PATH + "/status", operation_id="getExerciseStatus", response_model=ExerciseStatus)
def get(request: Request, xid: str):
    return read(request, xid, lambda db, s: details(db, s.generation, request.app.state.now()))


def check_content(db, g):
    package = db.execute(
        "SELECT p.* FROM dt_package p JOIN dt_exercise e ON e.package_id=p.id WHERE e.id=?", (g,)
    ).fetchone()
    root = Path(db.execute("PRAGMA database_list").fetchone()[2]).parent / "content"
    try:
        for key, sha in package_files(db, package).items():
            path = local_file(root, key)
            if not path.is_file() or path.is_symlink() or digest(path) != sha:
                raise OSError
    except OSError, ArchiveError:
        raise Problem(
            503,
            "CONTENT_UNAVAILABLE",
            "Restore the pinned package version before reopening.",
            errors=[{"field": "package_version", "message": package["package_version"]}],
        ) from None


def lifecycle(request, xid, opening):
    if opening:
        read(request, xid, lambda db, s: check_content(db, s.generation) or {}, MANAGE)

    def apply(db, s):
        now = request.app.state.now()
        g = s.generation
        version = db.execute("SELECT version FROM dt_exercise WHERE id=?", (g,)).fetchone()[0]
        match_version(request.headers.get("If-Match"), version)
        if not opening:
            state = "pausing" if pending(db, g) else "paused"
            db.execute("UPDATE core_feed SET state=?,version=version+1 WHERE exercise_id=?", (state, g))
            db.execute(
                """UPDATE dt_exercise SET status='closed',clock_xt=?,clock_state='paused',
                          clock_anchor_at=NULL,version=version+1 WHERE id=?""",
                (clock_now(db, g, now), g),
            )
        else:
            db.execute("UPDATE dt_exercise SET status='open',version=version+1 WHERE id=?", (g,))
        return details(db, g, now, management=True)

    return change(request, xid, MANAGE, "dt.exercise.opened" if opening else "dt.exercise.closed", {}, apply)


@router.post(PATH + "/open", operation_id="openExercise", response_model=ManagementExercise)
def open_exercise(request: Request, xid: str, body: Strict | None = None):
    return lifecycle(request, xid, True)


@router.post(PATH + "/close", operation_id="closeExercise", response_model=ManagementExercise)
def close_exercise(request: Request, xid: str, body: Strict | None = None):
    return lifecycle(request, xid, False)
