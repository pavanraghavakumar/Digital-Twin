"""Tiny offline fixtures for the signed launcher and its process-local socket checks."""

import json
import os
import shutil
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path

import psutil
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from tests.information.test_information import receipt, register, submit
from tests.test_wave3 import demo as demo


@pytest.fixture
def drill(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).parents[2] / "tools"))
    import rehearse_disconnected

    return rehearse_disconnected


def test_offline_verifier_preserves_host_fields_and_rejects_a_different_machine(drill, tmp_path, monkeypatch):
    monkeypatch.setenv("PROCESSOR_ARCHITECTURE", "x86")
    monkeypatch.setenv("PROCESSOR_ARCHITEW6432", "AMD64")
    monkeypatch.setenv("PROCESSOR_OTHER", "preparation-only")
    env = drill.client_environment(tmp_path)
    assert env["PROCESSOR_ARCHITECTURE"] == "x86"
    assert env["PROCESSOR_ARCHITEW6432"] == "AMD64"
    assert "PROCESSOR_OTHER" not in env
    secret, trust = tmp_path / "secret", tmp_path / "trust"
    key = Ed25519PrivateKey.generate()
    drill.offline.private(secret, key.private_bytes_raw())
    trust.write_bytes(key.public_key().public_bytes_raw())
    media = tmp_path / "media"
    media.mkdir()
    (media / "payload").write_bytes(b"demo")
    drill.offline.sign(media, secret)
    host = drill.offline.identity()
    monkeypatch.setattr(drill.offline, "identity", lambda: {**host, "machine": "other"})
    with pytest.raises(ValueError, match="Platform"):
        drill.offline.verify(media, trust)


def test_client_cache_is_fresh_and_separate_from_preparation(drill, tmp_path, monkeypatch):
    for name in ("HTTP_PROXY", "AIMI_FEED_TOKEN", "PYTHONPATH", *drill.PACKAGE_CACHES):
        monkeypatch.setenv(name, "preparation-only")
    env = drill.client_environment(tmp_path)
    assert "preparation-only" not in env.values()
    assert os.environ["PYTHONPATH"] == "preparation-only"
    assert env["PIP_NO_INDEX"] == env["UV_OFFLINE"] == "1"
    assert env["NPM_CONFIG_OFFLINE"] == "true"
    drill.empty_caches(env)
    for name in drill.PACKAGE_CACHES:
        marker = Path(env[name]) / "unexpected"
        assert marker.parent.parent == tmp_path
        marker.touch()
        with pytest.raises(RuntimeError, match=name):
            drill.empty_caches(env)
        marker.unlink()
    with pytest.raises(FileExistsError):
        drill.client_environment(tmp_path)


def test_drill_only_allows_revoking_open_sessions_during_recovery(drill, tmp_path):
    original, recovered = tmp_path / "source", tmp_path / "restored"
    original.mkdir()
    for name in drill.STORES:
        with closing(sqlite3.connect(original / name)) as db:
            db.executescript("CREATE TABLE history(id INTEGER); INSERT INTO history VALUES(123);")
            if name == drill.STORES[0]:
                db.executescript("""
                CREATE TABLE core_session(token_hash TEXT, revoked_at INTEGER);
                INSERT INTO core_session VALUES('first',NULL),('second',NULL),('past',21);
                """)
    shutil.copytree(original, recovered)
    state = drill.store_content(original)

    def check():
        drill.check_restored_stores(original, recovered, state, 25, 30)

    with pytest.raises(RuntimeError, match="did not end"):
        check()
    with closing(sqlite3.connect(recovered / drill.STORES[0], isolation_level=None)) as db:
        db.execute("UPDATE core_session SET revoked_at=24 WHERE revoked_at IS NULL")
        with pytest.raises(RuntimeError, match="did not end"):
            check()
        db.execute("UPDATE core_session SET revoked_at=25 WHERE revoked_at=24")
        check()
        for change in (
            "UPDATE core_session SET revoked_at=NULL WHERE token_hash='second'",
            "UPDATE core_session SET revoked_at=25 WHERE token_hash='past'",
            "UPDATE core_session SET token_hash='changed' WHERE token_hash='second'",
            "DELETE FROM history",
        ):
            db.execute("BEGIN")
            db.execute(change)
            db.commit()
            with pytest.raises(RuntimeError, match="differ beyond"):
                check()
            with closing(sqlite3.connect(original / drill.STORES[0])) as source:
                source.backup(db)
            db.execute("UPDATE core_session SET revoked_at=25 WHERE revoked_at IS NULL")
    check()
    with closing(sqlite3.connect(recovered / drill.STORES[1], isolation_level=None)) as db:
        db.execute("DELETE FROM history")
    with pytest.raises(RuntimeError, match="differ beyond"):
        check()


def test_no_unchecked_child_or_suppressed_socket_denial(drill, tmp_path):
    env = drill.client_environment(tmp_path)
    with pytest.raises(RuntimeError, match="No Python socket check"):
        drill.guarded(
            tmp_path, "unprotected", [sys.executable, "-I", "-B", "-c", "pass"], cwd=tmp_path, env=env
        )
    # Simulate events at the Python audit boundary. No external network or DNS calls.
    script = """
import socket, sys
from unittest.mock import patch
with socket.socket() as test:
    test.bind(("127.0.0.1", 0))
    with patch.object(socket.socket.__base__, "connect", side_effect=AssertionError):
        try:
            test.connect(("example.invalid", 443))
        except PermissionError:
            pass
        else:
            raise AssertionError("Hostname received by the socket implementation")
for event, args in (
    ("socket.connect", (None, ("192.0.2.1", 443))),
    ("socket.bind", (None, ("0.0.0.0", 80))),
    ("socket.sendto", (None, ("2001:db8::1", 53))),
    ("socket.getaddrinfo", ("example.invalid", 443, 0, 0, 0)),
    ("socket.gethostbyaddr", ("192.0.2.1",)),
):
    try:
        sys.audit(event, *args)
    except PermissionError:
        continue
    raise AssertionError(event)
"""
    drill.guarded(tmp_path, "control", drill.verifier(script), cwd=tmp_path, env=env)
    with pytest.raises(RuntimeError, match="Unexpected network request"):
        drill.guard_results(tmp_path)


def test_isolated_signed_launcher_propagates_guard_to_python_module(drill, tmp_path):
    env = drill.client_environment(tmp_path)
    release = tmp_path / "media"
    installed = tmp_path / "installed"
    secret, public = tmp_path / "secret", tmp_path / "public"
    pair = Ed25519PrivateKey.generate()
    secret.write_bytes(pair.private_bytes_raw())
    public.write_bytes(pair.public_key().public_bytes_raw())
    for folder in ("backend/aimi", "lib", "rehearsal"):
        (release / folder).mkdir(parents=True)
    (release / "launch.py").write_text(drill.offline.LAUNCHER, "utf8")
    shutil.copyfile(drill.TOOLS / "rehearsal_guard.py", release / "rehearsal/sitecustomize.py")
    (release / "backend/aimi/__init__.py").touch()
    (release / "backend/aimi/cli.py").write_text(
        """
import os, socket, subprocess, sys
def main():
    assert sys.flags.isolated and sys.flags.no_site
    if sys.argv[1:] == ["ordinary"]:
        assert socket.socket.__module__ == "socket"
        assert not any(p.endswith("rehearsal") for p in sys.path)
        assert not any(p.endswith("rehearsal") for p in os.environ["PYTHONPATH"].split(os.pathsep))
        return 0
    assert sys.argv[1:] == []
    assert socket.socket.__module__ == "sitecustomize"
    print(os.getpid(), flush=True)
    return subprocess.run([sys.executable, "-m", "trial_service"]).returncode
""",
        "utf8",
    )
    (release / "lib/trial_service.py").write_text(
        """
import asyncio, os, socket, sys
assert socket.socket.__module__ == "sitecustomize"
assert not any("site-packages" in p for p in sys.path)
socket.getaddrinfo("127.0.0.1", 80)
asyncio.run(asyncio.sleep(0))
print(os.getpid())
""",
        "utf8",
    )
    drill.offline.sign(release, secret)
    secret.unlink()
    drill.guarded(
        tmp_path,
        "client",
        drill.verifier(
            "from pathlib import Path; from rehearse_disconnected import offline_command; "
            "offline_command(Path.cwd(), 'install', *sys.argv[1:])",
            release,
            installed,
            public,
        ),
        cwd=tmp_path,
        env=env,
    )
    launcher = [sys._base_executable, "-I", "-S", "-B", installed / "launch.py"]
    # A stray environment variable cannot turn on the optional signed check.
    subprocess.run(
        [*launcher, "ordinary"],
        cwd=installed,
        env={**env, drill.PROOF: str(tmp_path / "absent")},
        check=True,
    )
    assert subprocess.run([*launcher, "--rehearse-loopback"], cwd=installed, env=env).returncode == 78
    result = drill.guarded(
        tmp_path,
        "start",
        [*launcher, "--rehearse-loopback"],
        cwd=installed,
        env=env,
        capture=True,
        kind="launcher",
    )
    pids = result.decode().splitlines()
    assert len(set(pids)) == 2
    for pid, kind in zip(pids, ("launcher", "service"), strict=True):
        assert (tmp_path / "proof/start" / f"ready-{pid}").read_text("ascii") == kind
    assert drill.guard_results(tmp_path) == {"guarded_python_processes": 4, "unexpected_socket_denials": 0}
    assert drill.offline.verify(installed, public) == 5
    drill.empty_caches(env)
    (installed / "rehearsal/sitecustomize.py").write_bytes(b"changed")
    with pytest.raises(ValueError, match="checksums"):
        drill.offline.verify(installed, public)


def test_check_requires_proof_for_every_registered_service(drill, tmp_path):
    home = tmp_path / "original"
    home.mkdir()
    current = psutil.Process()
    (home / "processes.json").write_text(
        json.dumps(
            {
                name: {
                    "pid": current.pid,
                    "created": current.create_time(),
                    "module": module,
                    "stop": str(home / f"stop-{name}-{'1' * 32}"),
                }
                for name, module in drill.MODULES.items()
            }
        ),
        "utf8",
    )
    with pytest.raises(RuntimeError, match="Missing Python socket check"):
        drill.check_children(home)


def test_planner_denial_and_duplicate_receipts_are_verified_on_real_api(drill, demo):
    drill.check_planner_access(demo.http)
    source = register(demo, "DRILL")
    batch = [receipt(demo, source, str(i), key=f"E-{i}") for i in range(12)]
    first = submit(demo, *batch)
    replay = submit(demo, *batch)
    drill.check_retry(replay, first["items"])
    replay["items"][0]["id"] = "different"
    with pytest.raises(RuntimeError, match="duplicate receipts"):
        drill.check_retry(replay, first["items"])
