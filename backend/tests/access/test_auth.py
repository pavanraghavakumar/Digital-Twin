"""R1 authentication examples against the actual router, clock, SQLite and password hasher."""

import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.core.auth import hash_password, revoke_sessions
from aimi.core.auth.session import ABSOLUTE_MS, BOOT, BOOT_SECONDS, IDLE_MS, SESSION
from aimi.core.db import connect, initialize
from aimi.core.http import Problem, digest
from aimi.core.http.operations import utc_iso
from aimi.core.permissions import SERVICE_ID, migrate
from aimi.feed.__main__ import poll

AUTH = "/api/v1/auth/"
URL = "http://127.0.0.1"
X = "X-CSRF-Token"
PASSWORD = secrets.token_urlsafe(20)
ENCODED = hash_password(PASSWORD)
CREDENTIALS = {"username": "Alice", "password": PASSWORD}


@pytest.fixture
def env(tmp_path):
    now = [1_777_000_000_000]
    path = tmp_path / "aimi.sqlite"
    app = create_app(path, now=lambda: now[0], feed_token=secrets.token_urlsafe(), log_dir=tmp_path)
    with closing(initialize(path)) as db, TestClient(app, base_url=URL) as client:
        migrate(db)
        db.executemany(
            """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
        VALUES(?,?,'Synthetic',?,0,0)""",
            [("a", "alice", ENCODED), (SERVICE_ID, "ingest", ENCODED)],
        )
        db.execute("""INSERT INTO core_role_assignment(id,user_id,role_code,granted_at)
            VALUES('grant','a','PLATFORM_ADMIN',0)""")
        yield client, db, now
    for handler in app.state.logger.handlers:
        handler.close()


def bootstrap(client):
    reply = client.get(URL + AUTH + "bootstrap")
    assert reply.json()["data_origin"] == "synthetic"
    assert (
        "HttpOnly" in reply.headers["set-cookie"] and "samesite=strict" in reply.headers["set-cookie"].lower()
    )
    return reply.json()["csrf_token"]


def login(client, identity=CREDENTIALS):
    return client.post(URL + AUTH + "login", json=identity, headers={X: bootstrap(client)})


def problem(reply, status, code):
    assert reply.status_code == status
    body = reply.json()
    assert body["code"] == code and body["data_origin"] == "synthetic"
    assert body["correlation_id"] == reply.headers["x-correlation-id"]
    assert reply.headers["content-type"].startswith("application/problem+json")
    return body


def test_neutral_failures_lockout_unlock_and_redaction(env, tmp_path, monkeypatch):
    client, db, now = env
    # Count full Argon2 verifications instead of setting a host-specific latency threshold.
    import aimi.core.auth as auth

    calls = []
    implementation = type(auth._hasher).verify

    def observe(self, encoded, supplied):
        calls.append(auth._hasher.check_needs_rehash(encoded))
        return implementation(self, encoded, supplied)

    monkeypatch.setattr(type(auth._hasher), "verify", observe)
    wrong = secrets.token_urlsafe()
    for attempt in range(5):
        messages = []
        for name in ["unknown", "ALICE"]:
            response = login(client, {"username": name, "password": wrong})
            if attempt < 4:
                body = problem(response, 401, "LOGIN_FAILED")
            else:
                body = problem(response, 429, "TOO_MANY_ATTEMPTS")
                assert response.headers["retry-after"] == "60"
            messages.append((body["title"], body["errors"]))
        assert messages[0] == messages[1]
    assert calls == [False] * 10
    assert tuple(
        db.execute("SELECT failed_login_count,locked_until_at FROM core_user WHERE id='a'").fetchone()
    ) == (5, now[0] + 60_000)
    assert not db.execute("SELECT * FROM core_session").fetchall()
    now[0] += 59_999
    locked = login(client)
    problem(locked, 429, "TOO_MANY_ATTEMPTS")
    assert locked.headers["retry-after"] == "1"
    now[0] += 1
    reply = login(client)
    assert reply.status_code == 200
    assert tuple(
        db.execute("SELECT failed_login_count,locked_until_at FROM core_user WHERE id='a'").fetchone()
    ) == (0, None)
    events = [dict(r) for r in db.execute("SELECT * FROM core_audit_event ORDER BY seq")]
    assert [e["action"] for e in events] == ["auth.failed"] * 8 + ["auth.locked"] * 3 + ["auth.signed_in"]
    assert events[0]["actor_user_id"] is None and events[1]["actor_user_id"] == "a"
    logs = (tmp_path / "api.jsonl").read_text(encoding="utf8")
    for value in (wrong, PASSWORD, ENCODED, client.cookies[SESSION], reply.json()["csrf_token"]):
        assert value not in json.dumps(events) and value not in logs
    assert "TOO_MANY_ATTEMPTS" in logs and "LOGIN_FAILED" in logs and "auth.signed_in" in logs


def test_cookie_binding_rotation_replay_and_race(env):
    client, db, now = env

    def submit(token):
        return client.post(AUTH + "login", json=CREDENTIALS, headers={X: token})

    problem(submit("missing"), 403, "CSRF_FAILED")
    first = bootstrap(client)
    with TestClient(client.app, base_url=URL) as other:
        second = bootstrap(other)
        problem(other.post(AUTH + "login", json=CREDENTIALS, headers={X: first}), 403, "CSRF_FAILED")
        problem(other.post(AUTH + "login", json=CREDENTIALS, headers={X: second}), 403, "CSRF_FAILED")
    problem(submit(first), 403, "CSRF_FAILED")
    expired = bootstrap(client)
    now[0] += BOOT_SECONDS * 1000
    problem(submit(expired), 403, "CSRF_FAILED")
    malformed = bootstrap(client)
    problem(
        client.post(AUTH + "login", content=b"{", headers={X: malformed, "Content-Type": "application/json"}),
        400,
        "VALIDATION_FAILED",
    )
    problem(submit(malformed), 403, "CSRF_FAILED")
    fresh = bootstrap(client)
    problem(client.post(AUTH + "login", json=CREDENTIALS), 403, "CSRF_FAILED")
    problem(submit(fresh), 403, "CSRF_FAILED")
    one = bootstrap(client)
    cookie = client.cookies[BOOT]

    def try_once(_):
        with TestClient(client.app, base_url=URL) as c:
            c.cookies.set(BOOT, cookie)
            return c.post(AUTH + "login", json=CREDENTIALS, headers={X: one}).status_code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(try_once, range(2))) == [200, 403]
    assert db.execute("SELECT count(*) FROM core_session").fetchone()[0] == 1
    reply = login(client)
    token, csrf = client.cookies[SESSION], reply.json()["csrf_token"]
    assert BOOT not in client.cookies and token != cookie and csrf != one
    assert (
        "HttpOnly" in reply.headers["set-cookie"] and "samesite=strict" in reply.headers["set-cookie"].lower()
    )
    stored = db.execute("SELECT * FROM core_session WHERE token_hash=?", (digest(token),)).fetchone()
    assert stored["csrf_hash"] == digest(csrf) and token not in tuple(stored) and csrf not in tuple(stored)
    assert stored["expires_at"] == now[0] + ABSOLUTE_MS
    assert client.get(AUTH + "me").json() == reply.json()
    again = login(client)
    assert client.cookies[SESSION] != token and again.json()["csrf_token"] != csrf
    assert (
        db.execute("SELECT revoked_at FROM core_session WHERE token_hash=?", (digest(token),)).fetchone()[0]
        == now[0]
    )
    for headers in ({}, {X: csrf}, {X: one}):
        problem(client.post(AUTH + "logout", headers=headers), 403, "CSRF_FAILED")
    ok = client.post(AUTH + "logout", headers={X: again.json()["csrf_token"]})
    assert (
        ok.status_code == 204 and ok.headers["x-data-origin"] == "synthetic" and SESSION not in client.cookies
    )
    problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")


def test_refresh_body_and_header_match_the_durable_activity_timestamp(env):
    client, db, now = env

    def advancing_clock():
        now[0] += 3
        return now[0]

    client.app.state.now = advancing_clock
    for response in (login(client), client.get(AUTH + "me")):
        assert response.headers["x-idle-expires-at"] == response.json()["idle_expires_at"]
    stamp = db.execute("SELECT last_seen_at FROM core_session WHERE user_id='a'").fetchone()[0]
    assert response.json()["idle_expires_at"] == utc_iso(stamp + IDLE_MS)
    now[0] -= 5_000
    corrected = client.get(AUTH + "me")
    assert (
        corrected.json()["idle_expires_at"]
        == corrected.headers["x-idle-expires-at"]
        == utc_iso(stamp + IDLE_MS)
    )


def test_idle_and_absolute_clock_boundaries(env):
    client, _, now = env
    login(client)
    now[0] += IDLE_MS
    problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")
    signed = login(client).json()
    start = now[0]
    while now[0] - start < ABSOLUTE_MS - 1:
        now[0] = min(now[0] + IDLE_MS - 1, start + ABSOLUTE_MS - 1)
        current = client.get(AUTH + "me")
        assert current.status_code == 200
        assert current.headers["x-idle-expires-at"] == current.json()["idle_expires_at"]
        assert current.json()["expires_at"] == signed["expires_at"]
    assert current.json()["idle_expires_at"] == signed["expires_at"]
    now[0] += 1
    problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")


def test_first_use_password_change_revokes_every_session_or_rolls_back(env):
    client, db, now = env
    db.execute("UPDATE core_user SET must_change_password=1 WHERE id='a'")
    new = secrets.token_urlsafe()
    with TestClient(client.app, base_url=URL) as other:
        assert login(other).status_code == 200
        first = login(client).json()
        assert first["must_change_password"] and not any(
            first[k] for k in ("permissions", "grants", "scopes")
        )
        problem(client.get("/api/v1/admin/archives"), 403, "PASSWORD_CHANGE_REQUIRED")

        def change(current=PASSWORD, replacement=new, csrf=first["csrf_token"]):
            return client.post(
                AUTH + "password",
                headers={X: csrf},
                json={"current_password": current, "new_password": replacement},
            )

        problem(change(csrf="wrong"), 403, "CSRF_FAILED")
        problem(change(current="wrong"), 403, "CURRENT_PASSWORD_INVALID")
        problem(change(replacement="123456789"), 422, "VALIDATION_FAILED")
        problem(change(replacement=PASSWORD), 422, "VALIDATION_FAILED")
        db.execute("""CREATE TRIGGER reject_history BEFORE INSERT ON core_audit_event
                   WHEN NEW.action='auth.password_changed' BEGIN SELECT RAISE(ABORT,'test'); END""")
        problem(change(), 500, "INTERNAL_ERROR")
        assert db.execute("SELECT password_hash FROM core_user WHERE id='a'").fetchone()[0] == ENCODED
        assert db.execute("SELECT count(*) FROM core_session WHERE revoked_at IS NULL").fetchone()[0] == 2
        db.execute("DROP TRIGGER reject_history")
        assert change().status_code == 204
        problem(other.get(AUTH + "me"), 401, "SESSION_EXPIRED")
        assert (
            db.execute("SELECT count(*) FROM core_session WHERE revoked_at=?", (now[0],)).fetchone()[0] == 2
        )
        problem(login(client), 401, "LOGIN_FAILED")
        recovered = login(client, {**CREDENTIALS, "password": new}).json()
        assert recovered["user_version"] == 2 and not recovered["must_change_password"]
        assert recovered["grants"][0]["role_code"] == "PLATFORM_ADMIN"
        assert client.get("/api/v1/admin/archives").status_code == 200
    with pytest.raises(ValueError):
        revoke_sessions(db, "a", now[0])


def test_factor_runs_after_verification_before_creation_and_no_stale_password_race(env):
    client, db, _ = env
    calls = []

    def deny(user, request):
        calls.append(user)
        raise Problem(403, "PERMISSION_DENIED", "Sign-in failed.")

    client.app.state.verify_factor = deny
    problem(login(client, {**CREDENTIALS, "password": "wrong"}), 401, "LOGIN_FAILED")
    problem(login(client), 403, "PERMISSION_DENIED")
    assert calls == ["a"]

    def race(user, request):
        with closing(connect(request.app.state.db_path)) as changed:
            changed.execute("UPDATE core_user SET status='disabled',version=version+1 WHERE id=?", (user,))

    client.app.state.verify_factor = race
    problem(login(client), 401, "LOGIN_FAILED")
    assert db.execute("SELECT count(*) FROM core_session").fetchone()[0] == 0


def test_service_login_renewal_and_interactive_isolation(env):
    client, db, now = env
    credentials = {**CREDENTIALS, "username": "ingest"}
    problem(login(client, credentials), 401, "LOGIN_FAILED")
    with TestClient(
        client.app,
        base_url=URL + "/api/v1/",
        headers={"Authorization": "Bearer " + client.app.state.feed_token},
    ) as service:
        problem(login(service), 401, "LOGIN_FAILED")
        csrf, intent = poll(service, credentials, None)
        assert intent == "paused"
        now[0] += IDLE_MS
        renewed, intent = poll(service, credentials, csrf)
        assert renewed != csrf and intent == "paused"
        db.execute("UPDATE core_session SET revoked_at=1 WHERE user_id=?", (SERVICE_ID,))
        again, _ = poll(service, credentials, renewed)
        assert again != renewed
        problem(
            service.post(
                "auth/password",
                headers={X: again},
                json={"current_password": PASSWORD, "new_password": secrets.token_urlsafe()},
            ),
            403,
            "PERMISSION_DENIED",
        )
        assert (
            db.execute(
                "SELECT count(*) FROM core_audit_event WHERE action='auth.signed_in' AND actor_user_id=?",
                (SERVICE_ID,),
            ).fetchone()[0]
            == 3
        )


@pytest.mark.parametrize("lifetime", [IDLE_MS, ABSOLUTE_MS])
def test_observed_expiry_is_final_even_after_clock_correction(env, lifetime):
    client, db, now = env
    assert login(client).status_code == 200
    now[0] += lifetime
    if lifetime == ABSOLUTE_MS:
        db.execute("UPDATE core_session SET last_seen_at=?", (now[0] - 1,))
    problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")
    now[0] -= 5000
    problem(client.get("/api/v1/admin/archives"), 401, "SESSION_EXPIRED")
    assert db.execute("SELECT count(*) FROM core_session WHERE revoked_at IS NULL").fetchone()[0] == 0


@pytest.mark.parametrize("operation", ["me", "logout"])
def test_session_reported_expired_during_lock_cannot_resume_after_unlock(env, operation):
    client, db, now = env
    with TestClient(client.app, base_url=URL) as other:
        csrf = login(client).json()["csrf_token"]
        key = digest(client.cookies[SESSION])
        assert login(other).status_code == 200
        now[0] += 5_000
        db.execute(
            "UPDATE core_user SET failed_login_count=5, locked_until_at=? WHERE id='a'",
            (now[0] + 60_000,),
        )
        response = (
            client.get(AUTH + "me") if operation == "me" else client.post(AUTH + "logout", headers={X: csrf})
        )
        problem(response, 401, "SESSION_EXPIRED")
        assert db.execute("SELECT revoked_at FROM core_session WHERE token_hash=?", (key,)).fetchone()[0] == now[0]
        assert db.execute(
            "SELECT action FROM core_audit_event WHERE correlation_id=?", (response.headers["x-correlation-id"],)
        ).fetchone()[0] == "security.SESSION_EXPIRED"
        now[0] += 60_000
        problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")
        assert other.get(AUTH + "me").status_code == 200
        assert login(client).status_code == 200


def test_lock_expiry_and_rejection_audit_commit_together(env):
    client, db, now = env
    assert login(client).status_code == 200
    db.execute("UPDATE core_user SET locked_until_at=? WHERE id='a'", (now[0] + 60_000,))
    db.execute("""CREATE TRIGGER reject_expiry BEFORE INSERT ON core_audit_event
               WHEN NEW.action='security.SESSION_EXPIRED' BEGIN SELECT RAISE(ABORT,'test'); END""")
    problem(client.get(AUTH + "me"), 503, "DATABASE_BUSY")
    assert db.execute("SELECT revoked_at FROM core_session").fetchone()[0] is None
    db.execute("DROP TRIGGER reject_expiry")
    problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")
    assert db.execute("SELECT revoked_at FROM core_session").fetchone()[0] == now[0]


def test_service_identity_cannot_resume_in_an_interactive_client(env):
    client, _, _ = env
    with TestClient(
        client.app, base_url=URL, headers={"Authorization": "Bearer " + client.app.state.feed_token}
    ) as service:
        assert login(service, {**CREDENTIALS, "username": "ingest"}).status_code == 200
        client.cookies.set(SESSION, service.cookies[SESSION])
        problem(client.get(AUTH + "me"), 403, "PERMISSION_DENIED")
        assert service.get(AUTH + "me").status_code == 200


def test_ambiguous_session_cookie_is_rejected_without_side_effects(env):
    client, db, now = env
    identity = login(client).json()
    now[0] += 1000
    headers = {"cookie": f"{SESSION}=other; {SESSION}={client.cookies[SESSION]}", X: identity["csrf_token"]}
    problem(client.post(AUTH + "logout", headers=headers), 403, "CSRF_FAILED")
    assert db.execute("SELECT revoked_at FROM core_session").fetchone()[0] is None
    assert client.get(AUTH + "me").status_code == 200


def test_no_body_logout_rejects_unexpected_fields(env):
    client, _, _ = env
    identity = login(client).json()
    problem(
        client.post(AUTH + "logout", headers={X: identity["csrf_token"]}, json={"extra": "ignored"}),
        422,
        "VALIDATION_FAILED",
    )
    assert client.get(AUTH + "me").status_code == 200


def test_denied_archive_read_cannot_keep_an_unprivileged_session_alive(env):
    client, db, now = env
    db.execute("DELETE FROM core_role_assignment")
    assert login(client).status_code == 200
    now[0] += IDLE_MS - 1
    problem(client.get("/api/v1/admin/archives"), 403, "PERMISSION_DENIED")
    now[0] += 1
    problem(client.get(AUTH + "me"), 401, "SESSION_EXPIRED")


@pytest.mark.parametrize(
    "name",
    [
        "credentials.json",
        "SERVICE-CREDENTIALS.JSON",
        "admin-backup.json",
        "aimi.sqlite",
        "aimi.sqlite-wal",
        "logs/api.jsonl",
    ],
)
def test_private_runtime_files_never_served_from_web_root(tmp_path, name):
    path = tmp_path / "private" / "aimi.sqlite"
    with closing(initialize(path)):
        pass
    public = tmp_path / "web"
    file = public / name
    file.parent.mkdir(parents=True)
    file.write_text("private synthetic sample", encoding="utf8")
    with TestClient(create_app(path, public), base_url=URL) as client:
        response = client.get("/" + name)
        problem(response, 404, "NOT_FOUND")
        assert "private synthetic sample" not in response.text
