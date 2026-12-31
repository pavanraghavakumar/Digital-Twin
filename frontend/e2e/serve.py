"""Launch only the local test API with a fresh disposable real SQLite store."""

import os
import secrets
import subprocess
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
    training = [north, yard, scopes["EX-AIR-01"], scopes["EX-PORT-01"]]
    identities = {
        "planning-planner": [("DT_PLANNER", north)],
        "training-planner": [("DT_PLANNER", key) for key in training],
        "training-viewer": [("DT_VIEWER", key) for key in training],
        "training-owner": [("DT_DECISION_OWNER", key) for key in training],
        "planning-owner": [("DT_DECISION_OWNER", north)],
        "planning-reviewer": [("DT_REVIEWER", north)],
        "planning-viewer": [("DT_VIEWER", north)],
        "story-viewer": [("DT_VIEWER", key) for key in scopes.values()],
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
    if os.environ.get("AIMI_E2E_COLLECTION") == "1":
        from aimi.dt.collection import CODES

        identities["collection-planner"] = [("DT_PLANNER", scopes[code]) for code in CODES]
        identities["collection-owner"] = [("DT_DECISION_OWNER", scopes[code]) for code in CODES]
        identities["collection-reviewer"] = [("DT_REVIEWER", scopes[code]) for code in CODES]
        identities["ingest"].extend(("INGEST_SERVICE", scopes[code]) for code in CODES)
        # The training review suite owns these four fresh scopes. Never add
        # assignments to the original training users or a supplied installation.
        review = [yard, scopes["EX-AIR-01"], scopes["EX-LANTERN-01"], scopes["EX-PORT-01"]]
        identities["review-planner"] = [("DT_PLANNER", scope) for scope in review]
        identities["review-owner"] = [("DT_DECISION_OWNER", scope) for scope in review]
        identities["review-reader"] = [("DT_REVIEWER", scope) for scope in review]
        identities["ingest"].extend(("INGEST_SERVICE", scope) for scope in review if scope != yard)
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
        timeout=10,
        trust_env=False,
    ) as client:
        while not stop.is_set():
            started = time.monotonic()
            try:
                csrf = step(client, credentials, csrf)
            except httpx.HTTPStatusError as exc:
                # Match the production service on transient outages and throttling.
                # A persistent permission failure must still fail the rehearsal.
                delay = exc.response.headers.get("Retry-After", "")
                if exc.response.status_code in (401, 429) and delay.isdecimal() and len(delay) <= 3:
                    csrf = None
                    stop.wait(max(1, int(delay)))
                    continue
                if exc.response.status_code < 500:
                    raise
            except httpx.TransportError:
                stop.wait(0.25)
                continue
            stop.wait(max(0, 3 - (time.monotonic() - started)))


def observe_access_checks(app):
    """Report slow catalogue calls in the opt-in rehearsal without logging request data."""

    async def observed(scope, receive, send):
        if scope["type"] != "http" or not scope["path"].endswith("/lantern-basin/stories"):
            return await app(scope, receive, send)
        start = time.perf_counter()
        try:
            return await app(scope, receive, send)
        finally:
            elapsed = time.perf_counter() - start
            if elapsed > 0.5:
                print(f"Slow story access check in ASGI: {elapsed:.3f} s", file=sys.stderr, flush=True)

    return observed


def main():
    from aimi.app import create_app
    from aimi.cli.server import loopback_config
    from aimi.core.db import initialize
    from aimi.dt.fixture.repository import seed
    from aimi.dt.packages import seed_examples

    web = Path(os.environ.get("AIMI_E2E_WEB") or ROOT / "frontend/dist/aimi/browser").resolve()
    if not (web / "index.html").is_file():
        raise RuntimeError("Build the Angular bundle with npm run build before running Playwright.")
    # The npm launcher also cleans this private parent if Playwright kills
    # the server. Direct launches keep Python's ordinary temporary directory.
    with TemporaryDirectory(prefix="aimi-e2e-", dir=os.environ.get("AIMI_E2E_RUN_DIR") or None) as work:
        path = Path(work) / "test.db"
        secret = os.environ.get("AIMI_E2E_SECRET")
        port = int(os.environ.get("AIMI_E2E_PORT", "18873"))
        token = secrets.token_urlsafe(32)
        if secret:
            seed_examples(
                path,
                include_lantern=True,
                include_training=True,
                include_collection=os.environ.get("AIMI_E2E_COLLECTION") == "1",
            )
        with closing(initialize(path)) as db:
            if secret:
                seed_access(db, secret)
                # Only the dedicated picture run uses this expanded register.
                # The ordinary North Hall rehearsal must still start at ten.
                if os.environ.get("AIMI_E2E_REGISTER") == "1":
                    from types import SimpleNamespace

                    from tests.information.test_synthetic_profiles import install_register

                    generation = db.execute(
                        "SELECT active_id FROM dt_exercise_scope WHERE code='EX-NORTH-01'"
                    ).fetchone()[0]
                    install_register(SimpleNamespace(db=db, north={"generation": generation}))
        seed(path)
        stop = Event()
        thread = Thread(target=feed_loop, args=(port, token, secret, stop), daemon=True) if secret else None
        heartbeat = Path(work) / "worker-heartbeat.json"
        app = create_app(path, web=web, feed_token=token, heartbeat=heartbeat)
        worker = None
        shutdown = Path(work) / "worker.stop"
        if thread:
            thread.start()
            # Scope the failed-case exercise to its own disposable Playwright store.
            command = ["-m", "aimi.worker"]
            if os.environ.get("AIMI_E2E_RETRY") == "1":
                command = [str(ROOT / "frontend/e2e/retry_worker.py")]
            worker = subprocess.Popen(
                [
                    sys.executable,
                    *command,
                    "--db",
                    str(path),
                    "--heartbeat",
                    str(heartbeat),
                    "--stop-file",
                    str(shutdown),
                ],
                cwd=ROOT / "backend",
                # Playwright waits for its web-server pipes to reach EOF. The worker
                # and its pool must not keep those pipes open during teardown.
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env={k: v for k, v in os.environ.items() if k != "AIMI_E2E_SECRET"},
            )
        try:
            server_app = observe_access_checks(app) if os.environ.get("AIMI_LANTERN_REALTIME") == "1" else app
            uvicorn.Server(loopback_config(server_app, port)).run()
        finally:
            stop.set()
            if worker:
                shutdown.touch()
                try:
                    worker.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait()
            if thread:
                thread.join(timeout=10)


if __name__ == "__main__":
    main()
