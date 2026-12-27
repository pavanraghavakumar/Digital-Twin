"""Add missing built-in scenarios to a previously provisioned demonstration."""

from contextlib import closing
from uuid import uuid4

from aimi.core.admin.provision import DEMO_USERS, MARKER
from aimi.core.auth import revoke_sessions
from aimi.core.db import audit, connect, immediate
from aimi.core.db.transaction import utc_ms
from aimi.core.permissions.migration import ROLES, allowed_identity
from aimi.dt.collection import CODES
from aimi.dt.packages import PUBLISH_LOCK, ROOT, build_package, check, publish, staged, unpack

INSTALLER = "demo-package-installer"


def _original_roles(db):
    # Require the immutable provisioning receipts, not just a matching name.
    # Require the role on every exercise at provisioning, so a deliberately
    # limited --scope selection cannot become broad access after an upgrade.
    candidates = db.execute(
        """SELECT DISTINCT u.id,u.username,a.role_code
           FROM core_audit_event marker
           JOIN core_audit_event created ON created.operation_id=marker.operation_id
             AND created.action='user.created'
           JOIN core_user u ON u.id=created.object_id AND u.status='active'
           JOIN core_role_assignment a ON a.user_id=u.id AND a.scope_id IS NOT NULL
           JOIN core_audit_event grant_event ON grant_event.object_id=a.id
             AND grant_event.operation_id=marker.operation_id AND grant_event.action='role.granted'
           WHERE marker.action=? AND a.revoked_at IS NULL
             AND NOT EXISTS (
                 SELECT 1 FROM core_audit_event initial
                 WHERE initial.action='dt.package.imported' AND initial.seq<marker.seq
                   AND initial.scope_id IS NOT NULL
                   AND NOT EXISTS (
                       SELECT 1 FROM core_role_assignment original
                       JOIN core_audit_event receipt ON receipt.object_id=original.id
                         AND receipt.operation_id=marker.operation_id AND receipt.action='role.granted'
                       WHERE original.user_id=u.id AND original.role_code=a.role_code
                         AND original.scope_id=initial.scope_id AND original.revoked_at IS NULL))
             AND NOT EXISTS (SELECT 1 FROM core_role_assignment old
                 WHERE old.user_id=u.id AND old.role_code=a.role_code AND old.revoked_at IS NOT NULL)
             AND NOT EXISTS (SELECT 1 FROM core_role_assignment other
                 WHERE other.user_id=u.id AND other.scope_id IS NULL AND other.revoked_at IS NULL)""",
        (MARKER,),
    )
    return [
        (user, role)
        for user, name, role in candidates
        if DEMO_USERS.get(role) == name and ROLES[role][1] == "exercise" and allowed_identity(user, role)
    ]


def _missing(db):
    # A custom or verification store can also use the offline installer and
    # demo identities. Only extend a bundled demo. Its original two examples
    # must have installer receipts predating demo account provisioning.
    bundled = db.execute(
        """SELECT count(DISTINCT s.code)
             FROM core_audit_event imported
             JOIN core_user actor ON actor.id=imported.actor_user_id AND actor.status='disabled'
             JOIN dt_exercise_scope s ON s.id=imported.scope_id
             JOIN core_audit_event marker ON marker.action=? AND marker.seq>imported.seq
            WHERE imported.action='dt.package.imported' AND actor.id=?
              AND s.code IN ('EX-NORTH-01','EX-YARD-01')""",
        (MARKER, INSTALLER),
    ).fetchone()[0]
    if bundled != 2:
        return []
    existing = {
        r[0] for r in db.execute("SELECT code FROM dt_exercise_scope UNION SELECT code FROM dt_package")
    }
    return [code for code in CODES if code not in existing]


def extend_demo(path):
    """Publish only absent scopes. Never replace content, reopen a scope or regrant on restart."""
    with PUBLISH_LOCK, closing(connect(path)) as db:
        pending = _missing(db)
        if not pending:
            return []
        packages = {}
        for code in pending:
            package = unpack(build_package(ROOT / code))
            check(package.code == code, "exercise.json")
            staged(path, package)
            packages[code] = package

        def install(c):
            roles = _original_roles(c)
            now, correlation = utc_ms(), str(uuid4())
            installed = []
            changed_users = set()
            # Repeat collision and authority checks under the SQLite writer lock.
            for code in _missing(c):
                if code not in packages:
                    continue
                op = str(uuid4())
                item = publish(c, packages[code], INSTALLER, None, now, op, correlation, opened=True)
                if item["duplicate"]:
                    continue
                installed.append(item)
                for user, role in roles:
                    grant = str(uuid4())
                    changed_users.add(user)
                    c.execute(
                        """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_by,granted_at)
                           VALUES(?,?,?,?,?,?)""",
                        (grant, user, role, item["id"], INSTALLER, now),
                    )
                    audit(
                        c,
                        action="role.granted",
                        object_type="role_assignment",
                        object_id=grant,
                        correlation_id=correlation,
                        operation_id=op,
                        actor=INSTALLER,
                        scope_id=item["id"],
                        generation=item["generation"],
                        new={"role_code": role, "user_id": user, "scope_id": item["id"]},
                        now=now,
                        reason="Extend the original demo role to a new bundled exercise",
                    )
                    c.execute(
                        """INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id)
                           VALUES(?,'role.granted',?,?)""",
                        (now, grant, item["generation"]),
                    )
            # An existing session must never acquire new permissions silently.
            for user in changed_users:
                c.execute("UPDATE core_user SET version=version+1 WHERE id=?", (user,))
                revoke_sessions(c, user, now)
            return installed

        return immediate(db, install)
