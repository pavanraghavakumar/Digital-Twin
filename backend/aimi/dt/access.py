"""One authenticated SQLite transaction per exercise operation, including retry authorization."""

from contextlib import closing
from uuid import uuid4

from fastapi import Request
from starlette.responses import Response

from aimi.core.auth.session import session
from aimi.core.db import Conflict, connect, immediate
from aimi.core.db.transaction import audit, publication_paused, resolve
from aimi.core.http import Problem
from aimi.core.http.operations import Operation, once
from aimi.core.permissions import access_scope, grants

READ = "dt.exercise.read"
MANAGEMENT = {"dt.exercise.manage", "dt.exercise.reset", "dt.feed.control"}


def missing():
    raise Problem(404, "NOT_FOUND", "Resource unavailable.")


def invalid(message, field="body", code="VALIDATION_FAILED"):
    raise Problem(422, code, message, errors=[{"field": field, "message": message}])


def generation_header(request):
    value = request.headers.get("X-Generation")
    if not value:
        invalid("Refresh the exercise before making a change.", "X-Generation")
    return value


def operation(request):
    if not hasattr(request.state, "operation_id"):
        request.state.operation_id = str(uuid4())
    return request.state.operation_id


def bind(db, request, xid, permission=READ, *, touch=True, check_generation=True):
    user = session(db, request, touch=touch)["user_id"]
    cid = request.state.correlation_id
    op = operation(request)
    # A single operational action is resolved by access_scope below. Only
    # alternative actions and global management need the full assignment list.
    available = grants(db, user) if isinstance(permission, tuple) or permission in MANAGEMENT else ()
    if isinstance(permission, tuple):
        permission = next(
            (
                p
                for p in permission
                if any(p in g["permissions"] and g["scope_id"] in (None, xid) for g in available)
            ),
            permission[0],
        )
    admin = next(
        (
            g
            for g in available
            if g["scope_id"] is None and permission in g["permissions"] and permission in MANAGEMENT
        ),
        None,
    )
    if admin:
        scope = resolve(
            db,
            actor=user,
            role=admin["role_code"],
            scope_id=xid,
            permission=permission,
            correlation_id=cid,
            operation_id=op,
        )
    else:
        scope = access_scope(
            db, user_id=user, permission=permission, scope_id=xid, correlation_id=cid, operation_id=op
        )
    request.state.scope_id = scope.scope_id
    request.state.role = scope.role
    request.state.generation = scope.generation
    # The companion stream needs both values on each fresh permission check.
    # Reading the pair together avoids a second statement per subscriber.
    exercise = db.execute(
        "SELECT clock_xt,status FROM dt_exercise WHERE id=?", (scope.generation,)
    ).fetchone()
    if exercise is None:
        raise missing()
    request.state.exercise_xt, request.state.exercise_status = exercise
    supplied = request.headers.get("X-Generation")
    if check_generation and supplied is not None and supplied != scope.generation:
        raise Conflict("STALE_GENERATION", cid)
    return scope


def envelope(scope, value):
    if isinstance(value, Response):
        return value
    return {**value, "generation": scope.generation, "data_origin": "synthetic"}


def read(request: Request, xid, callback, permission=READ, *, renew_session=True):
    if renew_session:
        connection = closing(connect(request.app.state.db_path))
    else:
        # Passive story checks run throughout playback. Borrow an idle handle
        # instead of rebuilding the schema guards on every poll. This lease
        # verifies the file identity, and falls back to a fresh connection
        # when there is no pool. No credentials or results are cached.
        from .information.connections import identity_connection

        connection = identity_connection(request)
    with connection as db:
        db.execute("BEGIN")
        try:
            scope = bind(db, request, xid, permission, touch=False)
            result = envelope(scope, callback(db, scope))
        finally:
            db.rollback()

        # Always rebind under the publication guard. A passive permission
        # check must not count as user input or write to the idle clock.
        def finish(conn):
            if bind(conn, request, xid, permission, touch=renew_session) != scope:
                raise Conflict("STALE_GENERATION", scope.correlation_id)

        immediate(db, finish, correlation_id=request.state.correlation_id)
        return result


def emit(db, generation, topic, target, now):
    return db.execute(
        """INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id)
                      VALUES(?,?,?,?) RETURNING seq""",
        (now, topic, target, generation),
    ).fetchone()[0]


def seq(db, generation):
    return db.execute(
        "SELECT coalesce(max(seq),0) FROM core_change_event WHERE exercise_id=?", (generation,)
    ).fetchone()[0]


def change(
    request: Request,
    xid,
    permission,
    action,
    payload,
    callback,
    *,
    publish=True,
    durable=False,
    cache=True,
    guard=None,
    status=200,
):
    def apply(db):
        scope = bind(db, request, xid, permission)
        generation_header(request)
        if publication_paused(db, xid):
            raise Conflict("DEMO_RESETTING", scope.correlation_id, status=503)
        if guard:
            guard(db, scope)
        now = request.app.state.now()
        key = request.headers.get("Idempotency-Key", "")
        if not key.strip() or len(key) > 128:
            invalid("Supply a distinct operation key.", "Idempotency-Key")
        target = next((v for k, v in request.path_params.items() if k != "xid"), xid)

        def perform():
            result = callback(db, scope)
            if bind(db, request, xid, permission, touch=False) != scope:
                missing()
            clock = db.execute("SELECT clock_xt FROM dt_exercise WHERE id=?", (scope.generation,)).fetchone()[
                0
            ]
            evidence_id = (
                result.get("id", target)
                if action
                in {
                    "dt.objective.created",
                    "dt.case_set.created",
                    "dt.case_set.sampled",
                    "dt.batch.created",
                    "dt.batch.cancelled",
                    "dt.run.retried",
                    "dt.injection.created",
                    "dt.rehearsal.created",
                    "dt.rehearsal.revised",
                    "dt.recommendation.created",
                    "dt.adversary.submitted",
                    "dt.adversary.repeated",
                    "dt.comparison.created",
                    "dt.decision.recorded",
                    "dt.execution.started",
                    "dt.review.created",
                }
                else target
            )
            audit(
                db,
                action=action,
                object_type=action.split(".")[1],
                object_id=evidence_id,
                correlation_id=scope.correlation_id,
                operation_id=scope.operation_id,
                actor=scope.actor,
                role=scope.role,
                scope_id=xid,
                generation=scope.generation,
                exercise_xt=clock,
                now=now,
            )
            if publish:
                result["seq"] = emit(db, scope.generation, action, evidence_id, now)
            return status, envelope(scope, result)

        if not cache:
            return perform()[1]
        op = Operation(scope.actor, request.method, request.url.path, key, xid, scope.generation)
        return once(
            db,
            op,
            {"body": payload, "version": request.headers.get("If-Match")},
            now,
            perform,
            generation_receipt=durable,
        )[1]

    with closing(connect(request.app.state.db_path)) as db:
        return immediate(db, apply, correlation_id=request.state.correlation_id)
