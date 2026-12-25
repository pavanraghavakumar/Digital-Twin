"""Run the management API against a real store. Verify history, revocation and rollback."""

import json
import os
import sqlite3
import subprocess
from contextlib import closing

import pytest
from test_admin_support import BASE, NOW
from test_admin_support import runtime as runtime
from test_admin_support import store as store

from aimi.cli import create_admin, seed
from aimi.core.admin.provision import DEMO_USERS
from aimi.core.auth import verify_password
from aimi.core.db import initialize
from aimi.core.http import digest
from aimi.core.permissions import SERVICE_ID


def test_user_list_only_returns_management_metadata_and_filtered_totals(runtime):
    c, db, other, _ = runtime
    first = c.get(BASE + "/users?limit=2")
    assert first.status_code == 200, first.text
    data = first.json()
    assert data["total"] == 6 and data["data_origin"] == "synthetic"
    assert {scope["id"] for scope in data["scopes"]} == {"scope", other}
    assert all(set(scope) == {"id", "name", "code"} for scope in data["scopes"])
    assert all("password_hash" not in r and "failed_login_count" not in r for r in data["items"])
    next_page = c.get(BASE + "/users", params={"limit": 2, "cursor": data["next_cursor"]}).json()
    assert set(x["id"] for x in data["items"]).isdisjoint(x["id"] for x in next_page["items"])
    assert c.get(BASE + "/users", params={"q": "owner", "cursor": data["next_cursor"]}).status_code == 422
    for q in ("PLANNER", "author", "lanner"):
        page = c.get(BASE + "/users", params={"q": q}).json()
        assert page["total"] == 1 and page["items"][0]["id"] == "author"
    assert c.get(BASE + "/users?q=%25").json()["total"] == 0
    assert c.get(BASE + "/users?q=" + SERVICE_ID).json()["items"][0]["service_account"] is True


@pytest.mark.parametrize(
    "query", ["limit=0", "limit=201", "limit=1&limit=2", "limit=1.0", "q=", "cursor=_", "unsupported=x"]
)
def test_list_rejects_invalid_or_ambiguous_query(runtime, query):
    c, *_ = runtime
    assert c.get(BASE + "/users?" + query).status_code == 422


def test_create_edit_duplicate_username_disable_and_stale_version(runtime, tmp_path):
    c, db, *_ = runtime
    payload = {"username": "new-person", "display_name": " New person ", "password": "do-not-record-me"}
    result = c.post(BASE + "/users", json=payload)
    assert result.status_code == 201, result.text
    user = result.json()
    assert user["display_name"] == "New person" and user["version"] == 1 and user["must_change_password"]
    assert result.headers["etag"] == '"1"' and user["grants"] == []
    row = db.execute("SELECT * FROM core_user WHERE id=?", (user["id"],)).fetchone()
    assert verify_password(row["password_hash"], payload["password"])
    collision = c.post(BASE + "/users", json={**payload, "username": "NEW-PERSON"})
    assert collision.status_code == 422 and collision.json()["errors"][0]["field"] == "username"
    assert c.patch(BASE + "/users/author", json={"username": "NeW-Person"}).status_code == 422
    changed = c.patch(BASE + "/users/author", json={"display_name": "Planner revised"})
    assert changed.status_code == 200 and changed.headers["etag"] == '"2"'
    assert (
        db.execute(
            "SELECT count(*) FROM core_session WHERE user_id='author' AND revoked_at IS NULL"
        ).fetchone()[0]
        == 2
    )
    stale = c.patch(BASE + "/users/author", json={"status": "disabled"})
    assert stale.status_code == 409 and stale.json()["current_version"] == 2
    assert db.execute("SELECT status FROM core_user WHERE id='author'").fetchone()[0] == "active"
    disabled = c.patch(
        BASE + "/users/author",
        json={"status": "disabled", "reason": "Training finished"},
        headers={"If-Match": '"2"'},
    )
    assert disabled.status_code == 200 and disabled.json()["status"] == "disabled"
    assert not db.execute(
        "SELECT 1 FROM core_session WHERE user_id='author' AND revoked_at IS NULL"
    ).fetchall()
    assert db.execute("SELECT 1 FROM core_session WHERE user_id='owner' AND revoked_at IS NULL").fetchone()
    evidence = [tuple(r) for r in db.execute("SELECT * FROM core_audit_event")]
    assert payload["password"] not in str(evidence) + result.text + (
        tmp_path / "logs" / "api.jsonl"
    ).read_text(encoding="utf8")
    assert row["password_hash"] not in str(evidence) + result.text


def test_grant_revoke_regrant_preserves_history_and_revokes_every_session(runtime, tmp_path):
    c, db, other, generation = runtime
    url = BASE + "/users/author/role-assignments"
    body = {"role_code": "DT_REVIEWER", "scope_id": other}
    response = c.post(url, json=body)
    assert response.status_code == 201, response.text
    assert response.json()["version"] == 2
    assignment = next(g for g in response.json()["grants"] if g["role_code"] == "DT_REVIEWER")
    assert not db.execute(
        "SELECT 1 FROM core_session WHERE user_id='author' AND revoked_at IS NULL"
    ).fetchall()
    assert c.post(url, json=body).status_code == 409
    c.headers["If-Match"] = '"2"'
    assert c.post(url, json=body).json()["code"] == "DUPLICATE_GRANT"
    revoke = BASE + "/role-assignments/" + assignment["id"] + "/revoke"
    assert c.post(revoke, json={"reason": "    "}).status_code == 422
    assert (
        db.execute("SELECT revoked_at FROM core_role_assignment WHERE id=?", (assignment["id"],)).fetchone()[
            0
        ]
        is None
    )
    db.execute("UPDATE core_session SET revoked_at=NULL WHERE user_id='author'")
    response = c.post(revoke, json={"reason": "  End of training  "})
    assert response.status_code == 200 and response.headers["etag"] == '"3"'
    assert not db.execute(
        "SELECT 1 FROM core_session WHERE user_id='author' AND revoked_at IS NULL"
    ).fetchall()
    assert db.execute("SELECT 1 FROM core_session WHERE user_id='owner' AND revoked_at IS NULL").fetchone()
    audit = db.execute("""SELECT actor_user_id,actor_role_code,scope_id,exercise_id,reason,exercise_xt,operation_id,correlation_id
        FROM core_audit_event WHERE action='role.revoked'""").fetchone()
    assert tuple(audit)[:6] == ("admin", "PLATFORM_ADMIN", other, generation, "End of training", 0)
    assert audit[6] != audit[7] and audit[7] == "trace-A"
    c.headers["If-Match"] = '"3"'
    assert c.post(revoke, json={"reason": "Repeat"}).status_code == 404
    assert c.post(url, json=body).status_code == 201
    assert (
        db.execute(
            "SELECT count(*) FROM core_role_assignment WHERE user_id='author' AND role_code='DT_REVIEWER'"
        ).fetchone()[0]
        == 2
    )
    assert "role.revoked" in (tmp_path / "logs" / "api.jsonl").read_text(encoding="utf8")
    c.cookies.set("aimi_session", "author")
    assert c.get("/api/v1/auth/me").status_code == 401


@pytest.mark.parametrize(
    "target,role,scope,expected",
    [
        ("author", "DT_VIEWER", None, 422),
        ("author", "PLATFORM_ADMIN", "scope", 422),
        ("owner", "INGEST_SERVICE", "scope", 422),
        (SERVICE_ID, "PLATFORM_ADMIN", None, 422),
        ("none", "unknown", "scope", 422),
        ("owner", "DT_VIEWER", "unknown", 404),
        ("unknown", "DT_VIEWER", "scope", 404),
    ],
)
def test_invalid_grants_never_modify_accounts_or_live_sessions(runtime, target, role, scope, expected):
    c, db, *_ = runtime
    before = db.execute("SELECT count(*) FROM core_role_assignment").fetchone()[0]
    result = c.post(BASE + f"/users/{target}/role-assignments", json={"role_code": role, "scope_id": scope})
    assert result.status_code == expected, result.text
    assert db.execute("SELECT count(*) FROM core_role_assignment").fetchone()[0] == before
    assert not db.execute("SELECT 1 FROM core_session WHERE revoked_at IS NOT NULL").fetchall()


@pytest.mark.parametrize("value", [0, 201, "25", True, 1.0, None, {}])
def test_settings_are_strict_and_unknown_keys_never_disclose_other_settings(runtime, value):
    c, db, *_ = runtime
    db.execute("INSERT INTO core_setting(key,value_json,updated_at) VALUES('internal.secret','99',1)")
    assert c.get(BASE + "/settings/internal.secret").status_code == 422
    assert c.put(BASE + "/settings/internal.secret", json={"value": 1}).status_code == 422
    assert c.put(BASE + "/settings/default_page_size", json={"value": value}).status_code == 422
    assert db.execute("SELECT count(*) FROM core_setting").fetchone()[0] == 1


def test_only_if_match_can_change_settings_and_change_takes_effect(runtime):
    c, db, *_ = runtime
    path = BASE + "/settings/default_page_size"
    initial = c.get(path)
    assert initial.headers["etag"] == '"1"' and initial.json()["value"] == 50
    del c.headers["If-Match"]
    assert c.put(path, json={"value": 1}).status_code == 422
    c.headers["If-Match"] = '"1"'
    updated = c.put(path, json={"value": 1})
    assert updated.status_code == 200 and updated.headers["etag"] == '"2"'
    assert updated.json()["updated_by"] == "admin"
    page = c.get(BASE + "/users").json()
    assert len(page["items"]) == 1 and page["total"] == 6
    assert c.put(path, json={"value": 21}).status_code == 409
    row = db.execute(
        "SELECT previous_json,new_json,occurred_at FROM core_audit_event WHERE action='setting.updated'"
    ).fetchone()
    assert json.loads(row[0]) == {"value": 50, "version": 1} and json.loads(row[1]) == {
        "value": 1,
        "version": 2,
    }
    assert row[2] == NOW


def test_history_failure_rolls_back_role_grant_version_and_session_revocation(runtime):
    c, db, *_ = runtime
    db.execute("""CREATE TRIGGER forced_error BEFORE INSERT ON core_audit_event
        WHEN NEW.action='role.granted' BEGIN SELECT RAISE(ABORT,'FAIL_AUDIT'); END""")
    response = c.post(
        BASE + "/users/none/role-assignments", json={"role_code": "DT_VIEWER", "scope_id": "scope"}
    )
    assert response.status_code >= 500
    assert db.execute("SELECT version FROM core_user WHERE id='none'").fetchone()[0] == 1
    assert not db.execute("SELECT 1 FROM core_role_assignment WHERE user_id='none'").fetchone()
    assert (
        db.execute("SELECT revoked_at FROM core_session WHERE token_hash=?", (digest("none"),)).fetchone()[0]
        is None
    )
    assert not db.execute("SELECT 1 FROM core_change_event WHERE topic='role.granted'").fetchone()


def test_setup_is_private_idempotent_and_preserves_edited_identity(tmp_path, capsys):
    args = ["--home", str(tmp_path)]
    assert seed.main(args) == 0
    human = tmp_path / "credentials.json"
    service = tmp_path / "service-credentials.json"
    credentials = json.loads(human.read_text(encoding="utf8"))
    feed = json.loads(service.read_text(encoding="utf8"))
    assert set(credentials) == set(DEMO_USERS.values()) - {"ingest"}
    assert feed["username"] == "ingest"
    for file in (human, service):
        if os.name == "nt":
            report = subprocess.run(["icacls", str(file)], check=True, capture_output=True, text=True).stdout
            assert "(I)" not in report and report.count("(F)") == 1
        else:
            assert file.stat().st_mode & 0o777 == 0o600
    with closing(initialize(tmp_path / "aimi.sqlite")) as db:
        assert db.execute("SELECT sum(must_change_password),count(*) FROM core_user").fetchone()[:] == (6, 7)
        assert verify_password(
            db.execute("SELECT password_hash FROM core_user WHERE id=?", (SERVICE_ID,)).fetchone()[0],
            feed["password"],
        )
        db.execute("UPDATE core_user SET username='renamed',password_hash='changed' WHERE username='admin'")
        db.execute(
            "UPDATE core_role_assignment SET revoked_at=12,revoke_reason='retired' WHERE role_code='PLATFORM_ADMIN'"
        )
        assert seed.main(args) == 0
        assert db.execute("SELECT count(*) FROM core_user").fetchone()[0] == 7
        assert (
            db.execute("SELECT password_hash FROM core_user WHERE username='renamed'").fetchone()[0]
            == "changed"
        )
        assert (
            db.execute(
                "SELECT revoked_at FROM core_role_assignment WHERE role_code='PLATFORM_ADMIN'"
            ).fetchone()[0]
            == 12
        )
        assert json.loads(human.read_text(encoding="utf8")) == credentials
        assert create_admin.main(args + ["--username", "recovery-admin"]) == 0
        with pytest.raises(SystemExit):
            create_admin.main(args + ["--username", "RECOVERY-ADMIN"])
        assert db.execute("SELECT count(*) FROM core_user").fetchone()[0] == 8
    output = capsys.readouterr()
    assert all(value not in output.out + output.err for value in [*credentials.values(), feed["password"]])


def test_failed_service_provisioning_never_overwrites_or_leaves_partial_setup(tmp_path):
    protected = tmp_path / "service-credentials.json"
    protected.write_text("existing", encoding="utf8")
    with pytest.raises(OSError):
        seed.seed(tmp_path)
    assert protected.read_text(encoding="utf8") == "existing"
    assert not (tmp_path / "credentials.json").exists()
    with closing(sqlite3.connect(tmp_path / "aimi.sqlite")) as db:
        assert db.execute("SELECT count(*) FROM core_user").fetchone()[0] == 0


def test_first_setup_respects_explicit_exercise_scope_and_does_not_expand_on_restart(tmp_path):
    from test_admin_support import EVIDENCE

    from aimi.core.db import create_exercise, immediate
    from aimi.core.permissions import grants

    with closing(initialize(tmp_path / "aimi.sqlite")) as db:
        db.executescript(EVIDENCE.read_text(encoding="utf8"))
        other, _ = immediate(
            db,
            lambda c: create_exercise(
                c,
                code="SECOND",
                name="Second",
                package_id="pkg",
                snapshot="initial",
                context="corps_division",
                start_xt=0,
                operation_id="start",
                now=1,
            ),
        )
        with pytest.raises(ValueError, match="Unknown setup scope"):
            seed.seed(tmp_path, scope_ids=("missing",))
        assert not (tmp_path / "credentials.json").exists()
        assert seed.seed(tmp_path, scope_ids=("scope", "scope"))
        assert not seed.seed(tmp_path, scope_ids=(other,))
        for role, username in DEMO_USERS.items():
            uid = db.execute("SELECT id FROM core_user WHERE username=?", (username,)).fetchone()[0]
            rows = grants(db, uid)
            assert len(rows) == 1 and rows[0]["role_code"] == role
            assert rows[0]["scope_id"] == (None if username in ("admin", "auditor") else "scope")


def test_max_length_unicode_user_search_round_trips_the_signed_cursor(runtime):
    c, db, *_ = runtime
    query = "🟢" * 120
    db.execute("UPDATE core_user SET display_name=? WHERE id IN ('admin','audit')", (query,))
    first = c.get(BASE + "/users", params={"q": query, "limit": 1}).json()
    assert first["total"] == 2 and first["next_cursor"]
    second = c.get(BASE + "/users", params={"q": query, "limit": 1, "cursor": first["next_cursor"]})
    assert second.status_code == 200, second.text
    assert second.json()["items"][0]["id"] != first["items"][0]["id"]


def test_user_pagination_does_not_gain_accounts_inserted_between_pages(runtime):
    c, db, *_ = runtime
    first = c.get(BASE + "/users?limit=2").json()
    db.execute(
        """INSERT INTO core_user(id,username,display_name,password_hash,created_at)
                VALUES('zz-new','after','New account','disabled',?)""",
        (NOW + 1,),
    )
    second = c.get(BASE + "/users", params={"cursor": first["next_cursor"]}).json()
    assert second["total"] == first["total"] == len(first["items"]) + len(second["items"])
    assert not any(row["id"] == "zz-new" for row in second["items"])
    assert c.get(BASE + "/users").json()["total"] == first["total"] + 1


def test_concurrent_account_edits_have_one_winner_one_conflict_and_one_event(runtime):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    client, db, *_ = runtime
    start = Barrier(2)

    def edit(name):
        start.wait(5)
        return client.patch(BASE + "/users/author", json={"display_name": name}, headers={"If-Match": '"1"'})

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(edit, ("Editor one", "Editor two")))
    winner, conflict = sorted(results, key=lambda r: r.status_code)
    assert [winner.status_code, conflict.status_code] == [200, 409]
    assert conflict.json()["current_version"] == winner.json()["version"] == 2
    assert (
        db.execute("SELECT display_name FROM core_user WHERE id='author'").fetchone()[0]
        == winner.json()["display_name"]
    )
    assert (
        db.execute(
            "SELECT COUNT(*) FROM core_change_event WHERE topic='user.updated' AND object_id='author'"
        ).fetchone()[0]
        == 1
    )
    assert (
        db.execute(
            "SELECT COUNT(*) FROM core_audit_event WHERE action='user.updated' AND object_id='author'"
        ).fetchone()[0]
        == 1
    )


def test_revoke_during_password_hash_blocks_account_creation(runtime, tmp_path, monkeypatch):
    from aimi.core.admin import routes
    from aimi.core.db import connect

    c, db, *_ = runtime
    original = routes.hash_password

    def revoke_before_commit(password):
        with closing(connect(tmp_path / "aimi.sqlite")) as other:
            other.execute(
                "UPDATE core_role_assignment SET revoked_at=1,revoke_reason='withdrawn' WHERE user_id='admin'"
            )
        return original(password)

    monkeypatch.setattr(routes, "hash_password", revoke_before_commit)
    result = c.post(
        BASE + "/users",
        json={"username": "pending", "display_name": "Pending user", "password": "initial-change-test"},
    )
    assert result.status_code == 403
    assert not db.execute("SELECT 1 FROM core_user WHERE username='pending'").fetchone()
    assert not db.execute("SELECT 1 FROM core_change_event WHERE topic='user.created'").fetchone()


def test_failed_provision_transaction_removes_new_secrets_preserving_prior_store(tmp_path, monkeypatch):
    from aimi.core.admin import provision

    original = provision.audit

    def reject_completion(c, **detail):
        if detail["action"] == provision.MARKER:
            raise sqlite3.IntegrityError("forced_failure")
        return original(c, **detail)

    monkeypatch.setattr(provision, "audit", reject_completion)
    with closing(initialize(tmp_path / "aimi.sqlite")) as db:
        with pytest.raises(sqlite3.IntegrityError, match="forced_failure"):
            seed.seed(tmp_path)
        for table in (
            "core_user",
            "core_role_assignment",
            "core_role",
            "core_audit_event",
            "core_change_event",
        ):
            assert not db.execute(f"SELECT 1 FROM {table}").fetchone()
        assert not (tmp_path / "credentials.json").exists()
        assert not (tmp_path / "service-credentials.json").exists()
