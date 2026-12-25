"""Five real browser sessions on an isolated production stack. Never uses an operator's store."""

import argparse
import asyncio
import json
import secrets
import socket
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.async_api import async_playwright

from aimi.app import DEFAULT_WEB, ROOT
from aimi.cli.demo import start, stop
from aimi.core.db import connect, initialize
from aimi.core.http import digest


def provision(path: Path):
    # Identity provisioning is a later feature. The server receives only token hashes.
    credentials = [
        (secrets.token_urlsafe(32), secrets.token_urlsafe(32)) for _ in range(5)
    ]
    now = time.time_ns() // 1_000_000
    with closing(initialize(path)) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "INSERT INTO core_role VALUES ('PLATFORM_ADMIN','Test admin','global')"
        )
        for name in ("core.config.manage", "core.archive.manage"):
            db.execute("INSERT INTO core_permission VALUES (?,?)", (name, name))
            db.execute(
                "INSERT INTO core_role_permission VALUES ('PLATFORM_ADMIN',?)", (name,)
            )
        for n, (session, csrf) in enumerate(credentials):
            user = f"synthetic-{n}"
            db.execute(
                """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
                   VALUES(?,?,?,'no-password-login',0,?)""",
                (user, user, user, now),
            )
            db.execute(
                """INSERT INTO core_role_assignment(id,user_id,role_code,granted_by,granted_at)
                   VALUES(?,?,'PLATFORM_ADMIN',?,?)""",
                (user, user, user, now),
            )
            db.execute(
                "INSERT INTO core_session VALUES(?,?,?,NULL,?,?,?,NULL)",
                (digest(session), user, digest(csrf), now, now, now + 3600000),
            )
        db.commit()
    return credentials


async def trial(url, path, credentials, channel):
    violations = []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            channel=channel, args=["--disable-background-networking"]
        )
        try:

            async def local(route):
                if route.request.url.startswith(url + "/"):
                    await route.continue_()
                else:
                    violations.append("nonlocal page request")
                    await route.abort()

            async def profile(token):
                context = await browser.new_context(
                    locale="en-US", service_workers="block"
                )
                await context.route("**/*", local)
                await context.add_cookies(
                    [
                        {
                            "name": "aimi_session",
                            "value": token,
                            "url": url,
                            "httpOnly": True,
                            "sameSite": "Strict",
                        }
                    ]
                )
                page = await context.new_page()
                await page.goto(url)
                await page.get_by_text(
                    "Contract example 001", exact=True
                ).first.wait_for(timeout=60000)
                assert "aimi_session" not in await page.evaluate("document.cookie")
                return page

            pages = await asyncio.gather(*(profile(token) for token, _ in credentials))

            async def edit(index, csrf_index=None, amount=120):
                token = credentials[index if csrf_index is None else csrf_index][1]
                return await pages[index].evaluate(
                    """async ([csrf,amount]) => {
                    const response = await fetch('/api/v1/fixture/001', {method:'PATCH',
                      headers:{'Content-Type':'application/json','If-Match':'"1"',
                               'X-CSRF-Token':csrf,'Idempotency-Key':'shared-attempt'},
                      body: JSON.stringify({staff_minutes:amount})});
                    const body = await response.json();
                    if (body.data_origin !== 'synthetic' ||
                        response.headers.get('X-Correlation-ID') !== body.correlation_id)
                      throw Error('Invalid origin or correlation');
                    return {status:response.status, body};
                }""",
                    [token, amount],
                )

            denied = await edit(0, 1)
            assert denied["status"] == 403 and denied["body"]["code"] == "CSRF_FAILED"
            answers = await asyncio.gather(*(edit(n) for n in range(5)))
            assert sorted(answer["status"] for answer in answers) == [
                200,
                409,
                409,
                409,
                409,
            ]
            winner = next(n for n, r in enumerate(answers) if r["status"] == 200)
            assert answers[winner]["body"]["value"]["version"] == 2
            assert all(
                r["body"]["code"] == "VERSION_CONFLICT"
                and r["body"]["current_version"] == 2
                for n, r in enumerate(answers)
                if n != winner
            )
            assert await edit(winner) == answers[winner]
            changed = await edit(winner, amount=121)
            assert (
                changed["status"] == 409
                and changed["body"]["code"] == "IDEMPOTENCY_MISMATCH"
            )
            with closing(connect(path)) as db:
                db.execute(
                    "UPDATE core_session SET revoked_at=? WHERE user_id=?",
                    (time.time_ns() // 1_000_000, f"synthetic-{winner}"),
                )
            revoked = await edit(winner)
            assert (
                revoked["status"] == 401
                and revoked["body"]["code"] == "SESSION_EXPIRED"
            )

            async def archive_status(page):
                return await page.evaluate(
                    "async () => (await fetch('/api/v1/admin/archives')).status"
                )

            statuses = await asyncio.gather(*(archive_status(page) for page in pages))
            assert statuses[winner] == 401 and statuses.count(200) == 4
            for page in pages:
                assert (await page.context.storage_state())["origins"] == []
            assert not violations
            return {
                "browser": browser.version,
                "sessions": 5,
                "single_commit": True,
                "conflicts": 4,
                "cross_session_csrf": 403,
                "replayed": True,
                "changed_retry": 409,
                "revoked_session": 401,
                "unaffected_sessions": 4,
                "nonlocal_page_requests": 0,
            }
        finally:
            await browser.close()


def run(home: Path, channel):
    path = home / "aimi.sqlite"
    credentials = provision(path)
    with socket.socket() as unused:
        unused.bind(("127.0.0.1", 0))
        port = unused.getsockname()[1]
    url = start(home, DEFAULT_WEB, port, 150)
    try:
        report = asyncio.run(trial(url, path, credentials, channel))
    finally:
        stop(home)
    assert not (home / "processes.json").exists()
    with closing(initialize(path)) as db:
        assert (
            db.execute(
                "SELECT count(*) FROM core_change_event WHERE topic='fixture'"
            ).fetchone()[0]
            == 1
        )
        assert (
            db.execute(
                "SELECT count(*) FROM core_audit_event WHERE action='fixture.edit'"
            ).fetchone()[0]
            == 1
        )
        assert db.execute("SELECT count(*) FROM core_idempotency").fetchone()[0] == 1
        assert tuple(
            db.execute(
                "SELECT value_json,version FROM core_setting WHERE key='probe.staff.001'"
            ).fetchone()
        ) == ("120", 2)
    logs = "".join(
        p.read_text(encoding="utf8") for p in (home / "logs").glob("*.jsonl*")
    )
    assert logs and not any(value in logs for pair in credentials for value in pair)
    report.update(
        {
            "data_origin": "synthetic",
            "session_source": "disposable test records",
            "secret_free_logs": True,
            "reopened_version": 2,
        }
    )
    return report


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    args = argparse.ArgumentParser()
    args.add_argument(
        "--channel", default="chrome", choices=["chrome", "msedge", "chromium"]
    )
    with TemporaryDirectory(prefix="aimi-sessions-") as directory:
        observations = run(Path(directory), args.parse_args().channel)
    output = ROOT / "artifacts/sessions.json"
    output.parent.mkdir(exist_ok=True, parents=True)
    output.write_text(json.dumps(observations, indent=2) + "\n", encoding="utf8")
    print(
        "Five isolated sessions, race, retry, CSRF, revocation and audit passed.",
        flush=True,
    )
