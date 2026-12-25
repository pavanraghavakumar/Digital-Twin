"""Data-only v2.4 permission migration. No schema change or implicit membership."""

import sqlite3

from aimi.core.db import immediate

ADMIN = "PLATFORM_ADMIN"
AUDITOR = "SECURITY_AUDITOR"
SERVICE = "INGEST_SERVICE"
SERVICE_ID = "4c97e80f-8b62-4b43-bb5e-8010a5154a78"
PLANNER = "DT_PLANNER"
OWNER = "DT_DECISION_OWNER"
REVIEWER = "DT_REVIEWER"
VIEWER = "DT_VIEWER"

ROLES = {
    ADMIN: ("Platform administrator", "global"),
    AUDITOR: ("Security auditor", "global"),
    PLANNER: ("Planner", "exercise"),
    OWNER: ("Decision owner", "exercise"),
    REVIEWER: ("Reviewer", "exercise"),
    VIEWER: ("Viewer", "exercise"),
    SERVICE: ("Ingest service", "exercise"),
}
MATRIX = {
    "core.user.manage": (ADMIN,),
    "core.role.manage": (ADMIN,),
    "core.config.manage": (ADMIN,),
    "core.audit.read": (AUDITOR,),
    "core.demo.reset": (ADMIN,),
    "core.archive.manage": (ADMIN,),
    "dt.exercise.read": (VIEWER, REVIEWER, OWNER, PLANNER),
    "dt.exercise.manage": (PLANNER, ADMIN),
    "dt.report.ingest": (SERVICE, PLANNER),
    "dt.update.apply": (PLANNER,),
    "dt.clock.control": (PLANNER,),
    "dt.assumption.record": (PLANNER,),
    "dt.baseline.create": (PLANNER,),
    "dt.option.edit": (PLANNER,),
    "dt.run.execute": (PLANNER,),
    "dt.decision.record": (OWNER,),
    "dt.review.write": (REVIEWER,),
    "dt.feed.control": (PLANNER, ADMIN),
    "dt.exercise.reset": (PLANNER, ADMIN),
    "dt.feed.run": (SERVICE,),
}
BINDINGS = {(role, permission) for permission, roles in MATRIX.items() for role in roles}


def allowed_identity(user_id: str, role: str) -> bool:
    """The unattended identity and all interactive accounts are disjoint."""
    return (user_id == SERVICE_ID) == (role == SERVICE)


def migrate(db: sqlite3.Connection) -> None:
    """Install missing seed rows atomically. Refuse drift that would broaden privileges."""

    def apply(c):
        c.executemany(
            "INSERT OR IGNORE INTO core_role(code,name,scope_kind) VALUES(?,?,?)",
            [(code, *values) for code, values in ROLES.items()],
        )
        c.executemany(
            "INSERT OR IGNORE INTO core_permission(code,description) VALUES(?,?)",
            [(p, p.replace(".", " ")) for p in MATRIX],
        )
        c.executemany(
            "INSERT OR IGNORE INTO core_role_permission(role_code,permission_code) VALUES(?,?)",
            sorted(BINDINGS),
        )
        if any(
            role in ROLES and ROLES[role][1] != kind
            for role, kind in c.execute("SELECT code,scope_kind FROM core_role")
        ):
            raise ValueError("Stored role scope conflicts with the v2.4 permission matrix.")
        if any(
            (role in ROLES or perm in MATRIX) and (role, perm) not in BINDINGS
            for role, perm in c.execute("SELECT role_code,permission_code FROM core_role_permission")
        ):
            raise ValueError("Unexpected role permission. Review the stored grant matrix before setup.")
        if c.execute("""SELECT 1 FROM core_role_assignment a JOIN core_role r ON r.code=a.role_code
            WHERE a.revoked_at IS NULL AND ((a.scope_id IS NULL) != (r.scope_kind='global')) LIMIT 1""").fetchone():
            raise ValueError("An active grant is inconsistent with its role scope.")
        if c.execute(
            """SELECT 1 FROM core_role_assignment WHERE revoked_at IS NULL
                       AND ((user_id=?) != (role_code=?)) LIMIT 1""",
            (SERVICE_ID, SERVICE),
        ).fetchone():
            raise ValueError("An active grant mixes service and human identities.")

    if db.in_transaction:
        apply(db)
    else:
        immediate(db, apply)
