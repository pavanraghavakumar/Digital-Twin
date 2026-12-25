"""Apply this subquery to every operational total and page before filtering, grouping or limiting."""

from sqlalchemy import column, select, table

from .migration import ADMIN, MATRIX, ROLES, allowed_identity

_GRANT = table(
    "core_role_assignment", column("role_code"), column("scope_id"), column("user_id"), column("revoked_at")
)
_ROLE = table("core_role", column("code"), column("scope_kind"))
_PERMISSION = table("core_role_permission", column("role_code"), column("permission_code"))
_USER = table("core_user", column("id"), column("status"))
_SCOPE = table("dt_exercise_scope", column("id"), column("active_id"))
_EXERCISE = table("dt_exercise", column("id"), column("scope_id"))


def permitted_generations(user_id: str, permission: str = "dt.exercise.read", *, role: str | None = None):
    """Return an active-generation SELECT for exercise_id.in_(...). Global grants grant no evidence."""
    roles = [
        r
        for r in MATRIX.get(permission, ())
        if ROLES[r][1] == "exercise" and (role is None or r == role) and allowed_identity(user_id, r)
    ]
    source = (
        _GRANT.join(_ROLE, _GRANT.c.role_code == _ROLE.c.code)
        .join(_PERMISSION, _ROLE.c.code == _PERMISSION.c.role_code)
        .join(_USER, _USER.c.id == _GRANT.c.user_id)
        .join(_SCOPE, _SCOPE.c.id == _GRANT.c.scope_id)
        .join(_EXERCISE, (_EXERCISE.c.id == _SCOPE.c.active_id) & (_EXERCISE.c.scope_id == _SCOPE.c.id))
    )
    selected = (
        select(_SCOPE.c.active_id)
        .select_from(source)
        .where(
            _USER.c.id == user_id,
            _USER.c.status == "active",
            _GRANT.c.revoked_at.is_(None),
            _ROLE.c.code.in_(roles),
            _ROLE.c.scope_kind == "exercise",
            _PERMISSION.c.permission_code == permission,
        )
    )
    if permission == "dt.decision.record":
        admin = _GRANT.alias("admin")
        selected = selected.where(
            ~select(admin.c.user_id)
            .where(
                admin.c.user_id == user_id,
                admin.c.role_code == ADMIN,
                admin.c.scope_id.is_(None),
                admin.c.revoked_at.is_(None),
            )
            .exists()
        )
    return selected.distinct()
