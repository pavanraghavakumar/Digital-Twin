"""Resolve server-side assignments independently per actor, action and logical scope."""

import sqlite3
from contextlib import closing
from typing import TYPE_CHECKING

from fastapi import Request

from aimi.core.db import AccessScope, Conflict, connect, resolve
from aimi.core.http import Problem

from .migration import BINDINGS, MATRIX, ROLES, SERVICE, SERVICE_ID, allowed_identity, migrate
from .query import permitted_generations

if TYPE_CHECKING:
    from aimi.core.http import Principal

__all__ = [
    "AccessScope",
    "MATRIX",
    "ROLES",
    "SERVICE_ID",
    "access_scope",
    "authorize",
    "grants",
    "require",
    "migrate",
    "verify_child",
    "check_approval",
    "scopes_for",
    "permitted_generations",
]


def grants(db: sqlite3.Connection, user_id: str, *, scope_id: str | None = None) -> list[dict]:
    """Never transfer a permission from one role to the scope of another."""
    return _grants(db, user_id, scope_id)


def _grants(db, user_id, scope_id, action=None):
    """Optionally materialise only one action. Always read the live assignment."""
    # Pairs of optional OR predicates force SQLite to walk unrelated scopes
    # and role permissions on every stream check. Only fixed SQL fragments are
    # selected here. User, exercise and action always remain bound values.
    terms = ["u.id=?", "u.status='active'"]
    parameters = [user_id]
    if scope_id is not None:
        terms.append("a.scope_id=?")
        parameters.append(scope_id)
    if action is not None:
        terms.append("p.permission_code=?")
        parameters.append(action)
    rows = db.execute(
        f"""
      SELECT a.role_code,r.scope_kind,a.scope_id,e.id,e.package_id,p.permission_code,a.id
        FROM core_user u JOIN core_role_assignment a ON a.user_id=u.id AND a.revoked_at IS NULL
        JOIN core_role r ON a.role_code=r.code
        JOIN core_role_permission p ON p.role_code=r.code
        LEFT JOIN dt_exercise_scope s ON s.id=a.scope_id
        LEFT JOIN dt_exercise e ON e.id=s.active_id AND e.scope_id=s.id
       WHERE {" AND ".join(terms)}
         AND NOT (p.permission_code='dt.decision.record' AND EXISTS (
           SELECT 1 FROM core_role_assignment admin WHERE admin.user_id=u.id
           AND admin.role_code='PLATFORM_ADMIN' AND admin.scope_id IS NULL AND admin.revoked_at IS NULL))
         AND ((r.scope_kind='global' AND a.scope_id IS NULL)
           OR (r.scope_kind='exercise' AND a.scope_id IS NOT NULL AND e.id IS NOT NULL))
       ORDER BY a.role_code,a.scope_id,p.permission_code""",
        parameters,
    )
    by_scope = {}
    for role, kind, scope, generation, package, permission, assignment in rows:
        if (role, permission) not in BINDINGS or ROLES[role][1] != kind:
            continue
        if not allowed_identity(user_id, role):
            continue
        item = by_scope.setdefault(
            (role, scope),
            dict(
                role_code=role, scope_id=scope, generation=generation, content_version=package, permissions=[]
            ),
        )
        if action is not None:
            item["assignment_id"] = assignment
        item["permissions"].append(permission)
    return list(by_scope.values())


def _missing() -> Problem:
    return Problem(404, "NOT_FOUND", "Resource unavailable.")


def _denied() -> Problem:
    return Problem(403, "PERMISSION_DENIED", "This action is not available.")


def authorize(
    db: sqlite3.Connection,
    user_id: str,
    permission: str,
    *,
    scope_id: str | None = None,
    role: str | None = None,
) -> "Principal":
    from aimi.core.http import Principal

    active = grants(db, user_id, scope_id=scope_id)
    candidates = [
        g for g in active if permission in g["permissions"] and (role is None or role == g["role_code"])
    ]
    if scope_id is not None:
        # Global management uses its own endpoints, never the operational guard.
        candidates = [g for g in candidates if g["scope_id"] == scope_id]
        if not candidates:
            if any(g["scope_id"] == scope_id for g in active):
                raise _denied()
            raise _missing()
    if not candidates:
        raise _denied()
    # Prefer least-privileged read access. Select a single effective role for the operation.
    role = min((g["role_code"] for g in candidates), key=MATRIX[permission].index)
    selected = [g for g in candidates if g["role_code"] == role]
    return Principal(
        user_id,
        role,
        ROLES[role][1] == "global",
        frozenset(selected[0]["permissions"]),
        frozenset(g["scope_id"] for g in selected if g["scope_id"] is not None),
    )


def require(permission: str):
    """FastAPI dependency for an initial check. Writes recheck on the committing connection."""
    if permission not in MATRIX:
        raise ValueError("Unknown route permission")

    def dependency(request: Request):
        from aimi.core.http import principal

        with closing(connect(request.app.state.db_path)) as db:
            return principal(db, request, permission)

    return dependency


def scopes_for(db: sqlite3.Connection, user_id: str, permission: str) -> tuple[str, ...]:
    """Pass the resulting logical IDs to SQLAlchemy .in_() before totals, search or pagination."""
    return tuple(
        sorted(
            {
                g["scope_id"]
                for g in grants(db, user_id)
                if g["scope_id"] is not None and permission in g["permissions"]
            }
        )
    )


def access_scope(
    db: sqlite3.Connection,
    *,
    user_id: str,
    permission: str,
    scope_id: str,
    correlation_id: str,
    operation_id: str,
    role: str | None = None,
    generation: str | None = None,
) -> AccessScope:
    """Resolve an operational grant in the transaction that will read or publish."""
    # Streaming consumers recheck access twice per delivery. Avoid fetching
    # unrelated permissions on every poll. Never cache a principal or role.
    # Keep full authorization for denial semantics (hidden scope vs. wrong
    # action), global calls and explicit role selection.
    matches = _grants(db, user_id, scope_id, permission) if scope_id and role is None and permission else []
    if matches:
        selected = min(matches, key=lambda g: MATRIX[permission].index(g["role_code"]))
        effective = selected["role_code"]
        # For a scoped read within one snapshot the join above already checked
        # the active actor, assignment, role, permission and current exercise.
        # Keep the assignment identity so revoke/regrant fails the send check.
        # Every poll and every post-encoding check still opens a fresh snapshot.
        if permission == "dt.exercise.read" and db.in_transaction:
            if generation is not None and generation != selected["generation"]:
                raise Conflict("STALE_GENERATION", correlation_id)
            return AccessScope(
                user_id,
                effective,
                permission,
                scope_id,
                selected["generation"],
                correlation_id,
                operation_id,
                selected["assignment_id"],
            )
    else:
        effective = authorize(db, user_id, permission, scope_id=scope_id, role=role).role
    scope = resolve(
        db,
        actor=user_id,
        role=effective,
        permission=permission,
        scope_id=scope_id,
        correlation_id=correlation_id,
        operation_id=operation_id,
    )
    if generation is not None and generation != scope.generation:
        raise Conflict("STALE_GENERATION", correlation_id)
    return scope


# Static table names and parent joins only. Never interpolate a caller-provided identifier.
_CHILD = {
    kind: f"SELECT 1 FROM {table} WHERE id=? AND exercise_id=?"
    for kind, table in {
        "entity": "dt_entity",
        "area": "dt_area",
        "report": "dt_report",
        "baseline": "dt_baseline",
        "option": "dt_option",
        "task": "core_task",
        "run": "dt_run",
        "decision": "dt_decision",
        "comparison": "dt_comparison",
        "case_set": "dt_case_set",
        "batch": "dt_batch",
        "execution": "dt_execution",
        "event": "dt_event_template",
        "source": "dt_source",
        "feed_batch": "core_feed_batch",
        "update": "dt_package_update",
        "objective": "dt_objective",
        "rehearsal": "dt_rehearsal",
        "outcome": "dt_outcome",
        "review_note": "dt_review_note",
        "generation": "dt_generation",
    }.items()
}
_CHILD.update(
    {
        "location": "SELECT 1 FROM dt_location c JOIN dt_area p ON p.id=c.area_id WHERE c.id=? AND p.exercise_id=?",
        "option_version": "SELECT 1 FROM dt_option_version c JOIN dt_option p ON p.id=c.option_id WHERE c.id=? AND p.exercise_id=?",
        "case": "SELECT 1 FROM dt_case c JOIN dt_case_set p ON p.id=c.case_set_id WHERE c.id=? AND p.exercise_id=?",
        "package": "SELECT 1 FROM dt_exercise WHERE package_id=? AND id=?",
        "assumption": "SELECT 1 FROM dt_assumption c JOIN dt_entity p ON p.id=c.entity_id WHERE c.id=? AND p.exercise_id=?",
        "conflict": "SELECT 1 FROM dt_conflict c JOIN dt_entity p ON p.id=c.entity_id WHERE c.id=? AND p.exercise_id=?",
        "injection": "SELECT 1 FROM dt_injection c JOIN dt_event_template p ON p.id=c.event_template_id WHERE c.id=? AND p.exercise_id=?",
        "scene": "SELECT 1 FROM dt_scene c JOIN dt_exercise p ON p.package_id=c.package_id WHERE c.id=? AND p.id=?",
        "asset": "SELECT 1 FROM dt_asset c JOIN dt_exercise p ON p.package_id=c.package_id WHERE c.model_key=? AND p.id=?",
        "position": "SELECT 1 FROM dt_position WHERE report_id=? AND exercise_id=?",
        "change_event": "SELECT 1 FROM core_change_event WHERE seq=? AND exercise_id=?",
    }
)
_INGEST_REFERENCES = frozenset(
    {"feed_batch", "source", "report", "entity", "position", "location", "area", "event"}
)
_PARENTS = {
    ("location", "area"): "SELECT 1 FROM dt_location WHERE id=? AND area_id=?",
    ("case", "case_set"): "SELECT 1 FROM dt_case WHERE id=? AND case_set_id=?",
    ("option_version", "option"): "SELECT 1 FROM dt_option_version WHERE id=? AND option_id=?",
    ("run", "option_version"): "SELECT 1 FROM dt_run WHERE id=? AND option_version_id=?",
    ("run", "comparison"): "SELECT 1 FROM dt_comparison_run WHERE run_id=? AND comparison_id=?",
    ("execution", "decision"): "SELECT 1 FROM dt_execution WHERE id=? AND decision_id=?",
    ("report", "entity"): "SELECT 1 FROM dt_report WHERE id=? AND entity_id=?",
    ("scene", "package"): "SELECT 1 FROM dt_scene WHERE id=? AND package_id=?",
    ("asset", "package"): "SELECT 1 FROM dt_asset WHERE model_key=? AND package_id=?",
    ("assumption", "entity"): "SELECT 1 FROM dt_assumption WHERE id=? AND entity_id=?",
    ("conflict", "entity"): "SELECT 1 FROM dt_conflict WHERE id=? AND entity_id=?",
    ("injection", "event"): "SELECT 1 FROM dt_injection WHERE id=? AND event_template_id=?",
    ("outcome", "execution"): "SELECT 1 FROM dt_outcome WHERE id=? AND execution_id=?",
    ("run", "baseline"): "SELECT 1 FROM dt_run WHERE id=? AND baseline_id=?",
    ("run", "batch"): "SELECT 1 FROM dt_run WHERE id=? AND batch_id=?",
    ("run", "decision"): "SELECT 1 FROM dt_decision_run WHERE run_id=? AND decision_id=?",
    ("position", "entity"): "SELECT 1 FROM dt_position WHERE report_id=? AND entity_id=?",
}


def verify_child(
    db: sqlite3.Connection,
    scope: AccessScope,
    kind: str,
    identifier: str,
    *,
    parent: tuple[str, str] | None = None,
) -> None:
    """Validate both sides of nested lookups, including their relationship, inside a read or write unit."""
    if not db.in_transaction:
        db.execute("BEGIN")
        try:
            return verify_child(db, scope, kind, identifier, parent=parent)
        finally:
            db.rollback()
    current = access_scope(
        db,
        user_id=scope.actor,
        permission=scope.permission,
        scope_id=scope.scope_id,
        role=scope.role,
        correlation_id=scope.correlation_id,
        operation_id=scope.operation_id,
        generation=scope.generation,
    )
    if current.assignment_id != scope.assignment_id:
        raise _missing()
    if current.role == SERVICE and (
        kind not in _INGEST_REFERENCES or (parent is not None and parent[0] not in _INGEST_REFERENCES)
    ):
        raise _missing()
    if kind not in _CHILD or not db.execute(_CHILD[kind], (identifier, current.generation)).fetchone():
        raise _missing()
    if parent is not None:
        parent_kind, parent_id = parent
        relation = _PARENTS.get((kind, parent_kind))
        if (
            not relation
            or not db.execute(_CHILD[parent_kind], (parent_id, current.generation)).fetchone()
            or not db.execute(relation, (identifier, parent_id)).fetchone()
        ):
            raise _missing()


def check_approval(db: sqlite3.Connection, scope: AccessScope, option_version_id: str) -> None:
    """Bind approval to the actual authors, even when their planning grant was later revoked."""
    if not db.in_transaction:
        raise ValueError("Check approval inside the decision transaction")
    if scope.permission != "dt.decision.record":
        raise _denied()
    verify_child(db, scope, "option_version", option_version_id)
    if db.execute(
        """SELECT 1 FROM dt_option_version v JOIN dt_option o ON o.id=v.option_id
       LEFT JOIN dt_generation g ON g.id=o.generation_id
       WHERE v.id=? AND o.exercise_id=? AND ? IN (v.created_by,o.created_by,g.created_by)""",
        (option_version_id, scope.generation, scope.actor),
    ).fetchone():
        raise _denied()
