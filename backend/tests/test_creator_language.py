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

LOGISTICS = (
    "Create a fictional Army logistics readiness exercise at three supply depots with two service teams, "
    "four trucks and limited supplies. Prepare a handover of winter equipment within 60 minutes. "
    "Heavy rain delays a vehicle inspection by 10 minutes. Compare supply readiness and staffing."
)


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


def test_naval_maintenance_preserves_limited_spares_alongside_fleet_and_timing():
    limits = language._constraints(
        "Prepare a fictional Navy maintenance exercise at two naval training piers with three inspection "
        "teams, five service boats and limited spare parts. Check safety kits and hand over the equipment "
        "within 90 minutes. Rain delays the second inspection by 12 minutes."
    )
    assert limits == dict(
        places=2,
        teams=3,
        vehicles=5,
        supplies="limited",
        domain="maritime",
        deadline_minutes=90,
        delay_minutes=12,
    )
    assert "supplies" not in language._constraints("Navy crews have limited time to replenish parts.")


def test_distinct_readiness_timings_are_pinned_in_grammar_and_provider_request():
    limits = language._constraints(LOGISTICS)
    assert limits == dict(
        places=3,
        teams=2,
        vehicles=4,
        supplies="limited",
        domain="logistics",
        deadline_minutes=60,
        delay_minutes=10,
    )
    fields = ["deadline_minutes", "delay_minutes"]
    root = language._grammar(fields, limits).splitlines()[0]
    for field in fields:
        assert f'{language._literal(field)} space ":" space "{limits[field]}"' in root
    _, user = language._messages(LOGISTICS, None, "all", fields, limits)
    assert json.loads(user)["exact_constraints"] == limits


@pytest.mark.parametrize(
    ("description", "expected"),
    [
        ("A 10-minute delay before the 60-minute deadline.", dict(delay_minutes=10, deadline_minutes=60)),
        ("The crew has ten minutes of delay.", dict(delay_minutes=10)),
        ("A 15-minute inspection delay.", dict(delay_minutes=15)),
        ("Rain starts in 10 minutes. Finish within 60 minutes.", dict(deadline_minutes=60)),
        ("A delay of up to 5 minutes.", dict(delay_minutes=5)),
        ("DELAY: 1 min. Deadline: 180 mins.", dict(delay_minutes=1, deadline_minutes=180)),
        ("The truck is delayed for 60 minutes.", dict(delay_minutes=60)),
        ("Delay of 15 min for vehicles. Finish in 80 minutes.", dict(delay_minutes=15, deadline_minutes=80)),
        ("Finish within 20 minutes. Rain delays inspections.", dict(deadline_minutes=20)),
        ("Rain delays inspection. Finish within 45 minutes.", dict(deadline_minutes=45)),
        ("Trials start after 30 minutes.", {}),
    ],
)
def test_timing_cues_are_scoped_to_the_duration(description, expected):
    assert language._constraints(description) == expected


@pytest.mark.parametrize(
    "description", ["Delay of 0 min", "61-minute delay", "Rain delays checks by 90 mins", "Delay of -5 min"]
)
def test_unsupported_delay_never_reaches_a_provider(monkeypatch, description):
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(vault, "configured", lambda: True)
    monkeypatch.setattr(language, "_local", lambda *_: pytest.fail("Invalid delay sent to local model"))
    monkeypatch.setattr(language, "_deepseek", lambda *_: pytest.fail("Invalid delay sent to external model"))
    for consent in (False, True):
        with pytest.raises(ValueError, match="delay"):
            language.generate(f"Army training. {description}", external_consent=consent)


@pytest.mark.parametrize("external", [False, True])
def test_regeneration_checks_only_the_requested_timing(monkeypatch, external):
    previous = language.Draft.model_validate(dict(draft(), delay_minutes=5))
    response = {"delay_minutes": 60}
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(vault, "configured", lambda: True)
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps(response))
    monkeypatch.setattr(language, "_deepseek", lambda *_: json.dumps(response))
    with pytest.raises(ValueError, match="incomplete or invalid"):
        language.generate(LOGISTICS, previous, "delay_minutes", external_consent=external)
    response["delay_minutes"] = 10
    result = language.generate(LOGISTICS, previous, "delay_minutes", external_consent=external)
    assert result.model_dump() == previous.model_dump() | {"delay_minutes": 10}


def test_model_retries_resource_counts_instead_of_site_names(monkeypatch):
    initial = language.Draft.model_validate(draft())
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    replies = iter([["Two Naval Training Piers", "Three Inspection Teams"], ["Pier 1", "Pier 2"]])
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps({"places": next(replies)}))
    result = language.generate("Navy drill at two piers with three teams", initial, "places")
    assert result.model_dump() == initial.model_dump() | {"places": ["Pier 1", "Pier 2"]}


def test_clipped_maintenance_brief_preserves_complete_actions_and_rejects_missing_units():
    assert language._task_label("Prepare for the handover by checking safety kits and handt") == (
        "Prepare for the handover by checking safety kits"
    )
    assert language._task_label("Prepare for handover by checking tools and kits") == (
        "Prepare for handover by checking tools and kits"
    )
    objective = "Compare the weather with the handover criteria"
    assert language._objective_sentence(objective + " to ensure") == objective + "."
    assert language._objective_sentence(objective + " to ensure safety.") == objective + " to ensure safety."
    initial = language.Draft.model_validate(draft())
    initial.instructions = "Check the safety kits. Compare the weather with the 90."
    with pytest.raises(ValueError):
        language._check_generated(initial, ["instructions"], {})
    initial.instructions = "Check the safety kits. Compare completion with the 90-minute deadline."
    language._check_generated(initial, ["instructions"], {})


def test_local_labels_preserve_quantities_without_numbered_instruction_spillover():
    assert language._task_label("Prepare 1: Check 5 pumps") == "Check 5 pumps"
    assert language._task_label("Review the safety kit inspection and handover with the a)") == (
        "Review the safety kit inspection and handover"
    )
    assert language._task_label("Inspect pumps (5 vehicles)") == "Inspect pumps (5 vehicles)"
    assert language._task_label("Check 4 vehicles within 10") == "Check 4 vehicles"
    assert language._task_label("Check 4 vehicles within 10 minutes") == "Check 4 vehicles within 10 minutes"
    assert language._event_sentence("Access resumes at 09:30 .") == "Access resumes at 09:30."
    assert language._event_sentence("Rain delays checks 1: Inspect pumps") == "Rain delays checks"
    assert language._event_sentence("Fog rolls in.") == "Fog rolls in."
    for update in ("Cloud moves to.", "Supplies are fully in.", "Access resumes 2: Visit a civilian shelter"):
        with pytest.raises(ValueError):
            language._event_sentence(update)


def test_local_clipped_examples_preserve_complete_event_and_check_discarded_text():
    event = "The team must verify the number of troops and the use of resources"
    assert language._event_sentence(event + " (e.") == event + "."
    complete = "A delivery arrives (5 vehicles)."
    assert language._event_sentence(complete) == complete
    for invalid in ("The team (e.", "Supplies arrive (5 vehicles.", event + " (e.g. civilian transport"):
        with pytest.raises(ValueError):
            language._event_sentence(invalid)


def test_only_clipped_local_objectives_drop_the_secondary_clause(monkeypatch):
    primary = "To ensure the supply depots and vehicles are ready for winter conditions"
    clipped = primary + ", and to compare the number of troops and the use"
    assert len(clipped) == language._OBJECTIVE_LIMIT
    initial = language.Draft.model_validate(draft())
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    replies = iter([clipped])
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps({"objective": next(replies)}))
    result = language.generate(LOGISTICS, initial, "objective")
    assert result.model_dump() == initial.model_dump() | {"objective": primary + "."}
    for text in (primary + ", and to compare staffing", clipped.replace("the use", "trucks.")):
        assert language._objective_sentence(text) == text
    with pytest.raises(ValueError):
        language._objective_sentence(clipped.replace("troops and", "civilians,"))


def test_local_guidance_preserves_complete_infinitives_and_quantities(monkeypatch):
    initial = language.Draft.model_validate(draft())
    instructions = "Inspect 4 vehicles to ensure. Compare plans to assess staffing."
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps({"instructions": instructions}))
    updated = language.generate(LOGISTICS, initial, "instructions")
    assert updated.instructions == "Inspect 4 vehicles. Compare plans to assess staffing."


@pytest.mark.parametrize(
    "invalid",
    [
        "Trainee: Compare the plans. Do not provide results, tactics or real locations.",
        "Check available supplies and ensure that. Compare supply readiness and staffing.",
    ],
)
def test_local_retry_replaces_invalid_instructions_and_preserves_other_fields(monkeypatch, invalid):
    initial = language.Draft.model_validate(draft())
    correct = "Review supply levels. Compare staffing for both plans."
    replies = iter([invalid, correct])
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(language, "_local", lambda *_: json.dumps({"instructions": next(replies)}))
    result = language.generate(LOGISTICS, initial, "instructions")
    assert result.model_dump() == initial.model_dump() | {"instructions": correct}


def test_only_generated_prose_is_checked_for_truncation(monkeypatch):
    initial = language.Draft.model_validate(dict(draft(), instructions="Check the. Compare the tasks."))
    monkeypatch.setattr(vault, "configured", lambda: True)
    response = {"events": ["Fog rolls in.", "The supplies are fully in."]}
    monkeypatch.setattr(language, "_deepseek", lambda *_: json.dumps(response))
    with pytest.raises(ValueError, match="incomplete or invalid"):
        language.generate(LOGISTICS, initial, "events", external_consent=True)
    response["events"][1] = "The supplies arrive."
    updated = language.generate(LOGISTICS, initial, "events", external_consent=True)
    assert updated.model_dump() == initial.model_dump() | response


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
