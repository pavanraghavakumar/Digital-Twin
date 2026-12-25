import json
import socket
import subprocess
import time
from contextlib import closing
from pathlib import Path

import httpx
import pytest

from aimi.cli import main
from aimi.cli.demo import owned, start, stop, validate_state
from aimi.cli.preflight import inventory, runtime_errors
from aimi.core.db import connect, immediate
from aimi.core.health import fresh_heartbeat
from aimi.worker import enqueue


def test_preflight():
    assert runtime_errors((3, 14), (3, 52, 0), 11_000_000_000, 0)
    assert runtime_errors((3, 14), (3, 53, 1), 11_000_000_000, 14_000_000_000)
    assert not runtime_errors((3, 14), (3, 51, 3), 11_000_000_000, 0)


def make_web(tmp_path):
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text(
        '<app-root></app-root><script type="module" src="main.js"></script>', encoding="utf8"
    )
    (web / "main.js").write_text("export {};", encoding="utf8")
    return web


def test_launcher_with_real_children(tmp_path):
    web = make_web(tmp_path)
    home = tmp_path / "state"
    with socket.socket() as busy:
        busy.bind(("127.0.0.1", 0))
        busy.listen()
        port = busy.getsockname()[1]
        with pytest.raises(RuntimeError, match="occupied"):
            start(home, web, port, 20)
        assert not (home / "aimi.sqlite").exists()
    try:
        url = start(home, web, port, 120)
        with httpx.Client(base_url=url, trust_env=False) as c:
            status = c.get("/health").json()
            assert status["feed"] == "paused" and status["worker"] == "running" and status["status"] == "ok"
            assert c.get("/api/v1/fixture").json()["total"] == 51
            assert c.get("/").status_code == 200
            with pytest.raises(RuntimeError, match="already running"):
                start(home, web, port, 20)
            assert c.get("/health").json()["database"] == "ok"
            state = json.loads((home / "processes.json").read_text())
            feed = owned(state["feed"])
            assert feed is not None
            Path(state["feed"]["stop"]).touch()
            feed.wait(timeout=15)
            for _ in range(25):
                if c.get("/health").json()["feed"] == "offline":
                    break
                time.sleep(0.5)
            assert c.get("/health").json()["status"] == "degraded"
            assert c.get("/api/v1/fixture").status_code == 200
        with closing(connect(home / "aimi.sqlite")) as db:
            db.execute("UPDATE core_setting SET version=7 WHERE key='probe.staff.001'")
            db.executescript(
                (Path(__file__).parents[2] / "fixtures/db/evidence.sql").read_text(encoding="utf8")
            )
            db.execute("""INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
                SELECT 'feed-grant',id,'INGEST_SERVICE','scope',0 FROM core_user WHERE username='ingest'""")
            db.execute("UPDATE core_feed SET state='running' WHERE exercise_id='gen'")
            db.execute("""INSERT INTO core_feed_batch(id,exercise_id,batch_no,attempt,from_xt,to_xt,
                lease_owner,lease_token,lease_until_at,expected_parts,expected_count,manifest_json,digest,state)
                VALUES('unfinished','gen',2,1,5000,8000,'owner','old',1000,1,1,'{}','staged','pending')""")
        stop(home)
        assert not any(owned(x) for x in state.values())
        # A queued unit survives restart independently of the unfinished feed batch.
        with closing(connect(home / "aimi.sqlite")) as db:
            task = immediate(
                db,
                lambda c: enqueue(
                    c,
                    kind="probe",
                    key="restart",
                    generation="gen",
                    payload={"values": [75, 120]},
                    now=time.time_ns() // 1_000_000,
                ),
            )
        start(home, web, port, 120)
        with httpx.Client(base_url=url, trust_env=False) as c:
            assert c.get("/health").json()["feed"] == "running"
            assert c.get("/api/v1/internal/feed/heartbeat").status_code == 403
        with closing(connect(home / "aimi.sqlite")) as db:
            until = time.monotonic() + 30
            while time.monotonic() < until:
                if (
                    db.execute("SELECT status FROM core_task WHERE id=?", (task,)).fetchone()[0]
                    == "succeeded"
                ):
                    break
                time.sleep(0.2)
            assert tuple(
                db.execute("SELECT status,attempts FROM core_task WHERE id=?", (task,)).fetchone()
            ) == ("succeeded", 1)
            rows = db.execute("SELECT new_json FROM core_audit_event WHERE object_id=?", (task,)).fetchall()
            assert len(rows) == 1 and json.loads(rows[0][0])["result"] == 195
            assert (
                db.execute("SELECT state FROM core_feed_batch WHERE id='unfinished'").fetchone()[0]
                == "pending"
            )
            assert db.execute("SELECT count(*) FROM core_feed_receipt").fetchone()[0] == 1
            # The lifecycle adapter must neither publish an unverified part nor advance the clock.
            assert db.execute("SELECT clock_xt FROM dt_exercise WHERE id='gen'").fetchone()[0] == 5000
            db.execute("UPDATE core_feed SET state='paused' WHERE exercise_id='gen'")
            assert (
                db.execute("SELECT version FROM core_setting WHERE key='probe.staff.001'").fetchone()[0] == 7
            )
            assert (
                db.execute("SELECT count(*) FROM core_setting WHERE key LIKE 'probe.staff.%'").fetchone()[0]
                == 51
            )
        stop(home)
        start(home, web, port, 120)
        with httpx.Client(base_url=url, trust_env=False) as c:
            assert c.get("/health").json()["feed"] == "paused"
        with closing(connect(home / "aimi.sqlite")) as db:
            assert (
                db.execute("SELECT count(*) FROM core_audit_event WHERE object_id=?", (task,)).fetchone()[0]
                == 1
            )
    finally:
        stop(home)
    assert not (home / "processes.json").exists()


def test_missing_service_credential_recovers_only_from_private_backup(tmp_path):
    from aimi.cli.seed import seed

    web = make_web(tmp_path)
    home = tmp_path / "private"
    assert seed(home)
    credentials = home / "service-credentials.json"
    credentials.rename(home / "private-backup.json")
    assert not seed(home)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with pytest.raises(RuntimeError, match="secure backup"):
        start(home, web, port, 20)
    assert not credentials.exists() and not (home / "processes.json").exists()


def test_disabled_feed_allows_administration_after_restart_and_reauthenticates(tmp_path):
    import secrets

    from aimi.cli.seed import seed
    from aimi.core.auth import hash_password
    from aimi.core.permissions import SERVICE_ID

    web = make_web(tmp_path)
    home = tmp_path / "isolated"
    assert seed(home)
    admin = secrets.token_urlsafe(24)
    with closing(connect(home / "aimi.sqlite")) as db:
        db.execute("UPDATE core_user SET status='disabled' WHERE id=?", (SERVICE_ID,))
        db.execute(
            "UPDATE core_user SET password_hash=?,must_change_password=0 WHERE username='admin'",
            (hash_password(admin),),
        )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    try:
        url = start(home, web, port, 45)
        with httpx.Client(base_url=url, timeout=10, trust_env=False) as client:
            first = client.get("/health").json()
            assert first["status"] == "degraded" and first["feed"] == "offline"
            assert first["worker"] == "running"
            token = client.get("/api/v1/auth/bootstrap").json()["csrf_token"]
            me = (
                client.post(
                    "/api/v1/auth/login",
                    headers={"X-CSRF-Token": token},
                    json={"username": "admin", "password": admin},
                )
                .raise_for_status()
                .json()
            )
            for version, state, expected in [
                (1, "active", "paused"),
                (2, "disabled", "offline"),
                (3, "active", "paused"),
            ]:
                client.patch(
                    "/api/v1/admin/users/" + SERVICE_ID,
                    headers={"If-Match": f'"{version}"', "X-CSRF-Token": me["csrf_token"]},
                    json={"status": state, "reason": "Exercise recovery"},
                ).raise_for_status()
                until = time.monotonic() + 25
                while time.monotonic() < until:
                    if client.get("/health").json()["feed"] == expected:
                        break
                    time.sleep(0.25)
                assert client.get("/health").json()["feed"] == expected
                if state == "disabled":
                    with closing(connect(home / "aimi.sqlite")) as db:
                        assert not db.execute(
                            "SELECT 1 FROM core_session WHERE user_id=? AND revoked_at IS NULL", (SERVICE_ID,)
                        ).fetchone()
                    time.sleep(1.5)
            assert client.get("/health").json()["status"] == "ok"
    finally:
        stop(home)


def test_invalid_registry_cannot_remove_another_file(tmp_path):
    protected = tmp_path / "leave-alone"
    protected.write_text("keep")
    registry = tmp_path / "processes.json"
    registry.write_text(json.dumps({"foreign": {"stop": str(protected)}}))
    with pytest.raises(RuntimeError, match="Invalid shutdown"):
        stop(tmp_path)
    assert protected.read_text() == "keep"


def test_worker_spawn_failure_reports_component_and_cleans_api(tmp_path, monkeypatch):
    web = make_web(tmp_path)
    home = tmp_path / "state"
    real_spawn = subprocess.Popen
    children = []

    def spawn(command, *args, **kwargs):
        if command[1:3] == ["-m", "aimi.worker"]:
            raise OSError("private launcher path")
        child = real_spawn(command, *args, **kwargs)
        children.append(child)
        return child

    monkeypatch.setattr(subprocess, "Popen", spawn)
    with socket.socket() as local:
        local.bind(("127.0.0.1", 0))
        port = local.getsockname()[1]
    with pytest.raises(RuntimeError, match="worker failed to start") as error:
        start(home, web, port, 20)
    assert "private launcher path" not in str(error.value)
    assert children and all(p.poll() is not None for p in children)
    assert not (home / "processes.json").exists()
    assert (home / "aimi.sqlite").is_file()


@pytest.mark.parametrize("reference", ["missing.js", "https://example.invalid/main.js", "../outside.js", ""])
def test_preflight_rejects_broken_or_nonlocal_web_assets(tmp_path, reference):
    web = make_web(tmp_path)
    (tmp_path / "outside.js").write_text("export {};")
    (web / "index.html").write_text(f'<app-root></app-root><script src="{reference}"></script>')
    home = tmp_path / "home"
    report = inventory(home, web, True)
    assert report["runtime_errors"]
    assert not home.exists()


def test_preflight_counts_legacy_rollback(tmp_path):
    home = tmp_path / "state"
    rollback = home / "legacy-rollback"
    rollback.mkdir(parents=True)
    (rollback / "fixture").write_bytes(b"12345")
    report = inventory(home, make_web(tmp_path), True)
    assert not report["runtime_errors"]
    assert report["working_set_bytes"]["legacy-rollback"] == 5


def test_preflight_checks_lazy_chunks_and_separates_private_storage(tmp_path):
    web = make_web(tmp_path)
    (web / "main.js").write_text('import("./chunk-chart.js");')
    assert inventory(tmp_path / "app", web, True)["runtime_errors"]
    (web / "chunk-chart.js").write_text('export const title = "chart";')
    assert not inventory(tmp_path / "app", web, True)["runtime_errors"]
    assert inventory(web / "private", web, True)["runtime_errors"]


@pytest.mark.parametrize("value", [None, 1, [], False])
def test_invalid_stop_path_is_rejected_safely(tmp_path, value):
    with pytest.raises(RuntimeError, match="Invalid shutdown"):
        validate_state(
            tmp_path, {"worker": {"pid": 101, "created": 10, "module": "aimi.worker", "stop": value}}
        )


def test_corrupt_store_does_not_print_traceback_or_change_database(tmp_path, capsys):
    web = make_web(tmp_path)
    database = tmp_path / "aimi.sqlite"
    database.write_bytes(b"invalid SQLite file")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    assert main(["demo", "start", "--port", port, "--home", str(tmp_path), "--web", str(web)]) == 1
    output = capsys.readouterr()
    assert "database" in output.err.lower() and "Traceback" not in output.err
    assert database.read_bytes() == b"invalid SQLite file"
    assert not (tmp_path / "processes.json").exists()


def test_heartbeat_contract_and_expiry(tmp_path):
    path = tmp_path / "status"
    for data in (
        {"updated_at": 10000},
        {"pid": 0, "updated_at": 10000},
        {"pid": 1, "updated_at": "10000"},
        {"pid": 1, "updated_at": 10001},
        {"pid": 1, "updated_at": 2000},
        {"pid": 1, "updated_at": float("inf")},
    ):
        path.write_text(json.dumps(data))
        assert not fresh_heartbeat(path, 10000)
    path.write_text(json.dumps({"pid": 1, "updated_at": 2001}))
    assert fresh_heartbeat(path, 10000)
