"""Authentication ceremony. Password work and the future factor run outside SQLite writes."""

import math
import secrets
from contextlib import closing
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field, SecretStr

from aimi.core.db import audit, connect, immediate
from aimi.core.history import identity_context
from aimi.core.http import Problem, Strict, Synthetic, digest
from aimi.core.http.operations import utc_iso
from aimi.core.permissions import SERVICE_ID, grants

from . import hash_password, revoke_sessions, verify_password
from .repository import snapshot
from .session import (
    ABSOLUTE_MS,
    BOOT,
    BOOT_SECONDS,
    IDLE_MS,
    SESSION,
    csrf_for,
    launched_service,
    next_failure,
    session,
)

router = APIRouter(prefix="/auth", tags=["Identity"])
Password = Annotated[SecretStr, Field(min_length=1, max_length=256)]


class Credentials(Strict):
    username: str = Field(min_length=1, max_length=64)
    password: Password


class PasswordChange(Strict):
    current_password: Password
    new_password: SecretStr = Field(min_length=10, max_length=256)


class Challenge(Synthetic):
    csrf_token: str


class Grant(Strict):
    role_code: str
    scope_id: str | None
    generation: str | None
    content_version: str | None
    permissions: list[str]


class Identity(Challenge):
    user_id: str
    user_version: int
    username: str
    display_name: str
    must_change_password: bool
    permissions: list[str]
    scopes: list[str]
    grants: list[Grant]
    idle_expires_at: str
    expires_at: str


def describe(db, row, token, idle_expires_at, expires) -> Identity:
    user = row["user_id"]
    first = bool(row["must_change_password"])
    roles = [] if first else grants(db, user)
    return Identity(
        user_id=user,
        user_version=row["version"],
        username=row["username"],
        display_name=row["display_name"],
        must_change_password=first,
        grants=roles,
        permissions=sorted({p for g in roles for p in g["permissions"]}),
        scopes=sorted({g["scope_id"] for g in roles if g["scope_id"] is not None}),
        csrf_token=csrf_for(token),
        idle_expires_at=idle_expires_at,
        expires_at=utc_iso(expires),
    )


def record(db, request, user, action, now):
    request.state.event = action
    request.state.user_id = user
    context = (
        identity_context(db, user)
        if action in {"auth.signed_in", "auth.signed_out", "auth.password_changed"}
        else {}
    )
    audit(
        db,
        action=action,
        object_type="identity",
        object_id=user or "unknown",
        actor=user,
        operation_id=str(uuid4()),
        correlation_id=request.state.correlation_id,
        now=now,
        **context,
    )


@router.get("/bootstrap", operation_id="bootstrap")
def bootstrap(request: Request, response: Response) -> Challenge:
    cookie, csrf = request.app.state.challenges.issue(request)
    response.set_cookie(
        BOOT, cookie, max_age=BOOT_SECONDS, path="/api/v1/auth", httponly=True, samesite="strict"
    )
    return Challenge(csrf_token=csrf)


def consume_challenge(request: Request):
    request.app.state.challenges.consume(request)


@router.post("/login", operation_id="login", dependencies=[Depends(consume_challenge)])
def login(body: Credentials, request: Request, response: Response) -> Identity:
    state = request.app.state
    prior = snapshot(state.db_path, username=body.username)
    valid = verify_password(prior and prior["password_hash"], body.password.get_secret_value())
    eligible = (
        prior and prior["status"] == "active" and (prior["id"] == SERVICE_ID) == launched_service(request)
    )
    locked_at_verification = prior and (prior["locked_until_at"] or 0) > state.now()
    if valid and eligible and not locked_at_verification:
        state.verify_factor(prior["id"], request)
    token = secrets.token_urlsafe(32)
    old = request.cookies.get(SESSION)

    def commit(db):
        now = state.now()
        row = (
            db.execute(
                """SELECT id AS user_id,username,display_name,version,must_change_password,
                      failed_login_count,locked_until_at FROM core_user
               WHERE id=? AND version=? AND status='active' AND password_hash=?""",
                (prior["id"], prior["version"], prior["password_hash"]),
            ).fetchone()
            if eligible
            else None
        )
        until = 0
        if not row:
            if valid and prior and prior["id"] == SERVICE_ID and launched_service(request):
                # A disabled service is recoverable by a human administrator. Never issue
                # a session while it is disabled, or count its retries against a human.
                request.state.retry_after = 5
            else:
                until = state.challenges.unknown_failure(body.username, now)
        elif locked_at_verification:
            # Crossing the unlock boundary while waiting for SQLite cannot bypass the factor.
            until = prior["locked_until_at"]
        elif not valid or (row["locked_until_at"] or 0) > now:
            count, until = next_failure(row["failed_login_count"], row["locked_until_at"] or 0, now)
            db.execute(
                "UPDATE core_user SET failed_login_count=?,locked_until_at=? WHERE id=?",
                (count, until or None, row["user_id"]),
            )
        else:
            user = row["user_id"]
            db.execute("UPDATE core_user SET failed_login_count=0,locked_until_at=NULL WHERE id=?", (user,))
            if old:
                db.execute(
                    "UPDATE core_session SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL",
                    (now, digest(old)),
                )
            db.execute(
                """INSERT INTO core_session(token_hash,user_id,csrf_hash,client_address,
                                            created_at,last_seen_at,expires_at) VALUES (?,?,?,?,?,?,?)""",
                (
                    digest(token),
                    user,
                    digest(csrf_for(token)),
                    request.client.host if request.client else None,
                    now,
                    now,
                    now + ABSOLUTE_MS,
                ),
            )
            record(db, request, user, "auth.signed_in", now)
            request.state.idle_expires_at = utc_iso(now + IDLE_MS)
            return describe(db, row, token, request.state.idle_expires_at, now + ABSOLUTE_MS)
        # Commit counters and exactly one redacted rejection before returning a generic error.
        record(db, request, row["user_id"] if row else None, "auth.locked" if until else "auth.failed", now)
        if until:
            request.state.retry_after = max(1, math.ceil((until - now) / 1000))
            return Problem(429, "TOO_MANY_ATTEMPTS", "Sign-in failed. Wait before trying again.")
        return Problem(401, "LOGIN_FAILED", "Sign-in failed. Check your credentials and try again.")

    with closing(connect(state.db_path)) as db:
        result = immediate(db, commit, correlation_id=request.state.correlation_id)
    if isinstance(result, Problem):
        request.state.reject_recorded = True
        raise result
    response.delete_cookie(BOOT, path="/api/v1/auth", httponly=True, samesite="strict")
    response.set_cookie(SESSION, token, max_age=ABSOLUTE_MS // 1000, httponly=True, samesite="strict")
    return result


@router.get("/me", operation_id="getCurrentUser")
def current(request: Request) -> Identity:
    def read(db):
        row = session(db, request, first_use=True)
        return describe(db, row, request.cookies[SESSION], request.state.idle_expires_at, row["expires_at"])

    with closing(connect(request.app.state.db_path)) as db:
        return immediate(db, read, correlation_id=request.state.correlation_id)


def signed_out() -> Response:
    response = Response(status_code=204)
    response.delete_cookie(SESSION, httponly=True, samesite="strict")
    return response


@router.post("/logout", operation_id="logout", status_code=204)
def logout(request: Request, body: Strict | None = None) -> Response:
    def end(db):
        row = session(db, request, first_use=True, touch=False)
        now = request.app.state.now()
        db.execute("UPDATE core_session SET revoked_at=? WHERE token_hash=?", (now, row["token_hash"]))
        record(db, request, row["user_id"], "auth.signed_out", now)

    with closing(connect(request.app.state.db_path)) as db:
        immediate(db, end, correlation_id=request.state.correlation_id)
    return signed_out()


@router.post("/password", operation_id="changePassword", status_code=204)
def change_password(request: Request, body: PasswordChange) -> Response:
    state = request.app.state
    with closing(connect(state.db_path)) as db:
        user = session(db, request, first_use=True, touch=False)["user_id"]
    if user == SERVICE_ID:
        raise Problem(403, "PERMISSION_DENIED", "Manage service credentials separately.")
    prior = snapshot(state.db_path, user_id=user)
    password = body.current_password.get_secret_value()
    if not verify_password(prior["password_hash"], password):
        raise Problem(
            403,
            "CURRENT_PASSWORD_INVALID",
            "Check the current password.",
            errors=[{"field": "current_password", "message": "Check the current password."}],
        )
    if password == body.new_password.get_secret_value():
        raise Problem(
            422,
            "VALIDATION_FAILED",
            "Choose a different password.",
            errors=[{"field": "new_password", "message": "Choose a different password."}],
        )
    encoded = hash_password(body.new_password.get_secret_value())

    def change(db):
        row = session(db, request, first_use=True, touch=False)
        now = state.now()
        changed = db.execute(
            """UPDATE core_user SET password_hash=?,must_change_password=0,version=version+1,
                   failed_login_count=0,locked_until_at=NULL WHERE id=? AND version=? AND password_hash=?""",
            (encoded, user, prior["version"], prior["password_hash"]),
        )
        if changed.rowcount != 1:
            raise Problem(409, "VERSION_CONFLICT", "Refresh your account.", current_version=row["version"])
        revoke_sessions(db, user, now)
        record(db, request, user, "auth.password_changed", now)
        db.execute(
            "INSERT INTO core_change_event(occurred_at,topic,object_id) VALUES(?,?,?)", (now, "user", user)
        )

    with closing(connect(state.db_path)) as db:
        immediate(db, change, correlation_id=request.state.correlation_id)
    return signed_out()
