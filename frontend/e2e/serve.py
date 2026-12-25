"""Launch only the local test API with a fresh disposable real SQLite store."""

import os
import sys
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def seed_access(db, secret: str) -> None:
    from aimi.core.auth import hash_password
    from aimi.core.db import create_exercise, immediate
    from aimi.core.permissions import SERVICE_ID, migrate

    db.executescript((ROOT / "fixtures/db/evidence.sql").read_text(encoding="utf8"))
    migrate(db)
    now = time.time_ns() // 1_000_000
    other, _ = immediate(
        db,
        lambda c: create_exercise(
            c,
            code="EX-B",
            name="Synthetic test",
            package_id="pkg",
            snapshot="initial",
            context="corps_division",
            start_xt=0,
            operation_id="second",
            now=now,
        ),
    )
    identities = {
        "manager": [("PLATFORM_ADMIN", None)],
        "tab-manager": [("PLATFORM_ADMIN", None)],
        "second-manager": [("PLATFORM_ADMIN", None)],
        "auditor": [("SECURITY_AUDITOR", None)],
        "planner-a": [("DT_PLANNER", "scope"), ("DT_VIEWER", other)],
        "decision-owner": [("DT_DECISION_OWNER", "scope")],
        "reviewer": [("DT_REVIEWER", "scope")],
        "viewer": [("DT_VIEWER", "scope")],
        "unassigned": [],
        "first-use": [("PLATFORM_ADMIN", None)],
        "locked-test": [],
        "recipient": [],
        "ingest": [("INGEST_SERVICE", "scope")],
    }
    for username, grants in identities.items():
        user_id = SERVICE_ID if username == "ingest" else username
        db.execute(
            """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
               VALUES(?,?,?,?,?,?)""",
            (
                user_id,
                username,
                "Test " + username,
                hash_password(secret),
                int(username == "first-use"),
                now,
            ),
        )
        for role, scope in grants:
            db.execute(
                """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
                   VALUES(?,?,?,?,?)""",
                (str(uuid4()), user_id, role, scope, now),
            )


def main():
    from aimi.app import create_app
    from aimi.core.db import initialize
    from aimi.dt.fixture.repository import seed

    if not (ROOT / "frontend/dist/aimi/browser/index.html").is_file():
        raise RuntimeError(
            "Build the Angular bundle with npm run build before running Playwright."
        )
    with TemporaryDirectory(prefix="aimi-e2e-") as work:
        path = Path(work) / "test.db"
        with closing(initialize(path)) as db:
            if secret := os.environ.get("AIMI_E2E_SECRET"):
                seed_access(db, secret)
        seed(path)
        uvicorn.run(create_app(path), host="127.0.0.1", port=18873, log_level="warning")


if __name__ == "__main__":
    main()
