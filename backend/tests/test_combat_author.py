"""Exercise language boundaries for optional fictional 3D score games."""

import json

import pytest

from aimi.dt.creator import combat_author as author
from aimi.dt.creator import language
from aimi.dt.creator.schema import COMBAT_SCENES

READY = (
    "Create a fictional Army readiness drill at two training depots with two teams, four trucks "
    "and limited supplies. Hand over winter kits within 60 minutes. Snow delays inspection by 10 minutes."
)
GAME = (
    "Add a 72-second 3D combat game in a snowy valley at dusk. Blue has two tanks and a rover. "
    "Red has a tank and two rovers. Award 3 points for each active Blue tank."
)


def test_game_input_does_not_change_the_readiness_schedule():
    text = f"{READY} {GAME}"
    assert author.readiness_text(text) == READY
    assert set(author._SETTINGS) == set(COMBAT_SCENES)
    assert author.constraints(text) == (
        "Land",
        dict(
            setting="snow",
            light="Dusk",
            seconds=72,
            blue=["tank", "tank", "rover"],
            red=["tank", "rover", "rover"],
            key="tank",
            bonus=3,
        ),
    )


def test_incompatible_and_unsupported_game_requests_are_rejected_before_inference(monkeypatch):
    monkeypatch.setattr(language, "availability", lambda: (True, language.LOCAL))
    monkeypatch.setattr(language, "_local", lambda *args: pytest.fail("Unexpected inference"))
    for invalid in [
        "Blue has two tanks. Red has two frigates.",
        "Blue has four carriers.",
        "Blue has a tank and two helicopters.",
        "Blue has 6 jets.",
        "Red has a patrol.",
        "Blue has three tanks. Award 5 points per Blue helicopter.",
        "Blue has two frigates. Blue has three cutters.",
        "Add a 120-second combat game.",
        "Award 99 points.",
        "Add a commercial hotel.",
    ]:
        with pytest.raises(ValueError):
            language.generate(READY + " Add combat. " + invalid, include_combat=True)


@pytest.mark.parametrize(
    ("description", "domain", "board", "team"),
    [
        ("Sea combat at a reef. Blue has two patrol boats.", "Sea", "reef", ["cutter", "cutter"]),
        (
            "Air combat over a canyon. Blue has a fighter and an interceptor.",
            "Air",
            "canyon",
            ["fighter", "interceptor"],
        ),
        (
            "Battle at the bridge. Blue has two foot patrols and a rover.",
            "Land",
            "town",
            ["patrol", "patrol", "rover"],
        ),
        ("Army combat. Blue uses two tanks and a helicopter.", "Land", None, ["tank", "tank", "helicopter"]),
    ],
)
def test_team_and_board_vocabulary(description, domain, board, team):
    area, rules = author.constraints(description)
    assert (area, rules.get("setting"), rules["blue"]) == (domain, board, team)


def test_game_follows_request_and_respects_explicit_exclusions():
    assert author.wants_game("Create a fictional tank battle in a snowy valley at dusk")
    assert author.wants_game("Create a fictional Navy war game")
    assert author.wants_game("An Air Force dogfight")
    assert not author.wants_game("Army handover readiness")
    for exclusion in ["without a battle", "no 3D combat", "skip the war game", "non-combat"]:
        assert not author.wants_game(f"Army drill {exclusion}.", flag=True)


def test_explicit_weather_and_light_do_not_disagree_with_generated_fields():
    assert language._explicit_weather(author.readiness_text(READY + " " + GAME)) == "Snow"
    assert language._explicit_weather("An Army exercise. " + GAME) is None
    assert language._explicit_weather("Wind slows the drill. Snow delays the handover.") is None
    root = language._grammar(["weather"], {"weather": "Snow"}).splitlines()[0]
    assert language._literal("Snow") in root
    assert author._consistent_chapter("Arrival Early Morning", "Dusk") == "Arrival"
    assert author._consistent_chapter("Morning Light", "Day") == "Morning Light"
    assert author._consistent_chapter("Crossing At Night", "Night") == "Crossing At Night"


def test_local_grammar_keeps_four_chapter_initials_distinct_for_each_attempt():
    for retry in (False, True):
        grammar = author._grammar("Land", {}, retry=retry)
        initials = [
            rule.split("[")[1].split("]")[0] for rule in grammar.splitlines() if rule.startswith("phase-")
        ]
        assert len(initials) == 4
        assert sorted("".join(initials)) == list("ABCDEFGHIJKLMNOPQRSTUVWXYZ")


def test_local_chapter_cleanup_retains_the_selected_noun_and_never_merges_distinct_stages():
    raw = ["Daytimefight Outlook", "Bluevsredair Challenge", "Mountainscav Crossing", "Finalsquad Finale"]
    assert [author._consistent_chapter(t, "Day") for t in raw] == [
        "Outlook",
        "Challenge",
        "Crossing",
        "Finale",
    ]
    assert author._consistent_chapter("Valley Entry", "Dusk") == "Valley Entry"
    assert author._consistent_chapter("Final Finale", "Day") == "Finale"
    nouns = [n for group in author._PHASE_NOUNS for n in group]
    assert len(set(nouns)) == len(nouns)


def test_output_cannot_install_orders_results_or_override_user_limits(monkeypatch):
    domain, fixed = author.constraints(GAME)
    game = dict(fixed, name="Winter Cup", chapters=["Opening", "Snow", "The pass", "Finish"])
    game.pop("key")
    for change in [
        {"scores": [100, 0]},
        {"light": "Day"},
        {"name": "Commercial shipping"},
        {"chapters": ["Repeat"] * 4},
        {"setting": "runway"},
        {"seconds": 87},
    ]:
        monkeypatch.setattr(language, "_deepseek", lambda *_: json.dumps(game | change))
        with pytest.raises(ValueError):
            author.create(GAME, (domain, fixed), None, False)
    result = game.copy()
    result.update(zip(author._PHASES, result.pop("chapters"), strict=True))
    monkeypatch.setattr(language, "_constrained_json", lambda *_: json.dumps(result))
    verified = author.create(GAME, (domain, fixed), None, True)
    assert verified.model_dump() == (game | {"key": "tank"})
    with pytest.raises(ValueError):
        author.create(GAME, (domain, fixed), verified, True)
