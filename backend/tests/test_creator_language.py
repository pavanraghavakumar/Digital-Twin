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
        "Three military bases, two support teams, five vehicles and limited supplies"
    ) == dict(places=3, teams=2, vehicles=5, supplies="limited")
    assert language._constraints("Remote maritime service with zero boats")["vehicles"] == 0
    assert language._constraints("Two naval teams have 90 minutes to inspect kits")["deadline_minutes"] == 90
    assert language._task_label("Inspect vehicle gauges to ensure that they") == "Inspect vehicle gauges"
    assert language._task_label("Confirm handover of ") == "Confirm handover"
    with pytest.raises(ValueError, match="deadline"):
        language._constraints("Army depot check within 480 minutes")
    with pytest.raises(ValueError, match="between"):
        language._constraints("Nine bases")
    assert language.availability() == (False, language.LOCAL)
    with pytest.raises(ValueError, match="Set up"):
        language.generate("A naval supply shortage")


def test_local_labels_preserve_quantities_without_numbered_instruction_spillover():
    assert language._task_label("Prepare 1: Check 5 pumps") == "Check 5 pumps"
    assert language._task_label("Review the safety kit inspection and handover with the a)") == (
        "Review the safety kit inspection and handover"
    )
    assert language._task_label("Inspect pumps (5 vehicles)") == "Inspect pumps (5 vehicles)"
    assert language._event_sentence("Access resumes at 09:30 .") == "Access resumes at 09:30."
    assert language._event_sentence("Rain delays checks 1: Inspect pumps") == "Rain delays checks"
    for update in ("Cloud moves to.", "Access resumes 2: Visit a civilian shelter"):
        with pytest.raises(ValueError):
            language._event_sentence(update)


def test_repeated_updates_are_not_published_as_distinct_events(monkeypatch):
    package = draft()
    with pytest.raises(ValueError, match="distinct"):
        language.Draft.model_validate(dict(package, events=["Road opens", " Road  OPENS "]))
    initial = language.Draft.model_validate(package)
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    values = dict(weather_update="Wind eases", resource_update="Road opens", access_update="Road OPENS")
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps(values))
    assert language.generate("Army workshop support", initial, "events").events == [
        "Wind eases",
        "Road opens",
    ]
    values.update(weather_update="Road opens")
    with pytest.raises(ValueError, match="incomplete or invalid"):
        language.generate("Army workshop support", initial, "events")


@pytest.mark.parametrize(
    "text",
    [
        "Open a civilian shopping centre with three teams",
        "Organise an outdoor fair with free admission",
        "Military logistics for a commercial festival",
        "Army training with live sensors",
    ],
)
def test_out_of_scope_situations_never_reach_either_provider(monkeypatch, text):
    monkeypatch.setattr(language, "_local", lambda *_: pytest.fail("Disallowed offline request"))
    monkeypatch.setattr(language, "_deepseek", lambda *_: pytest.fail("Disallowed transfer"))
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(vault, "configured", lambda: True)
    for consent in (False, True):
        with pytest.raises(ValueError, match="fictional defence|synthetic exercise"):
            language.generate(text, external_consent=consent)


def test_reject_civilian_edits_and_read_older_briefs_without_republishing(runtime, monkeypatch):
    from aimi.dt.creator.schema import StoredBrief

    client, *_ = runtime
    earlier = dict(draft(), domain="emergency", description="Flood shelter delivery")
    assert StoredBrief.model_validate(earlier).model_dump() == earlier
    for change in (
        earlier,
        dict(description="Inspect the city bus network"),
        dict(activities=["Open civilian office", "Transport kits", "Verify names"]),
        dict(events=["Supply delay", "Passenger service resumes"]),
    ):
        call(client, "validate", dict(scope_id="scope", generation="gen", draft=draft() | change), 422)
    monkeypatch.setattr(vault, "configured", lambda: True)
    monkeypatch.setattr(language, "_deepseek", lambda *_: json.dumps(dict(draft(), title="Civilian fair")))
    with pytest.raises(ValueError, match="incomplete or invalid"):
        language.generate("Army equipment readiness drill", external_consent=True)


def test_external_file_cannot_be_overwritten_or_silently_used(runtime, monkeypatch, tmp_path):
    client, *_ = runtime
    file = tmp_path / "external"
    file.write_text(secrets.token_hex(20))
    monkeypatch.setenv("AIMI_DEEPSEEK_KEY_FILE", str(file))
    monkeypatch.setattr(language, "_deepseek", lambda *_: pytest.fail("External request without consent"))
    info = client.get(ROOT).json()
    assert info["deepseek_available"] and not info["key_management_enabled"] and not info["ready"]
    request = {"description": "Support a remote naval training exercise"}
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
