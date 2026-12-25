"""Launch only the local test API with a fresh disposable real SQLite store."""

import os
import secrets
import sys
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
from uuid import uuid4

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def seed_access(db, secret: str) -> None:
    from aimi.core.auth import hash_password
    from aimi.core.permissions import SERVICE_ID, migrate

    migrate(db)
    now = time.time_ns() // 1_000_000
    scopes = dict(db.execute("SELECT code,id FROM dt_exercise_scope"))
    north, yard = scopes["EX-NORTH-01"], scopes["EX-YARD-01"]
    identities = {
        "north-planner": [("DT_PLANNER", north)],
        "north-viewer": [("DT_VIEWER", north)],
        "yard-planner": [("DT_PLANNER", yard)],
        "yard-viewer": [("DT_VIEWER", yard)],
        "manager": [("PLATFORM_ADMIN", None)],
        "tab-manager": [("PLATFORM_ADMIN", None)],
        "second-manager": [("PLATFORM_ADMIN", None)],
        "auditor": [("SECURITY_AUDITOR", None)],
        "planner-a": [("DT_PLANNER", north), ("DT_VIEWER", yard)],
        "decision-owner": [("DT_DECISION_OWNER", north)],
        "reviewer": [("DT_REVIEWER", north)],
        "viewer": [("DT_VIEWER", north)],
        "unassigned": [],
        "first-use": [("PLATFORM_ADMIN", None)],
        "locked-test": [],
        "recipient": [],
        "ingest": [("INGEST_SERVICE", north), ("INGEST_SERVICE", yard)],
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


def feed_loop(port: int, token: str, secret: str, stop: Event) -> None:
    from aimi.feed.__main__ import step

    credentials = {"username": "ingest", "password": secret}
    csrf = None
    with httpx.Client(
        base_url=f"http://127.0.0.1:{port}/api/v1/",
        headers={"Authorization": "Bearer " + token},
        trust_env=False,
    ) as client:
        while not stop.is_set():
            started = time.monotonic()
            try:
                csrf = step(client, credentials, csrf)
            except httpx.TransportError:
                stop.wait(0.25)
                continue
            stop.wait(max(0, 3 - (time.monotonic() - started)))


def main():
    from aimi.app import create_app
    from aimi.core.db import initialize
    from aimi.dt.fixture.repository import seed
    from aimi.dt.packages import seed_examples

    if not (ROOT / "frontend/dist/aimi/browser/index.html").is_file():
        raise RuntimeError("Build the Angular bundle with npm run build before running Playwright.")
    with TemporaryDirectory(prefix="aimi-e2e-") as work:
        path = Path(work) / "test.db"
        secret = os.environ.get("AIMI_E2E_SECRET")
        port = int(os.environ.get("AIMI_E2E_PORT", "18873"))
        token = secrets.token_urlsafe(32)
        if secret:
            seed_examples(path)
        with closing(initialize(path)) as db:
            if secret:
                seed_access(db, secret)
        seed(path)
        stop = Event()
        thread = Thread(target=feed_loop, args=(port, token, secret, stop), daemon=True) if secret else None
        app = create_app(path, feed_token=token)
        if thread:
            thread.start()
        try:
            uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
        finally:
            stop.set()
            if thread:
                thread.join(timeout=10)


if __name__ == "__main__":
    main()
