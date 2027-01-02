"""Authorised exercise publication. Only the server determines access, code and package contents."""

from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from aimi.core.auth import revoke_sessions
from aimi.core.db import audit, immediate, initialize
from aimi.core.db.transaction import publication_paused
from aimi.core.http import Problem, principal
from aimi.core.http.operations import decode_cursor, encode_cursor
from aimi.core.permissions import authorize, grants
from aimi.core.permissions.migration import ADMIN, OWNER, PLANNER, REVIEWER, SERVICE, SERVICE_ID, VIEWER

from .. import packages
from ..access import invalid, missing, operation
from ..picture.common import checksum

PREVIEW_MS = 15 * 60 * 1000
_REQUIRED = {
    PLANNER: {
        "dt.exercise.read",
        "dt.option.edit",
        "dt.run.execute",
        "dt.baseline.create",
        "dt.feed.control",
    },
    OWNER: {"dt.exercise.read", "dt.decision.record"},
    REVIEWER: {"dt.exercise.read", "dt.review.write"},
    VIEWER: {"dt.exercise.read"},
    SERVICE: {"dt.feed.run", "dt.report.ingest"},
}


def administrator(db, request):
    actor = principal(db, request, "core.role.manage")
    if not actor.global_access or actor.role != ADMIN:
        raise Problem(403, "PERMISSION_DENIED", "Platform administrator access required.")
    authorize(db, actor.user_id, "dt.exercise.manage", role=ADMIN)
    return actor


def creator(db, request, source=None):
    """An owner can reuse an assigned team only through the create-only draft pipeline."""
    try:
        return administrator(db, request)
    except Problem as exc:
        if exc.code != "PERMISSION_DENIED":
            raise
    # Only the decision owner has this effective scoped grant. Never grant
    # exercise management, ZIP import, provider changes or role administration.
    actor = principal(db, request, "dt.decision.record")
    if actor.role != OWNER or not actor.scopes or "dt.exercise.read" not in actor.permissions:
        raise Problem(403, "PERMISSION_DENIED", "An active decision owner assignment is required.")
    if source is not None and source not in actor.scopes:
        missing()
    return actor


def scopes(db, actor):
    return [
        dict(row)
        for row in db.execute(
            """SELECT s.id,s.code,e.name,s.active_id AS generation FROM dt_exercise_scope s
        JOIN dt_exercise e ON e.id=s.active_id AND e.scope_id=s.id ORDER BY s.code"""
        )
        if actor.global_access or row["id"] in actor.scopes
    ]


def team(db, body, now):
    """Freeze only the selected source's live, effective operational roles."""
    row = db.execute(
        """SELECT s.active_id FROM dt_exercise_scope s JOIN dt_exercise e ON e.id=s.active_id
           AND e.scope_id=s.id WHERE s.id=?""",
        (body.scope_id,),
    ).fetchone()
    if not row:
        missing()
    if row[0] != body.generation:
        raise Problem(409, "STALE_GENERATION", "Select the current team exercise and validate again.")
    if publication_paused(db, body.scope_id):
        raise Problem(503, "DEMO_RESETTING", "Wait for recovery to finish, then validate again.")
    selected = []
    by_role = {role: set() for role in _REQUIRED}
    for entry in db.execute(
        """SELECT a.id AS assignment_id,u.id AS user_id,u.username,a.role_code AS role,u.version
           FROM core_role_assignment a JOIN core_user u ON u.id=a.user_id
           WHERE a.scope_id=? AND a.revoked_at IS NULL AND u.status='active'
             AND coalesce(u.locked_until_at,0)<=? ORDER BY a.role_code,u.username,a.id""",
        (body.scope_id, now),
    ):
        role, user = entry["role"], entry["user_id"]
        if role not in _REQUIRED or (role == SERVICE) != (user == SERVICE_ID):
            continue
        effective = next(
            (g for g in grants(db, user, scope_id=body.scope_id) if g["role_code"] == role), None
        )
        if not effective or not _REQUIRED[role] <= set(effective["permissions"]):
            continue
        selected.append(dict(entry))
        by_role[role].add(user)
    independent = any(
        owner != planner and by_role[REVIEWER] - {planner, owner}
        for planner in by_role[PLANNER]
        for owner in by_role[OWNER]
    )
    if not independent or not by_role[SERVICE]:
        invalid(
            "Select an exercise with separate active planner, decision owner and reviewer accounts and an assigned exercise feed service.",
            "scope_id",
            "INCOMPLETE_TEAM",
        )
    return selected


def compile_draft(draft, code, origin_ms):
    from .package import compile_package

    package = packages.unpack(compile_package(draft, code, origin_ms=origin_ms))
    if package.code != code or package.content["exercise"].get("creator") != draft.model_dump(mode="json"):
        invalid("Compiled exercise differs from the validated draft.", "draft", "INVALID_PACKAGE")
    return package


def trial(package, now):
    """Run the full installer in an isolated store, including strict relations and scene checks."""
    with (
        TemporaryDirectory(prefix="aimi-preview-") as scratch,
        closing(initialize(Path(scratch) / "preview.sqlite")) as db,
    ):

        def install(c):
            actor = "preview-installer"
            c.execute(
                """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,status,created_at)
                   VALUES(?,?,'Exercise preview','!',1,'disabled',?)""",
                (actor, actor, now),
            )
            packages.publish(c, package, actor, None, now, str(uuid4()), str(uuid4()), opened=True)
            if c.execute("PRAGMA foreign_key_check").fetchone():
                invalid("Exercise relationships are incomplete.", "draft", "INVALID_PACKAGE")

        immediate(db, install)


def available_code(db, code):
    if db.execute(
        "SELECT 1 FROM dt_exercise_scope WHERE code=? UNION ALL SELECT 1 FROM dt_package WHERE code=?",
        (code, code),
    ).fetchone():
        raise Problem(
            409,
            "EXERCISE_EXISTS",
            "An exercise already uses this code. Validate again to create a new exercise.",
        )


def _binding(actor, body, code, members):
    return "creator.preview.v2:" + checksum(
        [
            actor.user_id,
            body.scope_id,
            body.generation,
            body.draft.model_dump(mode="json"),
            code,
            members,
        ]
    )


def preview(request, actor, body, package, members, now):
    token = encode_cursor(
        _binding(actor, body, package.code, members),
        body.generation,
        f"{now}:{package.checksum}",
        request.app.state.cursor_key,
    )
    return dict(
        code=package.code,
        sha256=package.checksum,
        token=token,
        max_staff_min=package.content["objectives"][0]["max_staff_min"],
        assignments=[dict(username=m["username"], role=m["role"]) for m in members],
    )


def verify(request, actor, body, package, members, now):
    try:
        signed = decode_cursor(
            body.token,
            _binding(actor, body, body.code, members),
            body.generation,
            request.app.state.cursor_key,
        )
        issued, digest = signed.split(":", 1)
        if not 0 <= now - int(issued) < PREVIEW_MS or (package is not None and digest != package.checksum):
            raise ValueError
        return int(issued)
    except Problem, ValueError:
        raise Problem(
            409,
            "PREVIEW_CHANGED",
            "The draft, team or preview changed or expired. Validate and confirm again.",
        ) from None


def publish(db, request, actor, body, package, members, now):
    """One write transaction for the exercise, feed, grants, audit and caller receipt."""
    verify(request, actor, body, package, members, now)
    available_code(db, package.code)
    if actor.role == ADMIN:
        if packages.authorize_import(db, request, package) != actor:
            raise Problem(403, "PERMISSION_DENIED", "Refresh your permissions.")
    elif actor.role != OWNER or body.scope_id not in actor.scopes or not any(
        member["user_id"] == actor.user_id and member["role"] == OWNER for member in members
    ):
        raise Problem(403, "PERMISSION_DENIED", "Refresh your permissions.")
    op, cid = operation(request), request.state.correlation_id
    saved = packages.publish(db, package, actor.user_id, actor.role, now, op, cid, opened=True)
    if saved["duplicate"]:
        raise Problem(409, "EXERCISE_EXISTS", "Validate a new exercise code.")
    scope_id, generation = saved["id"], saved["generation"]
    # Match the existing grant flow. No transfer of credentials, global roles
    # or assignments outside this reviewed team. One session reset per user.
    for m in members:
        grant = str(uuid4())
        db.execute(
            """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_by,granted_at)
                VALUES(?,?,?,?,?,?)""",
            (grant, m["user_id"], m["role"], scope_id, actor.user_id, now),
        )
        audit(
            db,
            action="role.granted",
            object_type="role_assignment",
            object_id=grant,
            correlation_id=cid,
            operation_id=op,
            actor=actor.user_id,
            role=actor.role,
            scope_id=scope_id,
            generation=generation,
            new={"role_code": m["role"], "user_id": m["user_id"], "scope_id": scope_id},
            reason="Apply the confirmed exercise team to the new synthetic exercise.",
            now=now,
        )
        db.execute(
            """INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id)
               VALUES(?,'role.granted',?,?)""",
            (now, grant, generation),
        )
    for user in {m["user_id"] for m in members}:
        db.execute("UPDATE core_user SET version=version+1 WHERE id=?", (user,))
        revoke_sessions(db, user, now)
    return dict(
        id=scope_id,
        generation=generation,
        code=saved["code"],
        name=saved["name"],
        can_open=any(m["user_id"] == actor.user_id and m["role"] in (PLANNER, OWNER) for m in members),
    )
