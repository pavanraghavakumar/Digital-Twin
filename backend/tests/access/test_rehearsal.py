"""Provision a disposable local rehearsal and complete first use for each human role."""

import json
import secrets
from contextlib import closing
from pathlib import Path

from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.cli import main
from aimi.core.admin.provision import DEMO_USERS
from aimi.core.db import initialize


def test_all_seeded_humans_change_password_then_reopen_without_reseeding(tmp_path, capsys):
    args = ["--home", str(tmp_path)]
    path = tmp_path / "aimi.sqlite"
    with closing(initialize(path)) as db:
        db.executescript(
            (Path(__file__).resolve().parents[3] / "fixtures/db/evidence.sql").read_text(encoding="utf8")
        )
    assert main(["seed", *args, "--scope", "scope"]) == 0
    credentials = json.loads((tmp_path / "credentials.json").read_text(encoding="utf8"))
    assert len(credentials) == 6 and len(set(credentials.values())) == 6
    roles = {name: role for role, name in DEMO_USERS.items()}
    updated = {name: secrets.token_urlsafe(22) for name in credentials}

    def login(client, name, password):
        token = client.get("/api/v1/auth/bootstrap").json()["csrf_token"]
        return client.post(
            "/api/v1/auth/login",
            headers={"X-CSRF-Token": token},
            json={"username": name, "password": password},
        )

    with TestClient(create_app(path), base_url="http://127.0.0.1") as client:
        for name, password in credentials.items():
            identity = login(client, name, password).json()
            assert identity["must_change_password"] and identity["permissions"] == []
            assert client.get("/api/v1/admin/users").json()["code"] == "PASSWORD_CHANGE_REQUIRED"
            changed = client.post(
                "/api/v1/auth/password",
                headers={"X-CSRF-Token": identity["csrf_token"]},
                json={"current_password": password, "new_password": updated[name]},
            )
            assert changed.status_code == 204 and not changed.content
            assert client.get("/api/v1/auth/me").status_code == 401
    assert main(["seed", *args]) == 0
    with TestClient(create_app(path), base_url="http://127.0.0.1") as client:
        for name, password in updated.items():
            assert login(client, name, credentials[name]).status_code == 401
            identity = login(client, name, password).json()
            assert not identity["must_change_password"] and identity["user_version"] == 2
            assert [g["role_code"] for g in identity["grants"]] == [roles[name]]
            assert identity["scopes"] == ([] if name in ("admin", "auditor") else ["scope"])
            assert (
                client.post(
                    "/api/v1/auth/logout", headers={"X-CSRF-Token": identity["csrf_token"]}
                ).status_code
                == 204
            )
    assert main(["create-admin", *args, "--username", "standby"]) == 0
    recovery = json.loads((tmp_path / "admin-standby.json").read_text(encoding="utf8"))
    output = capsys.readouterr()
    assert all(
        value not in output.out + output.err
        for value in [*updated.values(), *credentials.values(), *recovery.values()]
    )
    with closing(initialize(path)) as db:
        assert (
            db.execute(
                "SELECT count(*) FROM core_audit_event WHERE action='auth.password_changed'"
            ).fetchone()[0]
            == 6
        )
        assert db.execute("SELECT count(*) FROM core_session WHERE revoked_at IS NULL").fetchone()[0] == 0
