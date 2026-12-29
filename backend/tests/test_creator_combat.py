"""Optional, scoped game metadata must never alter readiness results or grant access."""

from uuid import uuid4

import pytest
from pydantic import ValidationError
from test_admin_support import grant, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_creator_package import CODE
from test_creator_package import draft as readiness
from test_creator_routes import SCOPE, call, draft

from aimi.dt.creator import language
from aimi.dt.creator.package import compile_package
from aimi.dt.creator.routes import GenerateDraft
from aimi.dt.creator.schema import COMBAT_SCENES, CombatBrief, Draft, StoredBrief
from aimi.dt.packages import unpack


def practice(**changes):
    return (
        dict(
            name="Snowfield cup",
            setting="snow",
            light="Dusk",
            seconds=72,
            chapters=["Gate opens", "The race", "Fog descends", "Last lap"],
            blue=["tank", "rover", "transport"],
            red=["patrol", "helicopter", "tank"],
            key="rover",
            bonus=3,
        )
        | changes
    )


@pytest.mark.parametrize(
    "change",
    [
        dict(name="Public school"),
        dict(name="ab"),
        dict(name="x" * 61),
        dict(chapters=["Start", "START ", "Finish", "Score"]),
        dict(chapters=["Start", "Round", "End"]),
        dict(chapters=["Start", "Round", "Live fire", "Finish"]),
        dict(chapters=["Start", "Round", "https://example.invalid", "Finish"]),
        dict(chapters=["Start", "Round", "x" * 43, "Finish"]),
        dict(setting="../arbitrary"),
        dict(light="unknown"),
        dict(seconds=59),
        dict(seconds=97),
        dict(seconds="72"),
        dict(bonus=0),
        dict(bonus=7),
        dict(bonus=True),
        dict(blue=["rover"]),
        dict(blue=["rover"] * 6),
        dict(red=["helicopter", "helicopter", "tank"]),
        dict(red=["helicopter", "transport"]),
        dict(red=["transport", "transport", "rover"]),
        dict(red=["tank", "frigate"]),
        dict(red=["tank", "unknown"]),
        dict(key="patrol"),
        dict(winner="Blue"),
        dict(model_url="path"),
    ],
)
def test_only_bounded_fictional_game_inputs_are_accepted(change):
    for model in (Draft, StoredBrief):
        with pytest.raises(ValidationError):
            model.model_validate(dict(draft(), combat=practice(**change)))


@pytest.mark.parametrize("setting,domain", COMBAT_SCENES.items())
def test_each_setting_accepts_compatible_models_including_boundary_lengths(setting, domain):
    kinds = {
        "Land": ["patrol", "transport", "rover", "tank", "helicopter"],
        "Sea": ["cutter", "carrier", "frigate", "cutter", "helicopter"],
        "Air": ["fighter", "bomber", "interceptor", "fighter", "helicopter"],
    }[domain]
    game = practice(setting=setting, blue=kinds, red=kinds[:2], key=kinds[1], bonus=6, seconds=96)
    assert CombatBrief.model_validate(game).model_dump() == game


def test_legacy_package_bytes_and_readiness_inputs_are_independent_of_the_game():
    original = unpack(compile_package(readiness(), CODE))
    # The approved 1.2.0 fixture digest before optional games were introduced.
    assert original.checksum == "25b88191f42c5baa403d1e5d413eeca9bd6b40baf803d0d542de396ebbc6ca1d"
    assert unpack(compile_package(readiness(combat=None), CODE)).checksum == original.checksum
    assert "combat" not in original.content["exercise"]["creator"]
    assert "include_combat" not in GenerateDraft(description="Army handover").model_dump()
    new = unpack(compile_package(readiness(combat=practice()), CODE))
    assert new.checksum != original.checksum
    assert new.content["exercise"]["creator"].pop("combat") == practice()
    assert new.content == original.content


def test_generation_options_are_scoped_and_idempotent(runtime, monkeypatch):
    client, *_ = runtime
    calls = []

    # Exercise the route boundary independently of the model runtime.
    def adapter(description, current, section, **kwargs):
        calls.append((section, kwargs))
        return Draft.model_validate(dict(draft(), title="Revised brief", combat=practice()))

    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(language, "generate", adapter)
    body = dict(description="Army handover practice", include_combat=True)
    call(client, "generate", dict(body, include_combat=1), 422)
    call(client, "generate", dict(body, section="combat"), 422)
    key = str(uuid4())
    result = call(client, "generate", body, key=key)
    assert result["draft"]["combat"] == practice()
    assert call(client, "generate", body, key=key) == result
    call(client, "generate", dict(body, include_combat=False), 409, key=key)
    assert calls == [("all", dict(external_consent=False, include_combat=True))]
    automatic = call(
        client, "generate", {"description": "Create a fictional tank battle in a snowy valley at dusk."}
    )
    assert automatic["draft"]["combat"] == practice()
    assert calls[-1] == ("all", dict(external_consent=False, include_combat=True))
    regenerated = call(client, "generate", dict(body, current=draft(), section="combat"))
    assert regenerated["draft"] == dict(draft(), combat=practice())
    old = dict(draft(), combat=practice(bonus=6))
    revised = call(client, "generate", dict(body, current=old, section="title"))
    assert revised["draft"] == dict(old, title="Revised brief")


def test_game_only_regeneration_skips_the_readiness_model(runtime, monkeypatch):
    from aimi.dt.creator import combat_author

    client, *_ = runtime
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(language, "_local", lambda *_: pytest.fail("Unexpected readiness regeneration"))
    generated = CombatBrief.model_validate(practice(name="Frost relay"))
    monkeypatch.setattr(combat_author, "create", lambda *args, **kwargs: generated)
    body = dict(
        description="Fictional Army training with a land combat game in a snowy valley.",
        current=dict(draft(), combat=practice()),
        section="combat",
        include_combat=True,
    )
    result = call(client, "generate", body)
    assert result["draft"] == dict(draft(), combat=generated.model_dump())


def test_game_requires_review_is_assignment_scoped_and_rejects_modified_evidence(runtime, tmp_path):
    client, db, _, other_generation = runtime
    db.execute(
        "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES(?,'EX-B',7)",
        (other_generation,),
    )
    grant(db, "none", "DT_REVIEWER", "scope")
    inputs = dict(SCOPE, draft=dict(draft(), combat=practice()))
    client.cookies.set("aimi_session", "author")
    call(client, "validate", inputs, 403)
    client.cookies.set("aimi_session", "admin")
    call(client, "validate", dict(SCOPE, draft=dict(draft(), combat=practice(bonus=0))), 422)
    preview = call(client, "validate", inputs)
    body = dict(inputs, code=preview["code"], token=preview["token"], confirmed=True)
    for changed in [draft(), dict(draft(), combat=practice(bonus=2))]:
        assert call(client, "save", dict(body, draft=changed), 409)["code"] == "PREVIEW_CHANGED"
    key = str(uuid4())
    saved = call(client, "save", body, key=key)
    assert call(client, "save", body, key=key) == saved
    assert (
        db.execute("SELECT COUNT(*) FROM core_audit_event WHERE action='dt.creator.published'").fetchone()[0]
        == 1
    )
    assert not db.execute("PRAGMA foreign_key_check").fetchall()
    directory = "/api/v1/dt/exercises"
    journey = f"{directory}/{saved['id']}/journey"
    assert "combat" not in client.get("/api/v1/admin/exercises").text
    grant(db, "audit", "DT_VIEWER", "scope")
    client.cookies.set("aimi_session", "audit")
    assert all(row["id"] != saved["id"] for row in client.get(directory).json()["items"])
    assert client.get(journey).status_code in (403, 404)
    token(db, "author", "new-planner")
    client.cookies.set("aimi_session", "new-planner")

    def assigned():
        rows = client.get(directory).json()["items"]
        return next(row for row in rows if row["id"] == saved["id"])

    assert assigned()["brief"] == client.get(journey).json()["brief"] == inputs["draft"]
    path = tmp_path / "content" / ("p-" + preview["sha256"]) / "exercise.json"
    path.write_bytes(path.read_bytes().replace(b"Snowfield cup", b"Unauthorised change"))
    for result in (assigned(), client.get(journey).json()):
        assert result["brief"] is None and result["brief_unavailable"]
