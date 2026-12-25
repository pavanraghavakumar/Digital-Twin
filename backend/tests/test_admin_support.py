"""An actual WAL store with independently scoped identities and server-side sessions."""

from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.core.db import create_exercise, immediate, initialize
from aimi.core.http import digest
from aimi.core.permissions import SERVICE_ID, migrate

NOW = 1_800_000_000_000
BASE = "/api/v1/admin"
EVIDENCE = Path(__file__).parents[2] / "fixtures" / "db" / "evidence.sql"


def grant(db, user, role, scope=None):
    key = f"{user}/{role}/{scope}"
    db.execute(
        """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
        VALUES(?,?,?,?,?)""",
        (key, user, role, scope, NOW),
    )
    return key


def token(db, user, name):
    db.execute(
        """INSERT INTO core_session(token_hash,user_id,csrf_hash,created_at,last_seen_at,expires_at)
                 VALUES(?,?,?,?,?,?)""",
        (digest(name), user, digest("csrf"), NOW, NOW, NOW + 100000),
    )


@pytest.fixture
def store(tmp_path):
    with closing(initialize(tmp_path / "aimi.sqlite")) as db:
        db.executescript(EVIDENCE.read_text(encoding="utf8"))
        migrate(db)
        db.execute("UPDATE core_user SET must_change_password=0")
        for user in ("admin", "audit", "none", SERVICE_ID):
            db.execute(
                """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
              VALUES(?,?,?,'!disabled',0,?)""",
                (user, user, "Account " + user, NOW),
            )
        other, generation = immediate(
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
                now=NOW,
            ),
        )
        grant(db, "admin", "PLATFORM_ADMIN")
        grant(db, "audit", "SECURITY_AUDITOR")
        grant(db, "author", "DT_PLANNER", "scope")
        grant(db, "author", "DT_VIEWER", other)
        grant(db, "owner", "DT_DECISION_OWNER", "scope")
        grant(db, SERVICE_ID, "INGEST_SERVICE", "scope")
        for user in ("admin", "audit", "none", "author", "owner", SERVICE_ID):
            token(db, user, user)
        token(db, "author", "author-two")
        yield db, other, generation


@pytest.fixture
def runtime(store, tmp_path):
    app = create_app(tmp_path / "aimi.sqlite", log_dir=tmp_path / "logs", now=lambda: NOW)
    with TestClient(app, base_url="http://127.0.0.1") as client:
        client.headers.update({"X-CSRF-Token": "csrf", "X-Correlation-ID": "trace-A", "If-Match": '"1"'})
        client.cookies.set("aimi_session", "admin")
        yield client, *store
    for handler in app.state.logger.handlers:
        handler.close()
