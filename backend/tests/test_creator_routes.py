"""Exercise creator API contracts against a disposable WAL store and real package installer."""

import json
from uuid import uuid4

from test_admin_support import NOW, grant, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store

from aimi.core.permissions import SERVICE_ID, grants
from aimi.dt.creator import language, publication

ROOT = "/api/v1/dt/creator"
SCOPE = dict(scope_id="scope", generation="gen")


def draft():
    return dict(
        title="Quarry readiness handover",
        description="Army training crews check the readiness of two pump workshops.",
        objective="Verify both equipment registers in 75 minutes.",
        domain="equipment",
        places=["Willow bank", "Blue hill"],
        teams=3,
        vehicles=2,
        supplies="limited",
        weather="Rain followed by fog",
        events=["Test bench opens late", "The reserve test kit arrives"],
        activities=["Prepare test kits", "Inspect pumps", "Confirm receipt"],
        deadline_minutes=75,
        staff_limit=6,
        delay_minutes=10,
        instructions="Confirm the route. Compare staffing and delivery deadlines.",
    )


def call(client, path, body, expected=200, *, key=None, headers=None):
    response = client.post(
        ROOT + "/" + path, json=body, headers={"Idempotency-Key": key or str(uuid4()), **(headers or {})}
    )
    assert response.status_code == expected, response.text[:900]
    result = response.json()
    if expected == 200:
        assert result["data_origin"] == "synthetic"
    else:
        assert response.headers["content-type"].startswith("application/problem+json")
    return result


def prepare(client, db):
    grant(db, "none", "DT_REVIEWER", "scope")
    inputs = dict(SCOPE, draft=draft())
    receipt = call(client, "validate", inputs)
    return dict(inputs, confirmed=True, token=receipt["token"], code=receipt["code"]), receipt


def test_creator_admin_csrf_generation_and_team_guards(runtime):
    client, db, *_ = runtime
    info = client.get(ROOT)
    assert info.status_code == 200 and info.json()["can_save"]
    assert any(s["id"] == "scope" and s["generation"] == "gen" for s in info.json()["scopes"])
    inputs = dict(SCOPE, draft=draft())
    for user in ("author", "audit", "none"):
        client.cookies.set("aimi_session", user)
        assert client.get(ROOT).status_code == 403
        call(client, "generate", dict(description="Prepare flood support."), 403)
        call(client, "validate", inputs, 403)
        call(client, "save", dict(inputs, confirmed=True, code="EX-AI-ABCDEFGH", token="invented"), 403)
    client.cookies.set("aimi_session", "admin")
    call(client, "validate", inputs, 403, headers={"X-CSRF-Token": "invalid"})
    assert call(client, "validate", inputs, 422)["code"] == "INCOMPLETE_TEAM"
    grant(db, "none", "DT_REVIEWER", "scope")
    call(client, "validate", dict(inputs, scope_id="unknown"), 404)
    call(client, "validate", dict(inputs, generation="old"), 409)
    call(client, "validate", dict(inputs, draft=dict(draft(), title="https://example.invalid")), 422)
    call(client, "validate", dict(inputs, roles=["PLATFORM_ADMIN"]), 422)
    call(client, "generate", dict(description="Run a diversion", section="title"), 422)
    assert not db.execute("SELECT 1 FROM dt_package WHERE code LIKE 'EX-AI-%'").fetchone()


def test_owner_creates_only_from_assigned_team_without_admin_permissions(runtime, monkeypatch):
    client, db, other, generation = runtime
    grant(db, "owner", "DT_VIEWER", other)
    client.cookies.set("aimi_session", "owner")
    monkeypatch.setattr("aimi.dt.creator.vault.managed", lambda: True)
    key_changes = []
    monkeypatch.setattr("aimi.dt.creator.vault.change", key_changes.append)
    info = client.get(ROOT).json()
    assert info["can_save"] and not info["key_management_enabled"]
    assert [s["id"] for s in info["scopes"]] == ["scope"]
    call(client, "provider", dict(action="remove"), 403)
    assert not key_changes
    inputs = dict(SCOPE, draft=draft())
    call(client, "validate", inputs, 403, headers={"X-CSRF-Token": "invalid"})
    assert call(client, "validate", inputs, 422)["code"] == "INCOMPLETE_TEAM"
    body, _ = prepare(client, db)
    foreign = dict(scope_id=other, generation=generation)
    call(client, "validate", dict(inputs, **foreign), 404)
    call(client, "save", dict(body, **foreign), 404)
    call(client, "save", dict(body, confirmed=False), 422)
    call(client, "save", dict(body, draft=dict(draft(), teams=4)), 409)
    key = str(uuid4())
    saved = call(client, "save", body, key=key)
    assert saved["can_open"] and saved["code"] == body["code"]
    assert client.get(ROOT).status_code == 401  # Confirming a new assignment requires a fresh session.
    token(db, "owner", "fresh-owner")
    client.cookies.set("aimi_session", "fresh-owner")
    assert call(client, "save", body, key=key) == saved
    assert {s["id"] for s in client.get(ROOT).json()["scopes"]} == {"scope", saved["id"]}
    access = grants(db, "owner", scope_id=saved["id"])
    assert len(access) == 1 and access[0]["role_code"] == "DT_DECISION_OWNER"
    assert set(access[0]["permissions"]) == {"dt.exercise.read", "dt.decision.record"}
    assert db.execute(
        """SELECT count(*) FROM core_audit_event WHERE action='dt.creator.published'
        AND actor_user_id='owner' AND actor_role_code='DT_DECISION_OWNER' AND scope_id=?""",
        (saved["id"],),
    ).fetchone()[0] == 1
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_owner_revocation_blocks_preview_replay_and_publication(runtime):
    client, db, other, _ = runtime
    grant(db, "owner", "DT_DECISION_OWNER", other)
    grant(db, "none", "DT_REVIEWER", "scope")
    client.cookies.set("aimi_session", "owner")
    key, inputs = str(uuid4()), dict(SCOPE, draft=draft())
    preview = call(client, "validate", inputs, key=key)
    body = dict(inputs, confirmed=True, token=preview["token"], code=preview["code"])
    db.execute(
        """UPDATE core_role_assignment SET revoked_at=granted_at+1,revoke_reason='Owner reassigned'
           WHERE user_id='owner' AND scope_id='scope'"""
    )
    call(client, "validate", inputs, 404, key=key)
    call(client, "save", body, 404)
    assert not db.execute("SELECT 1 FROM dt_package WHERE code=?", (body["code"],)).fetchone()


def test_creator_local_generation_receipt_is_deduplicated_and_field_constrained(runtime, monkeypatch):
    client, db, *_ = runtime
    monkeypatch.setenv("AIMI_CREATOR_PROVIDER", "local")
    monkeypatch.setenv("AIMI_CREATOR_HOME", "unavailable-test-model")
    request = {"description": "Army equipment readiness at two workshops."}
    assert call(client, "generate", request, 503)["code"] == "MODEL_UNAVAILABLE"
    monkeypatch.setattr(language, "availability", lambda: (True, language.REMOTE))
    assert call(client, "generate", request, 422)["code"] == "EXTERNAL_CONSENT_REQUIRED"
    call(client, "generate", dict(request, external_consent="yes"), 422)
    # Exercise the real model parser using deterministic isolated transport fixtures.
    calls = []

    def infer(system, user, fields, limits):
        calls.append(fields)
        return json.dumps(draft() if len(fields) > 1 else {"title": "New diversion"})

    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(language, "_local", infer)
    key = str(uuid4())
    result = call(client, "generate", request, key=key)
    assert result["draft"] == draft() and result["provider"] == language.LOCAL
    assert call(client, "generate", request, key=key) == result and len(calls) == 1
    call(client, "generate", dict(description="A separate exercise"), 409, key=key)
    edited = call(client, "generate", dict(request, section="title", current=result["draft"]))
    assert edited["draft"] == dict(draft(), title="New diversion")
    assert not db.execute("SELECT 1 FROM dt_package WHERE code LIKE 'EX-AI-%'").fetchone()


def test_creator_preview_and_publish_preserve_original_and_restrict_handoff(runtime, tmp_path):
    client, db, *_ = runtime
    grant(db, "audit", "DT_VIEWER", "scope")
    db.execute("UPDATE core_user SET locked_until_at=? WHERE id='audit'", (NOW + 10000,))
    original = [tuple(r) for r in db.execute("SELECT id,active_id,code FROM dt_exercise_scope ORDER BY id")]
    body, receipt = prepare(client, db)
    assert len(receipt["sha256"]) == 64
    assert receipt["max_staff_min"] == 5 * 75
    assert {a["role"] for a in receipt["assignments"]} == {
        "DT_PLANNER",
        "DT_DECISION_OWNER",
        "DT_REVIEWER",
        "INGEST_SERVICE",
    }
    assert not db.execute("SELECT 1 FROM dt_package WHERE code=?", (body["code"],)).fetchone()
    assert not (tmp_path / "content" / ("p-" + receipt["sha256"])).exists()
    key = str(uuid4())
    saved = call(client, "save", body, key=key)
    assert saved["code"] == body["code"] and saved["name"] == draft()["title"] and not saved["can_open"]
    assert call(client, "save", body, key=key) == saved
    call(client, "save", dict(body, confirmed=False), 409, key=key)
    call(client, "save", body, 409)
    assert (tmp_path / "content" / ("p-" + receipt["sha256"]) / "exercise.json").is_file()
    assert [
        tuple(r)
        for r in db.execute(
            "SELECT id,active_id,code FROM dt_exercise_scope WHERE id!=? ORDER BY id", (saved["id"],)
        )
    ] == original
    assert not db.execute("PRAGMA foreign_key_check").fetchall()
    assert (
        db.execute("SELECT COUNT(*) FROM core_audit_event WHERE action='dt.creator.published'").fetchone()[0]
        == 1
    )
    assert (
        db.execute(
            "SELECT COUNT(*) FROM core_audit_event WHERE action='role.granted' AND scope_id=?", (saved["id"],)
        ).fetchone()[0]
        == 4
    )
    assert not any("dt.exercise.read" in g["permissions"] for g in grants(db, "admin", scope_id=saved["id"]))
    assert not grants(db, "audit", scope_id=saved["id"])
    for user, permission in [
        ("author", "dt.run.execute"),
        ("owner", "dt.decision.record"),
        ("none", "dt.review.write"),
        (SERVICE_ID, "dt.feed.run"),
    ]:
        assert any(permission in g["permissions"] for g in grants(db, user, scope_id=saved["id"]))
        assert not db.execute(
            "SELECT 1 FROM core_session WHERE user_id=? AND revoked_at IS NULL", (user,)
        ).fetchone()
    token(db, "author", "fresh-planner")
    client.cookies.set("aimi_session", "fresh-planner")
    client.headers.update({"X-Generation": saved["generation"]})
    base = "/api/v1/dt/exercises/" + saved["id"]
    status = client.get(base).json()
    assert status["status"] == "open" and status["code"] == saved["code"]
    assert client.get(base + "/options").json()["total"] >= 1
    assert client.get(base + "/objectives").json()["total"] >= 1
    assert any(row["count"] == 128 for row in client.get(base + "/case-sets").json()["items"])


def test_creator_confirmation_bound_to_user_draft_and_effective_team(runtime):
    client, db, *_ = runtime
    body, _ = prepare(client, db)
    call(client, "save", dict(body, confirmed=False), 422)
    call(client, "save", dict(body, confirmed=1), 422)
    call(client, "save", dict(body, code="EX-NORTH-01"), 422)
    call(client, "save", dict(body, token="tampered"), 409)
    call(client, "save", dict(body, scope_id="missing"), 404)
    call(client, "save", dict(body, draft=dict(draft(), weather="Warm")), 409)
    grant(db, "audit", "PLATFORM_ADMIN")
    client.cookies.set("aimi_session", "audit")
    call(client, "save", body, 409)
    client.cookies.set("aimi_session", "admin")
    grant(db, "audit", "DT_VIEWER", "scope")
    assert call(client, "save", body, 409)["code"] == "PREVIEW_CHANGED"
    assert not db.execute("SELECT 1 FROM dt_exercise_scope WHERE code=?", (body["code"],)).fetchone()


def test_creator_expired_preview_cannot_grant_access(runtime, monkeypatch):
    client, db, *_ = runtime
    body, _ = prepare(client, db)
    stamp = NOW + publication.PREVIEW_MS
    monkeypatch.setattr(client.app.state, "now", lambda: stamp)
    db.execute(
        "UPDATE core_session SET last_seen_at=?,expires_at=? WHERE user_id='admin'",
        (stamp, stamp + 100000),
    )
    assert call(client, "save", body, 409)["code"] == "PREVIEW_CHANGED"
    assert not db.execute("SELECT 1 FROM dt_package WHERE code=?", (body["code"],)).fetchone()
    assert not db.execute("SELECT 1 FROM core_audit_event WHERE action='dt.creator.published'").fetchone()


def test_author_cannot_bypass_creator_review_using_ordinary_zip_import(runtime):
    from aimi.dt.creator.package import compile_package

    client, db, *_ = runtime
    package = compile_package(language.Draft.model_validate(draft()), "EX-AI-01ABCDEF")
    result = client.post(
        "/api/v1/dt/packages",
        content=package,
        headers={"Content-Type": "application/zip", "Idempotency-Key": str(uuid4())},
    )
    assert result.status_code == 422
    assert not db.execute("SELECT 1 FROM dt_package WHERE code='EX-AI-01ABCDEF'").fetchone()


def test_creator_failed_grant_rolls_back_every_visible_change_and_retry_is_safe(runtime):
    client, db, *_ = runtime
    body, _ = prepare(client, db)
    db.execute("""CREATE TRIGGER stop_grant BEFORE INSERT ON core_role_assignment
        WHEN NEW.role_code='DT_REVIEWER' BEGIN SELECT RAISE(ABORT,'interrupt'); END""")
    key = str(uuid4())
    call(client, "save", body, 422, key=key)
    assert not db.execute("SELECT 1 FROM dt_package WHERE code=?", (body["code"],)).fetchone()
    assert not db.execute("SELECT 1 FROM dt_exercise_scope WHERE code=?", (body["code"],)).fetchone()
    assert not db.execute("SELECT 1 FROM core_audit_event WHERE action='dt.creator.published'").fetchone()
    assert db.execute("SELECT 1 FROM core_session WHERE user_id='author' AND revoked_at IS NULL").fetchone()
    db.execute("DROP TRIGGER stop_grant")
    saved = call(client, "save", body, key=key)
    assert saved["code"] == body["code"]


def test_creator_rechecks_actor_before_returning_preview(runtime, monkeypatch):
    client, db, *_ = runtime
    grant(db, "none", "DT_REVIEWER", "scope")
    install = publication.trial
    # Use an independent connection because FastAPI runs the installer on a worker thread.
    from contextlib import closing

    from aimi.core.db import connect

    path = client.app.state.db_path

    def disable(package, now):
        install(package, now)
        with closing(connect(path)) as other:
            other.execute("UPDATE core_user SET status='disabled' WHERE id='admin'")

    monkeypatch.setattr(publication, "trial", disable)
    call(client, "validate", dict(SCOPE, draft=draft()), 401)
    assert not db.execute("SELECT 1 FROM core_audit_event WHERE action='dt.creator.validated'").fetchone()
