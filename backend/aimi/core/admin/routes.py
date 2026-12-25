"""Versioned administration. Every mutation authorizes and audits on its committing connection."""

import json
from contextlib import closing
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Header, Query, Request, Response

from aimi.core.auth import hash_password, revoke_sessions
from aimi.core.db import connect, immediate
from aimi.core.history import Actor, append
from aimi.core.http import Problem, principal
from aimi.core.http.operations import match_version
from aimi.core.permissions.migration import ROLES, SERVICE, SERVICE_ID

from .repository import get_user, invalid, missing, setting, snapshot, user_page
from .schemas import (
    AdminUser,
    CreateUser,
    GrantRole,
    OperatingSetting,
    RevokeRole,
    UpdateSetting,
    UpdateUser,
    UserPage,
)

router = APIRouter(prefix="/admin", tags=["Administration"])
Match = Annotated[str | None, Header(max_length=128)]


def _changed(
    request, db, person, now, action, kind, identity, *, scope=None, reason=None, previous=None, new=None
):
    current = (
        db.execute(
            """SELECT e.id,e.clock_xt FROM dt_exercise_scope s JOIN dt_exercise e
        ON e.id=s.active_id AND e.scope_id=s.id WHERE s.id=?""",
            (scope,),
        ).fetchone()
        if scope
        else None
    )
    actor = Actor(
        person.user_id,
        person.role,
        request.state.operation_id,
        request.state.correlation_id,
        scope,
        current[0] if current else None,
        current[1] if current else None,
    )
    append(
        db,
        actor,
        action=action,
        object_type=kind,
        object_id=identity,
        now=now,
        previous=previous,
        new=new,
        reason=reason,
    )
    db.execute(
        "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES (?,?,?,?)",
        (now, action, identity, actor.generation),
    )
    request.state.event = action


def _etag(response, result):
    response.headers["ETag"] = f'"{result.version}"'
    return result


def _write(request, response, permission, change):
    request.state.operation_id = str(uuid4())

    def apply(c):
        person = principal(c, request, permission)
        return change(c, person, request.app.state.now())

    with closing(connect(request.app.state.db_path)) as db:
        result = immediate(db, apply, correlation_id=request.state.correlation_id)
    return _etag(response, result)


def _unique(db, username, user_id):
    if db.execute("SELECT 1 FROM core_user WHERE username=? AND id!=?", (username, user_id)).fetchone():
        raise invalid("username", "Choose a different username. Names are case-insensitive.")


def _summary(user):
    return user.model_dump(include={"username", "display_name", "status", "version"})


@router.get("/users", operation_id="listUsers")
def list_users(
    request: Request,
    q: Annotated[str | None, Query(max_length=120)] = None,
    limit: Annotated[int | None, Query(ge=1, le=200)] = None,
    cursor: Annotated[str | None, Query(max_length=2048)] = None,
) -> UserPage:
    return user_page(request, q, limit, cursor)


@router.post("/users", operation_id="createUser", status_code=201)
def create_user(request: Request, response: Response, body: CreateUser) -> AdminUser:
    # Keep Argon2 work out of the write lock and behind an initial privilege check.
    with closing(connect(request.app.state.db_path)) as db:
        principal(db, request, "core.user.manage")
    encoded = hash_password(body.password.get_secret_value())
    identity = str(uuid4())

    def change(c, person, now):
        _unique(c, body.username, identity)
        c.execute(
            """INSERT INTO core_user(id,username,display_name,password_hash,created_at)
            VALUES(?,?,?,?,?)""",
            (identity, body.username, body.display_name, encoded, now),
        )
        user = get_user(c, identity)
        _changed(
            request, c, person, now, "user.created", "user", identity, reason=body.reason, new=_summary(user)
        )
        return user

    return _write(request, response, "core.user.manage", change)


@router.patch("/users/{id}", operation_id="updateUser")
def update_user(
    request: Request, response: Response, id: str, body: UpdateUser, if_match: Match = None
) -> AdminUser:
    def change(c, person, now):
        prior = get_user(c, id)
        match_version(if_match, prior.version)
        username = body.username or prior.username
        if id == SERVICE_ID and username != prior.username:
            raise invalid("username", "The unattended sign-in name is managed separately.")
        _unique(c, username, id)
        c.execute(
            """UPDATE core_user SET username=?,display_name=?,status=?,version=version+1 WHERE id=? AND version=?""",
            (
                username,
                body.display_name or prior.display_name,
                body.status or prior.status,
                id,
                prior.version,
            ),
        )
        if body.status == "disabled":
            revoke_sessions(c, id, now)
        user = get_user(c, id)
        _changed(
            request,
            c,
            person,
            now,
            "user.disabled" if body.status == "disabled" else "user.updated",
            "user",
            id,
            reason=body.reason,
            previous=_summary(prior),
            new=_summary(user),
        )
        return user

    return _write(request, response, "core.user.manage", change)


def _membership_change(c, user_id, now):
    c.execute("UPDATE core_user SET version=version+1 WHERE id=?", (user_id,))
    revoke_sessions(c, user_id, now)
    return get_user(c, user_id)


@router.post("/users/{id}/role-assignments", operation_id="grantRole", status_code=201)
def grant_role(
    request: Request, response: Response, id: str, body: GrantRole, if_match: Match = None
) -> AdminUser:
    grant = str(uuid4())

    def change(c, person, now):
        user = get_user(c, id)
        match_version(if_match, user.version)
        role = body.role_code
        scope = body.scope_id
        stored = c.execute("SELECT scope_kind FROM core_role WHERE code=?", (role,)).fetchone()
        if role not in ROLES or not stored or stored[0] != ROLES[role][1]:
            raise invalid("role_code", "Select an available role.")
        if (id == SERVICE_ID) != (role == SERVICE):
            raise invalid("role_code", "Keep the ingest identity separate from human accounts.")
        if (stored[0] == "global") != (scope is None):
            raise invalid("scope_id", "Choose an exercise for an exercise role only.")
        if (
            scope is not None
            and not c.execute("SELECT 1 FROM dt_exercise_scope WHERE id=?", (scope,)).fetchone()
        ):
            raise missing()
        if c.execute(
            """SELECT 1 FROM core_role_assignment
            WHERE user_id=? AND role_code=? AND scope_id IS ? AND revoked_at IS NULL""",
            (id, role, scope),
        ).fetchone():
            raise Problem(
                409,
                "DUPLICATE_GRANT",
                "This role and scope are already assigned.",
                errors=[{"field": "role_code", "message": "This grant is already active."}],
            )
        c.execute(
            """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_by,granted_at)
            VALUES(?,?,?,?,?,?)""",
            (grant, id, role, scope, person.user_id, now),
        )
        updated = _membership_change(c, id, now)
        _changed(
            request,
            c,
            person,
            now,
            "role.granted",
            "role_assignment",
            grant,
            scope=scope,
            reason=body.reason,
            new={"user_id": id, "role_code": role, "scope_id": scope, "version": updated.version},
        )
        return updated

    return _write(request, response, "core.role.manage", change)


@router.post("/role-assignments/{id}/revoke", operation_id="revokeRole")
def revoke_role(
    request: Request, response: Response, id: str, body: RevokeRole, if_match: Match = None
) -> AdminUser:
    def change(c, person, now):
        row = c.execute(
            """SELECT user_id,role_code,scope_id FROM core_role_assignment
            WHERE id=? AND revoked_at IS NULL""",
            (id,),
        ).fetchone()
        if not row:
            raise missing()
        user_id, role, scope = row
        user = get_user(c, user_id)
        match_version(if_match, user.version)
        c.execute(
            """UPDATE core_role_assignment SET revoked_by=?,revoked_at=?,revoke_reason=?
                   WHERE id=? AND revoked_at IS NULL""",
            (person.user_id, now, body.reason, id),
        )
        updated = _membership_change(c, user_id, now)
        _changed(
            request,
            c,
            person,
            now,
            "role.revoked",
            "role_assignment",
            id,
            scope=scope,
            reason=body.reason,
            previous={"user_id": user_id, "role_code": role, "scope_id": scope, "version": user.version},
            new={"active": False, "version": updated.version},
        )
        return updated

    return _write(request, response, "core.role.manage", change)


@router.get("/settings/{key}", operation_id="getSetting")
def get_setting(request: Request, response: Response, key: str) -> OperatingSetting:
    with snapshot(request, "core.config.manage") as (_, db, _actor):
        return _etag(response, setting(db, key))


@router.put("/settings/{key}", operation_id="updateSetting")
def update_setting(
    request: Request, response: Response, key: str, body: UpdateSetting, if_match: Match = None
) -> OperatingSetting:
    def change(c, person, now):
        prior = setting(c, key)
        match_version(if_match, prior.version)
        c.execute(
            """INSERT INTO core_setting(key,value_json,updated_by,updated_at,version) VALUES(?,?,?,?,?)
            ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_by=excluded.updated_by,
                updated_at=excluded.updated_at,version=excluded.version""",
            (key, json.dumps(body.value), person.user_id, now, prior.version + 1),
        )
        updated = setting(c, key)
        _changed(
            request,
            c,
            person,
            now,
            "setting.updated",
            "setting",
            key,
            previous={"value": prior.value, "version": prior.version},
            new={"value": body.value, "version": updated.version},
        )
        return updated

    return _write(request, response, "core.config.manage", change)
