"""Exercise generator boundary checks. No external requests or installed keys are used."""

import json
import os
import secrets
from uuid import uuid4

import pytest
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_creator_routes import ROOT, call, draft

from aimi.dt.creator import language, vault


@pytest.fixture(autouse=True)
def isolated_profile(monkeypatch, tmp_path):
    monkeypatch.delenv("AIMI_DEEPSEEK_KEY_FILE", raising=False)
    monkeypatch.setenv("AIMI_CREATOR_PROVIDER", "local")
    monkeypatch.setenv("AIMI_CREATOR_HOME", str(tmp_path / "language"))


def test_quantity_constraints_and_missing_model():
    assert language._constraints("Two airfields with four ground teams and six vehicles") == dict(
        places=2, teams=4, vehicles=6, domain="air"
    )
    assert language._constraints(
        "Three villages, two rescue teams, five vehicles and limited supplies"
    ) == dict(places=3, teams=2, vehicles=5, supplies="limited")
    assert language._constraints("Remote maritime service with zero boats")["vehicles"] == 0
    with pytest.raises(ValueError, match="between"):
        language._constraints("Nine villages")
    assert language.availability() == (False, language.LOCAL)
    with pytest.raises(ValueError, match="Set up"):
        language.generate("An island supply shortage")


def test_repeated_updates_are_not_published_as_distinct_events(monkeypatch):
    package = draft()
    with pytest.raises(ValueError, match="distinct"):
        language.Draft.model_validate(dict(package, events=["Road opens", " Road  OPENS "]))
    initial = language.Draft.model_validate(package)
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    values = dict(weather_update="Wind eases", resource_update="Road opens", access_update="Road OPENS")
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps(values))
    assert language.generate("Staff shelter support", initial, "events").events == [
        "Wind eases",
        "Road opens",
    ]
    values.update(weather_update="Road opens")
    with pytest.raises(ValueError, match="incomplete or invalid"):
        language.generate("Staff shelter support", initial, "events")


def test_external_file_cannot_be_overwritten_or_silently_used(runtime, monkeypatch, tmp_path):
    client, *_ = runtime
    file = tmp_path / "external"
    file.write_text(secrets.token_hex(20))
    monkeypatch.setenv("AIMI_DEEPSEEK_KEY_FILE", str(file))
    monkeypatch.setattr(language, "_deepseek", lambda *_: pytest.fail("External request without consent"))
    info = client.get(ROOT).json()
    assert info["deepseek_available"] and not info["key_management_enabled"] and not info["ready"]
    request = {"description": "Support a remote coastal exercise"}
    call(client, "generate", request, 503)
    call(client, "provider", {"action": "remove"}, 403)
    assert file.is_file()
    monkeypatch.setenv("AIMI_CREATOR_PROVIDER", "deepseek")
    assert call(client, "generate", request, 422)["code"] == "EXTERNAL_CONSENT_REQUIRED"
    with pytest.raises(ValueError, match="Confirm"):
        language.generate(request["description"])


@pytest.mark.skipif(os.name != "nt", reason="Uses Windows current-user protection")
def test_key_is_write_only_access_controlled_and_audited(runtime, tmp_path):
    client, db, *_ = runtime
    first, second = ("sk-" + secrets.token_hex(18) for _ in range(2))
    settings = dict(action="save", api_key=first)
    # Non-loopback HTTP is denied even for the platform administrator.
    call(client, "provider", settings, 403)
    assert not vault.configured()
    client.base_url = "https://127.0.0.1"
    client.cookies.set("aimi_session", "author")
    call(client, "provider", settings, 403)
    client.cookies.set("aimi_session", "admin")
    call(client, "provider", settings, 403, headers={"X-CSRF-Token": "invalid"})
    call(client, "provider", dict(settings, api_key="bad"), 422)
    assert not vault.configured()
    request = str(uuid4())
    info = call(client, "provider", settings, key=request)
    assert info["deepseek_available"] and info["key_management_enabled"]
    assert vault.read() == first
    assert call(client, "provider", settings, key=request) == info
    call(client, "provider", dict(settings, api_key=second), 409, key=request)
    assert vault.read() == first
    call(client, "provider", dict(settings, api_key=second))
    assert vault.read() == second
    evidence = "\n".join(db.iterdump()) + str(info) + client.get(ROOT).text
    for value in (first, second):
        assert value not in evidence
        for file in tmp_path.rglob("*"):
            if file.is_file() and file.suffix in {".log", ".dpapi", ".jsonl"}:
                assert value.encode() not in file.read_bytes()
    assert not call(client, "provider", dict(action="remove"))["deepseek_available"]
    assert not vault.configured()
    assert (
        db.execute(
            "SELECT COUNT(*) FROM core_audit_event WHERE action LIKE 'dt.creator.provider.%'"
        ).fetchone()[0]
        == 3
    )
