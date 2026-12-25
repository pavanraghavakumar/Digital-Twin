"""Short SQLite write units. The callback may only perform transactional SQL."""

import json
import sqlite3
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import uuid4


def utc_ms() -> int:
    return time.time_ns() // 1_000_000


class Conflict(RuntimeError):
    def __init__(self, code: str, correlation_id: str, current_version: int | None = None, status: int = 409):
        super().__init__(code)
        self.code = code
        self.correlation_id = correlation_id
        self.current_version = current_version
        self.status = status


def immediate[T](
    db: sqlite3.Connection, callback: Callable[[sqlite3.Connection], T], *, correlation_id: str = ""
) -> T:
    """Retry the entire transaction, including all guards, on SQLITE_BUSY only."""
    if db.in_transaction:
        raise ValueError("Nested write transactions are not supported")
    correlation_id = correlation_id or str(uuid4())
    for attempt in range(4):
        try:
            db.execute("BEGIN IMMEDIATE")
            result = callback(db)
            db.commit()
            return result
        except BaseException as exc:
            db.rollback()
            if (
                not isinstance(exc, sqlite3.OperationalError)
                or (getattr(exc, "sqlite_errorcode", 0) & 255) != sqlite3.SQLITE_BUSY
            ):
                raise
            if attempt == 3:
                raise Conflict("DATABASE_BUSY", correlation_id, status=503) from exc
            time.sleep(0.01 * 2**attempt)
    raise AssertionError("unreachable")


def audit(
    db,
    *,
    action,
    object_type,
    object_id,
    correlation_id,
    operation_id,
    actor=None,
    role=None,
    scope_id=None,
    generation=None,
    exercise_xt=None,
    reason=None,
    previous=None,
    new=None,
    now=None,
) -> int:
    """Append the audit entry to the caller's transaction. Never capture request bodies."""
    if not db.in_transaction:
        raise ValueError("Audit must be inside a transaction")
    from aimi.core.history import safe

    def encode(value):
        return (
            json.dumps(safe(value, object_type), separators=(",", ":"), allow_nan=False, sort_keys=True)
            if value is not None
            else None
        )

    return db.execute(
        """INSERT INTO core_audit_event
           (occurred_at,exercise_xt,actor_user_id,actor_role_code,scope_id,operation_id,action,
            object_type,object_id,exercise_id,reason,previous_json,new_json,correlation_id)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING seq""",
        (
            utc_ms() if now is None else now,
            exercise_xt,
            actor,
            role,
            scope_id,
            operation_id,
            action,
            object_type,
            object_id,
            generation,
            safe(reason),
            encode(previous),
            encode(new),
            correlation_id,
        ),
    ).fetchone()[0]


@dataclass(frozen=True)
class AccessScope:
    actor: str
    role: str
    permission: str
    scope_id: str
    generation: str
    correlation_id: str
    operation_id: str
    assignment_id: str | None = None


@dataclass(frozen=True)
class Head:
    """Compare a revision chain's tip without trusting an arbitrary SQL identifier."""

    decision_id: str


@dataclass(frozen=True)
class Lease:
    task_id: str
    token: str


def resolve(
    db, *, actor: str, role: str, scope_id: str, permission: str, correlation_id: str, operation_id: str
) -> AccessScope:
    """Only call with the actor and effective role supplied by the authenticated session."""
    from aimi.core.permissions.migration import BINDINGS, MATRIX, ROLES, allowed_identity

    if permission.startswith("core."):
        # Platform rights never authorize an operational exercise repository.
        raise Conflict("PERMISSION_DENIED", correlation_id, status=403)
    if not allowed_identity(actor, role) or (
        (role in ROLES or permission in MATRIX) and (role, permission) not in BINDINGS
    ):
        raise Conflict("NOT_FOUND", correlation_id, status=404)
    if (
        permission == "dt.decision.record"
        and db.execute(
            """SELECT 1 FROM core_role_assignment WHERE user_id=? AND role_code='PLATFORM_ADMIN'
           AND scope_id IS NULL AND revoked_at IS NULL""",
            (actor,),
        ).fetchone()
    ):
        raise Conflict("PERMISSION_DENIED", correlation_id, status=403)
    row = db.execute(
        """SELECT s.active_id,r.scope_kind,a.id
        FROM dt_exercise_scope s JOIN core_role_assignment a ON a.user_id=?
        JOIN dt_exercise e ON e.id=s.active_id AND e.scope_id=s.id
        JOIN core_user u ON u.id=a.user_id AND u.status='active'
        JOIN core_role r ON r.code=a.role_code
        JOIN core_role_permission p ON p.role_code=r.code
        WHERE a.revoked_at IS NULL AND s.id=? AND r.code=? AND p.permission_code=?
          AND ((r.scope_kind='exercise' AND a.scope_id=s.id)
               OR (r.scope_kind='global' AND a.scope_id IS NULL))""",
        (actor, scope_id, role, permission),
    ).fetchone()
    if row is None or (role in ROLES and row[1] != ROLES[role][1]):
        raise Conflict("NOT_FOUND", correlation_id, status=404)
    return AccessScope(actor, role, permission, scope_id, row[0], correlation_id, operation_id, row[2])


def publication_paused(db, scope_id: str) -> bool:
    return bool(
        db.execute(
            """SELECT 1 FROM core_recovery AS r, json_each(r.scope_versions_json) AS scope
           WHERE r.stage IN ('capturing','restoring') AND scope.key=? LIMIT 1""",
            (scope_id,),
        ).fetchone()
    )


def _verify_access(db, scope: AccessScope, *, publishing: bool = True):
    active = resolve(
        db,
        actor=scope.actor,
        role=scope.role,
        permission=scope.permission,
        scope_id=scope.scope_id,
        operation_id=scope.operation_id,
        correlation_id=scope.correlation_id,
    )
    # A revoke and later regrant creates a new authorization, even if all other values match.
    if active.assignment_id != scope.assignment_id:
        raise Conflict("NOT_FOUND", scope.correlation_id, status=404)
    if active.generation != scope.generation:
        raise Conflict("STALE_GENERATION", scope.correlation_id)
    if publishing and scope.permission == "dt.exercise.read":
        raise Conflict("PERMISSION_DENIED", scope.correlation_id, status=403)
    if publishing and publication_paused(db, scope.scope_id):
        raise Conflict("DEMO_RESETTING", scope.correlation_id, status=503)


def check_lease(db, lease: Lease, generation: str | None, now: int, correlation_id: str) -> None:
    if not db.execute(
        """SELECT 1 FROM core_task WHERE id=? AND status='running' AND lease_token=?
           AND exercise_id IS ? AND lease_until_at>? AND finished_at IS NULL""",
        (lease.task_id, lease.token, generation, now),
    ).fetchone():
        raise Conflict("LEASE_LOST", correlation_id)


def record_receipt(db, scope: AccessScope, *, received_xt: int, kind: str, object_id: str) -> int:
    if not db.in_transaction:
        raise ValueError("Allocate receipt order in the business transaction")
    _verify_access(db, scope)
    seq = db.execute(
        "UPDATE dt_exercise SET committed_seq=committed_seq+1 WHERE id=? RETURNING committed_seq",
        (scope.generation,),
    ).fetchone()[0]
    db.execute(
        "INSERT INTO dt_receipt_order VALUES (?,?,?,?,?)",
        (scope.generation, seq, received_xt, kind, object_id),
    )
    return seq


def receipt_history(db, scope: AccessScope, *, generation: str | None = None):
    """Read authorization and historical rows from one consistent WAL snapshot."""
    own_transaction = not db.in_transaction
    if own_transaction:
        db.execute("BEGIN")
    try:
        _verify_access(db, scope, publishing=False)
        if scope.permission.startswith("dt.") and scope.permission != "dt.exercise.read":
            # Ingest and management capabilities do not confer access to recorded evidence.
            resolve(
                db,
                actor=scope.actor,
                role=scope.role,
                permission="dt.exercise.read",
                scope_id=scope.scope_id,
                correlation_id=scope.correlation_id,
                operation_id=scope.operation_id,
            )
        return db.execute(
            """SELECT r.* FROM dt_receipt_order r JOIN dt_exercise e ON e.id=r.exercise_id
               WHERE e.scope_id=? AND e.id=? ORDER BY r.received_xt,r.seq""",
            (scope.scope_id, scope.generation if generation is None else generation),
        ).fetchall()
    finally:
        if own_transaction:
            db.rollback()


def write[T](
    db: sqlite3.Connection,
    scope: AccessScope,
    callback: Callable[[sqlite3.Connection], T],
    *,
    action: str,
    object_type: str,
    object_id: str,
    expected_version: int | None = None,
    expected_head: Head | None = None,
    lease: Lease | None = None,
    reason: str | None = None,
    previous: Any = None,
    new: Any = None,
    now: Callable[[], int] = utc_ms,
) -> T:
    """Run one scoped change. expected_version is specifically the editable exercise version.

    Domain repositories check versions on their own editable children in the callback.
    They may allocate multiple receipts and queue follow-up work via this same connection.
    """

    def apply(c):
        _verify_access(c, scope)
        state = c.execute(
            "SELECT version,clock_xt FROM dt_exercise WHERE id=?", (scope.generation,)
        ).fetchone()
        if expected_version is not None and state["version"] != expected_version:
            raise Conflict("VERSION_CONFLICT", scope.correlation_id, state["version"])
        if (
            expected_head is not None
            and not c.execute(
                """SELECT 1 FROM dt_decision d WHERE d.exercise_id=? AND d.id=?
                AND NOT EXISTS(SELECT 1 FROM dt_decision n WHERE n.supersedes_decision_id=d.id)""",
                (scope.generation, expected_head.decision_id),
            ).fetchone()
        ):
            raise Conflict("ALREADY_SUPERSEDED", scope.correlation_id)
        if lease is not None:
            check_lease(c, lease, scope.generation, now(), scope.correlation_id)
        result = callback(c)
        _verify_access(c, scope)
        if scope.permission == "dt.decision.record":
            from aimi.core.permissions import check_approval

            decision = c.execute(
                """SELECT option_version_id FROM dt_decision
                WHERE id=? AND exercise_id=? AND decided_by=?""",
                (object_id, scope.generation, scope.actor),
            ).fetchone()
            if not decision:
                raise Conflict("PERMISSION_DENIED", scope.correlation_id, status=403)
            check_approval(c, scope, decision[0])
        if expected_version is not None:
            if (
                c.execute(
                    "UPDATE dt_exercise SET version=version+1 WHERE id=? AND version=?",
                    (scope.generation, expected_version),
                ).rowcount
                != 1
            ):
                raise Conflict("VERSION_CONFLICT", scope.correlation_id, state["version"])
        stamp = now()
        audit(
            c,
            action=action,
            object_type=object_type,
            object_id=object_id,
            correlation_id=scope.correlation_id,
            operation_id=scope.operation_id,
            actor=scope.actor,
            role=scope.role,
            scope_id=scope.scope_id,
            generation=scope.generation,
            exercise_xt=state["clock_xt"],
            reason=reason,
            previous=previous,
            new=new,
            now=stamp,
        )
        c.execute(
            "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES(?,?,?,?)",
            (stamp, action, object_id, scope.generation),
        )
        if lease is not None:
            check_lease(c, lease, scope.generation, now(), scope.correlation_id)
        return result

    return immediate(db, apply, correlation_id=scope.correlation_id)


def create_exercise(
    db: sqlite3.Connection,
    *,
    code: str,
    name: str,
    package_id: str,
    snapshot: str,
    context: str,
    start_xt: int,
    operation_id: str,
    now: int,
) -> tuple[str, str]:
    """Create the durable identity and first activation inside an authorized import."""
    if not db.in_transaction:
        raise ValueError("Create the scope in the import transaction")
    scope_id, generation = str(uuid4()), str(uuid4())
    db.execute(
        "INSERT INTO dt_exercise_scope(id,code,active_id) VALUES (?,?,?)", (scope_id, code, generation)
    )
    db.execute(
        """INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,
           start_xt,clock_xt) VALUES(?,?,1,?,?,?,?,?,?)""",
        (generation, scope_id, snapshot, name, context, package_id, start_xt, start_xt),
    )
    db.execute(
        "INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES(?,?,?,?)",
        (scope_id, generation, now, operation_id),
    )
    return scope_id, generation
