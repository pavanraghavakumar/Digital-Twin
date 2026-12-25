"""Local authoring commands and the authenticated, confirmed demo-reset entry point."""

import argparse
import os
import tempfile
from contextlib import closing
from getpass import getpass
from pathlib import Path
from uuid import uuid4

from aimi.core.db import immediate, initialize
from aimi.core.db.transaction import utc_ms
from aimi.core.http import Problem
from aimi.dt.packages import build_package, publish, unpack


def build(argv):
    parser = argparse.ArgumentParser(prog="aimi build-package")
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args(argv)
    if args.output.suffix != ".aimiex":
        parser.error("Choose an .aimiex output file.")
    try:
        raw = build_package(args.source)
        package = unpack(raw)
        # Run the actual importer before giving an author a distributable file.
        with tempfile.TemporaryDirectory() as tmp, closing(initialize(Path(tmp) / "check.sqlite")) as db:
            db.execute("""INSERT INTO core_user(id,username,display_name,password_hash,status,created_at)
                        VALUES('check','check','Authoring validation','!','disabled',0)""")
            immediate(db, lambda c: publish(c, package, "check", None, utc_ms(), str(uuid4()), str(uuid4())))
        with args.output.open("xb") as output:
            output.write(raw)
        print(f"Verified {package.code} {package.version}  SHA-256 {package.checksum}")
    except FileExistsError:
        parser.error("Choose a new file. Existing content is preserved.")
    except Problem, OSError, ValueError:
        parser.error("Check the manifest, package references, origin and output directory.")
    return 0


def reset(argv):
    from fastapi.testclient import TestClient

    from aimi.app import create_app

    parser = argparse.ArgumentParser(prog="aimi demo reset")
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("AIMI_HOME", Path.home() / ".aimi")))
    parser.add_argument("--username", required=True)
    args = parser.parse_args(argv)
    path = args.home / "aimi.sqlite"
    if not path.is_file():
        parser.error("No existing store was found.")
    with TestClient(create_app(path), base_url="http://127.0.0.1") as client:
        pair = client.get("/api/v1/auth/bootstrap").json()
        result = client.post(
            "/api/v1/auth/login",
            headers={"X-CSRF-Token": pair["csrf_token"]},
            json={"username": args.username, "password": getpass("Administrator password: ")},
        )
        if result.status_code != 200:
            parser.error("Administrator authentication failed.")
        auth = result.json()
        headers = {"X-CSRF-Token": auth["csrf_token"], "Idempotency-Key": str(uuid4())}
        try:
            if not any("core.demo.reset" in g["permissions"] for g in auth["grants"]):
                parser.error("A global administrator is required.")
            targets = []
            cursor = None
            while True:
                page = client.get("/api/v1/admin/exercises", params={"cursor": cursor} if cursor else {})
                if page.status_code != 200:
                    parser.error("Could not verify the current exercises.")
                for row in page.json()["items"]:
                    targets.append({k: row[k] for k in ("id", "name", "generation", "version")})
                cursor = page.json()["next_cursor"]
                if not cursor:
                    break
            if not targets:
                parser.error("No exercises to reset.")
            for row in targets:
                print(row["name"], row["id"], row["generation"])
                if input("Type this exercise name to confirm reset: ") != row["name"]:
                    parser.error("Cancelled. No exercises changed.")
            answer = client.post("/api/v1/admin/demo/reset", headers=headers, json={"confirm": targets})
            if answer.status_code != 200:
                parser.error("Reset was refused. Check archive storage and refresh the exercise list.")
            print("Reset verified. Rollback archive", answer.json()["rollback_id"])
            return 0
        finally:
            client.post("/api/v1/auth/logout", headers=headers)
