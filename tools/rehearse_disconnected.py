"""Exercise the signed offline package and both stores on disposable loopback homes."""

import argparse
import hashlib
import json
import os
import socket
import sqlite3
import subprocess
import sys
from contextlib import ExitStack, closing
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time_ns

import httpx
import offline
from essential_rehearsal import Actor
from scale_information import rows, timed
from verify_runtime import check_public_assets, compare

from aimi.cli.demo import MODULES, owned, validate_state
from aimi.core.auth.session import SESSION
from aimi.core.db import REVISION
from aimi.core.offline import STORES
from aimi.dt.adversary.review import source_pin

PACKAGE_CACHES = ("UV_CACHE_DIR", "PIP_CACHE_DIR", "NPM_CONFIG_CACHE", "XDG_CACHE_HOME")
PROOF = "AIMI_REHEARSAL_PROOF"
TOOLS = Path(__file__).resolve().parent
BOOTSTRAP = "import sys; sys.path.insert(0,sys.argv.pop(1)); from rehearsal_guard import enable; enable(); "


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def client_environment(root):
    """Separate client configuration from the already provisioned build machine."""
    env = {
        key: os.environ[key]
        # On Windows, platform.machine() falls back to these two host fields
        # if WMI is unavailable. Keep them while isolating package settings.
        for key in (
            "SYSTEMROOT",
            "WINDIR",
            "SYSTEMDRIVE",
            "COMSPEC",
            "PATHEXT",
            "PROCESSOR_ARCHITECTURE",
            "PROCESSOR_ARCHITEW6432",
            "LANG",
            "LC_ALL",
        )
        if key in os.environ
    }
    env.update(
        PATH=str(Path(env["SYSTEMROOT"]) / "System32") if os.name == "nt" else os.defpath,
        PYTHONNOUSERSITE="1",
        PYTHONSAFEPATH="1",
        PYTHONDONTWRITEBYTECODE="1",
        PYTHONUTF8="1",
        PIP_NO_INDEX="1",
        UV_OFFLINE="1",
        NPM_CONFIG_OFFLINE="true",
        NO_PROXY="127.0.0.1,::1",
    )
    for name in (*PACKAGE_CACHES, "HOME", "LOCALAPPDATA", "APPDATA", "PYTHONUSERBASE", "TEMP"):
        directory = root / name
        directory.mkdir()
        env[name] = str(directory)
    env.update(USERPROFILE=env["HOME"], TMP=env["TEMP"], TMPDIR=env["TEMP"])
    return env


def empty_caches(env):
    for name in PACKAGE_CACHES:
        directory = Path(env[name])
        require(
            directory.is_dir()
            and not directory.is_symlink()
            and not directory.is_junction()
            and not any(directory.iterdir()),
            f"Expected an empty client {name}",
        )


def guard_results(root):
    proof = root / "proof"
    denials = len(list(proof.rglob("denied-*")))
    require(denials == 0, "Unexpected network request during the client trial")
    return {
        "guarded_python_processes": len(list(proof.rglob("ready-*"))),
        "unexpected_socket_denials": denials,
    }


def guarded(root, stage, command, *, cwd, env=None, capture=False, kind="verifier"):
    proof = root / "proof" / stage
    proof.mkdir(parents=True)
    result = subprocess.run(
        command,
        check=True,
        cwd=cwd,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        env={**(os.environ if env is None else env), PROOF: str(proof)},
    )
    require(
        any(marker.read_text("ascii") == kind for marker in proof.glob("ready-*")),
        f"No Python socket check for {stage}",
    )
    return result.stdout


def verifier(statement, *args):
    # Use the independently provisioned, locked verifier environment. Only
    # the verifier needs this environment, never the signed application.
    return [sys.executable, "-I", "-B", "-c", BOOTSTRAP + statement, TOOLS, *args]


def check_children(home):
    state = json.loads((home / "processes.json").read_bytes())
    validate_state(home, state)
    require(state.keys() == MODULES.keys(), "Incomplete launcher process registry")
    proof = home.parent / "proof" / f"{home.name}-start"
    for role, info in state.items():
        marker = proof / f"ready-{info['pid']}"
        require(
            owned(info) is not None and marker.is_file() and marker.read_text("ascii") == "service",
            f"Missing Python socket check for {role}",
        )


def logical_rows(db):
    """Stream the schema and typed values in key order without exporting them."""
    for row in db.execute("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"):
        yield ("schema", row)
    tables = db.execute(
        """SELECT name,wr FROM pragma_table_list
           WHERE schema='main' AND type='table' AND name<>'sqlite_schema' ORDER BY name"""
    )
    for name, without_rowid in tables:
        yield ("table", name)
        table = '"' + name.replace('"', '""') + '"'
        if without_rowid:
            keys = db.execute("SELECT name FROM pragma_table_info(?) WHERE pk>0 ORDER BY pk", (name,))
            order = ",".join('"' + col.replace('"', '""') + '"' for (col,) in keys)
            records = db.execute(f"SELECT * FROM {table} ORDER BY {order}")
        else:
            records = db.execute(f"SELECT rowid,* FROM {table} ORDER BY rowid")
        for row in records:
            yield ("row", row)


def store_content(home, *, revoke_at=None):
    """Compare schema and all rows, including audit history, without exporting data."""
    result = {}
    for name in STORES:
        with ExitStack() as stack:
            db = stack.enter_context(closing(sqlite3.connect((home / name).as_uri() + "?mode=ro", uri=True)))
            if revoke_at is not None and name == STORES[0]:
                # Construct the expected logical result independently on a disposable
                # copy. Keep every row and column, including prior revocation dates.
                expected = stack.enter_context(closing(sqlite3.connect(":memory:")))
                db.backup(expected)
                db = expected
                db.execute("PRAGMA trusted_schema=OFF")
                with db:
                    db.execute("UPDATE core_session SET revoked_at=coalesce(revoked_at,?)", (revoke_at,))
            db.execute("PRAGMA trusted_schema=OFF")
            require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "Database integrity failed")
            require(not db.execute("PRAGMA foreign_key_check").fetchone(), "Unresolved foreign key")
            digest = hashlib.sha256()
            # SQL dump quoting truncates text at embedded NULs. Use the same
            # interpreter for both snapshots and preserve SQLite types, escaped
            # control bytes and row boundaries in each tuple's representation.
            for row in logical_rows(db):
                digest.update(repr(row).encode("utf-8") + b"\n")
            result[name] = digest.digest()
    return result


def check_restored_stores(home, restored, before, started_ms, finished_ms):
    """Only pending session revocations at the actual restore time are allowed."""
    require(store_content(home) == before, "Original changed during recovery")
    with closing(sqlite3.connect((home / STORES[0]).as_uri() + "?mode=ro", uri=True)) as source:
        session = source.execute(
            "SELECT token_hash FROM core_session WHERE revoked_at IS NULL LIMIT 1"
        ).fetchone()
    require(session, "No open session to verify during recovery")
    with closing(sqlite3.connect((restored / STORES[0]).as_uri() + "?mode=ro", uri=True)) as copy:
        row = copy.execute("SELECT revoked_at FROM core_session WHERE token_hash=?", session).fetchone()
    require(
        row and row[0] is not None and started_ms <= row[0] <= finished_ms,
        "Recovered session did not end during restore",
    )
    require(
        store_content(restored) == store_content(home, revoke_at=row[0]),
        "Recovered contents differ beyond required session revocation",
    )


def prepare_command(*args):
    subprocess.run(
        [sys.executable, offline.__file__, *args],
        check=True,
        stdout=subprocess.DEVNULL,
        env={**os.environ, "UV_OFFLINE": "1"},
    )


def offline_command(root, task, *args, stage=None):
    guarded(root, stage or task, verifier("import offline; offline.main()", task, *args), cwd=root)


def check_wrong_key(backup, scratch, key):
    """A damaged file or a full volume cannot substitute for a wrong-key check."""
    try:
        offline.verify_backup(backup, scratch, key)
    except ValueError as exc:
        if str(exc) != "Wrong key or altered recovery volume.":
            raise
    else:
        raise RuntimeError("Recovery accepted a key for the other volume")
    require(not any(scratch.iterdir()), "Rejected recovery retained temporary data")


def check_rotation(root, restored, backup, key, scratch):
    """Prove both keys against their own copies and reject every crossed pair."""
    rotated = key.with_name("rotated")
    new_backup = backup.with_name("rotated.enc")
    recovered_again = root / "rotated-recovery"
    previous = offline.digest(backup)
    state = store_content(restored)
    offline_command(root, "recovery-key", rotated, stage="rotate-key")
    offline_command(root, "protect", restored, new_backup, rotated, stage="rotate-protect")
    check_wrong_key(backup, scratch, rotated)
    check_wrong_key(new_backup, scratch, key)
    offline_command(root, "restore", new_backup, recovered_again, rotated, stage="rotate-restore")
    # The first recovery revoked all outstanding sessions. Nobody has signed
    # into this home yet, so even those revocation timestamps must match.
    require(store_content(restored) == state == store_content(recovered_again), "Key rotation changed data")
    require(offline.digest(backup) == previous, "Key rotation changed the previous backup")
    offline_command(root, "verify-backup", backup, scratch, key, stage="verify-rollback")
    require(not any(scratch.iterdir()), "Rollback verification retained temporary data")


def check_planner_access(web):
    response = web.get("admin/users")
    require(
        response.status_code == 403 and response.json().get("code") == "PERMISSION_DENIED",
        "Planner did not receive the expected administration denial",
    )


def check_retry(result, receipts):
    require(
        result["accepted"] == result["quarantined"] == 0
        and result["duplicated"] == len(receipts) == 12
        and result["items"] == [dict(receipt, result="duplicate") for receipt in receipts],
        "Restored duplicate receipts changed or were accepted a second time",
    )


def operate(runtime, home, credential=None, retry=None):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]

    def demo(action):
        guarded(
            home.parent,
            f"{home.name}-{action}",
            [
                sys._base_executable,
                "-I",
                "-S",
                "-B",
                runtime / "launch.py",
                "--rehearse-loopback",
                "demo",
                action,
                "--home",
                home,
                "--port",
                str(port),
                "--timeout",
                "160",
            ],
            cwd=runtime,
            kind="launcher",
        )

    try:
        demo("start")
        check_children(home)
        base = f"http://127.0.0.1:{port}"
        with ExitStack() as stack:
            web = stack.enter_context(httpx.Client(base_url=base, trust_env=False, timeout=15))
            status = web.get("/health").raise_for_status().json()
            require(
                status["schema"] == REVISION
                and status["database"] == "ok"
                and status["worker"] == "running"
                and status["feed"] != "offline",
                "Installed service unhealthy",
            )
            # The server adds a fresh CSP nonce per response. The release
            # verifier handles that one difference, checks the full contract
            # and compares every served asset with its signed counterpart.
            contract = json.loads((runtime / "contracts/openapi.json").read_bytes())
            served = compare(web, runtime / "frontend/dist/aimi/browser", contract)
            planner = "demo-planner"
            initial = credential is None
            if initial:
                credential = json.loads((home / "credentials.json").read_bytes())[planner]
            else:
                response = web.get("/api/v1/auth/me", headers={"Cookie": f"{SESSION}={retry[3]}"})
                require(
                    response.status_code == 401 and response.json().get("code") == "SESSION_EXPIRED",
                    "Restored service accepted a pre-recovery session",
                )
            actor = Actor(stack, base + "/api/v1/", planner, credential, initial)
            check_planner_access(actor.web)
            if initial:
                source = timed(
                    actor,
                    "sources",
                    dict(
                        code="DRILL",
                        name="Recovery trial",
                        adapter="operator_v1",
                        trust=90,
                        interval_minutes=60,
                    ),
                )[0]
                batch = {"reports": rows(source["id"], 0, 12)}
                submitted = timed(actor, "reports", batch, source["version"])[0]
                require(submitted["accepted"] == 12, "Exercise was not committed")
                retry = (batch, source["version"], submitted["items"], actor.web.cookies[SESSION])
            else:
                # Reissue the exact source inputs under a new request key.
                # Deduplication must retain every receipt ID and sequence.
                batch, version, receipts, _ = retry
                check_retry(timed(actor, "reports", batch, version)[0], receipts)
            snapshot = timed(actor, "snapshot?limit=25")[0]
            require(snapshot["total"] == len(snapshot["items"]) == 12, "Missing records")
            projection = {
                key: snapshot[key] for key in ("generation", "seq", "total", "areas", "counts", "items")
            }
            return projection, actor.password, served, retry
    finally:
        if (home / "processes.json").exists():
            demo("stop")
            require(not (home / "processes.json").exists(), "Launcher registry survived shutdown")


def trial(root, web=None):
    def folder(name):
        path = root / name
        path.mkdir()
        return path

    start = datetime.now(UTC)
    keys = folder("test-keys")
    secret, trust = keys / "sign", keys / "verify"
    prepare_command("signing-key", secret, trust)
    check_public_assets(offline.ROOT / "frontend", web or offline.ROOT / offline.WEB)
    prepare_command("prepare", root / "media", secret, *(["--web", web] if web is not None else []))
    # No preparer's private signing material is needed by the client.
    secret.unlink()
    env = client_environment(folder("client-environment"))
    empty_caches(env)
    data = guarded(
        root,
        "client",
        verifier(
            "import json; from pathlib import Path; from rehearse_disconnected import client; "
            "print(json.dumps(client(Path(sys.argv[1]))))",
            root,
        ),
        cwd=root,
        env=env,
        capture=True,
    )
    empty_caches(env)
    return {
        "started_utc": start.isoformat(),
        "finished_utc": datetime.now(UTC).isoformat(),
        **json.loads(data),
        "empty_client_caches_before_and_after": list(PACKAGE_CACHES),
        **guard_results(root),
        "limits": (
            "One host, local build cache, temporary keys and synthetic records. Python socket checks "
            "do not attest native code, OS network isolation, hardware, key custody or independent review."
        ),
    }


def client(root):
    empty_caches(os.environ)
    media, runtime = root / "media", root / "runtime"
    scratch = root / "scratch"
    scratch.mkdir()
    trust, key = root / "test-keys/verify", root / "test-keys/recover"
    backup = root / "backups/copy.enc"
    backup.parent.mkdir()
    home, restored = root / "original", root / "recovered"
    count, approved = offline._verified_release(media, trust)
    offline_command(root, "install", media, runtime, trust)
    require(offline._verified_release(runtime, trust) == (count, approved), "Runtime verification failed")
    # Recompute from the installed application, without the builder's package paths
    # or any private study. A missing evaluator would hide even a valid review.
    installed_pin = guarded(
        root,
        "review-source",
        verifier(
            "from pathlib import Path; base=Path(sys.argv[1]); "
            "sys.path[:0]=[str(base/'backend'),str(base/'lib')]; "
            "from aimi.dt.adversary.review import source_pin; print(source_pin())",
            runtime,
        ),
        cwd=runtime,
        capture=True,
    )
    require(installed_pin.decode("ascii").strip() == source_pin(), "Offline evaluation source mismatch")
    offline_command(root, "recovery-key", key)
    before, credential, served, retry = operate(runtime, home)
    state = store_content(home)
    offline_command(root, "protect", home, backup, key)
    offline_command(root, "verify-backup", backup, scratch, key)
    require(not any(scratch.iterdir()) and not restored.exists(), "Preflight published or retained data")
    started_ms = time_ns() // 1_000_000
    offline_command(root, "restore", backup, restored, key)
    check_restored_stores(home, restored, state, started_ms, time_ns() // 1_000_000)
    check_rotation(root, restored, backup, key, scratch)
    after, _, replayed, _ = operate(runtime, restored, credential, retry)
    require(after == before, "Restart changed the authenticated projection")
    require(served == replayed, "Restart changed the verified service or assets")
    require(
        offline._verified_release(runtime, trust) == (count, approved), "Runtime changed during rehearsal"
    )
    return {
        "release_manifest_sha256": hashlib.sha256(approved).hexdigest(),
        "signed_files": count,
        "schema": REVISION,
        "verified_stores": len(state),
        "served": served,
        "records": after["total"],
        "duplicate_receipts_after_restore": len(retry[2]),
        "sequence": after["seq"],
        "counts": after["counts"],
        "verified": [
            "empty client package caches",
            "Python loopback checks on client, installer, recovery, launchers, API, worker and feed",
            "installation",
            "installed evaluator and model source match the reviewed checkout",
            "login and password rotation",
            "worker and feed",
            "encrypted backup rehearsal",
            "empty scratch after rehearsal",
            "original unchanged",
            "both logical database contents",
            "rotated key restored both stores, two crossed keys rejected with empty scratch",
            "previous backup unchanged and still restorable after rotation",
            "only outstanding sessions revoked at recovery, prior cookie rejected",
            "restored login and projection",
            "planner denied administration before and after recovery",
            "duplicate submission retained every original receipt and sequence",
            "installed release after restart",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "scratch", type=Path, help="Existing private test directory with room for two releases"
    )
    parser.add_argument("--web", type=Path, help="Isolated production browser build to sign and test")
    args = parser.parse_args()
    require(sys.flags.optimize == 0, "Run without optimization so authenticated test checks are active")
    require(
        args.scratch.is_dir() and not args.scratch.is_symlink() and not args.scratch.is_junction(),
        "Use a private local folder",
    )
    with TemporaryDirectory(prefix="aimi-rehearsal-", dir=args.scratch.resolve()) as tmp:
        result = trial(Path(tmp), args.web)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
