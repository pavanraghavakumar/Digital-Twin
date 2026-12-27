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

import httpx
import offline
from essential_rehearsal import Actor
from scale_information import rows, timed
from verify_runtime import compare

from aimi.core.db import REVISION
from aimi.core.offline import STORES


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def store_content(home):
    """Compare schema and all rows, including audit history, without exporting data."""
    result = {}
    for name in STORES:
        with closing(sqlite3.connect((home / name).as_uri() + "?mode=ro", uri=True)) as db:
            db.execute("PRAGMA trusted_schema=OFF")
            require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "Database integrity failed")
            require(not db.execute("PRAGMA foreign_key_check").fetchone(), "Unresolved foreign key")
            digest = hashlib.sha256()
            for line in db.iterdump():
                digest.update(line.encode("utf-8") + b"\n")
            result[name] = digest.digest()
    return result


def offline_command(*args):
    subprocess.run(
        [sys.executable, offline.__file__, *args],
        check=True,
        stdout=subprocess.DEVNULL,
        env={**os.environ, "UV_OFFLINE": "1"},
    )


def operate(runtime, home, credential=None):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]

    def demo(action):
        subprocess.run(
            [
                sys.executable,
                "-I",
                "-S",
                "-B",
                runtime / "launch.py",
                "demo",
                action,
                "--home",
                home,
                "--port",
                str(port),
                "--timeout",
                "160",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            cwd=runtime,
        )

    demo("start")
    try:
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
            actor = Actor(stack, base + "/api/v1/", planner, credential, initial)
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
                submitted = timed(
                    actor, "reports", {"reports": rows(source["id"], 0, 12)}, source["version"]
                )[0]
                require(submitted["accepted"] == 12, "Exercise was not committed")
            snapshot = timed(actor, "snapshot?limit=25")[0]
            require(snapshot["total"] == len(snapshot["items"]) == 12, "Missing records")
            projection = {
                key: snapshot[key] for key in ("generation", "seq", "total", "areas", "counts", "items")
            }
            return projection, actor.password, served
    finally:
        demo("stop")


def trial(root):
    def folder(name):
        path = root / name
        path.mkdir()
        return path

    start = datetime.now(UTC)
    keys, scratch = folder("test-keys"), folder("scratch")
    secret, trust, key = (keys / name for name in ("sign", "verify", "recover"))
    media, runtime = root / "media", root / "runtime"
    home, restored, backup = root / "original", root / "recovered", folder("backups") / "copy.enc"
    offline_command("signing-key", secret, trust)
    offline_command("recovery-key", key)
    offline_command("prepare", media, secret)
    count = offline.verify(media, trust)
    offline_command("install", media, runtime, trust)
    require(offline.verify(runtime, trust) == count, "Runtime verification failed")
    before, credential, served = operate(runtime, home)
    state = store_content(home)
    offline_command("protect", home, backup, key)
    offline_command("verify-backup", backup, scratch, key)
    require(not any(scratch.iterdir()) and not restored.exists(), "Preflight published or retained data")
    offline_command("restore", backup, restored, key)
    require(store_content(restored) == state == store_content(home), "Restored contents or original changed")
    after, _, replayed = operate(runtime, restored, credential)
    require(after == before, "Restart changed the authenticated projection")
    require(served == replayed, "Restart changed the verified service or assets")
    require(offline.verify(runtime, trust) == count, "Runtime changed during rehearsal")
    return {
        "started_utc": start.isoformat(),
        "finished_utc": datetime.now(UTC).isoformat(),
        "release_manifest_sha256": hashlib.sha256((runtime / offline.MANIFEST).read_bytes()).hexdigest(),
        "signed_files": count,
        "schema": REVISION,
        "verified_stores": len(state),
        "served": served,
        "records": after["total"],
        "sequence": after["seq"],
        "counts": after["counts"],
        "verified": [
            "installation",
            "login and password rotation",
            "worker and feed",
            "encrypted backup rehearsal",
            "empty scratch after rehearsal",
            "original unchanged",
            "both logical database contents",
            "restored login and projection",
            "installed release after restart",
        ],
        "limits": "Temporary keys and synthetic records on one host. No independent assessment, network isolation, clean-cache or key custody attestation.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "scratch", type=Path, help="Existing private test directory with room for two releases"
    )
    args = parser.parse_args()
    require(sys.flags.optimize == 0, "Run without optimization so authenticated test checks are active")
    require(
        args.scratch.is_dir() and not args.scratch.is_symlink() and not args.scratch.is_junction(),
        "Use a private local folder",
    )
    with TemporaryDirectory(prefix="aimi-rehearsal-", dir=args.scratch.resolve()) as tmp:
        result = trial(Path(tmp))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
