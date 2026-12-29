"""Test section selection with known draft data, without calling a model or provider."""

import pytest
from pydantic import ValidationError
from test_creator_routes import draft

from aimi.dt.creator import language
from aimi.dt.creator.schema import Draft

FIELDS = list(language._FIELDS)
LIMITS = language._constraints(
    "Army equipment readiness at two workshops with three teams, two vehicles and limited supplies. "
    "Complete handover within 75 minutes. Rain delays inspection by 10 minutes."
)


def test_repair_only_replaces_invalid_sections_and_preserves_exact_constraints():
    original = draft()
    partial = original | {"places": ["Two Workshops", "Three Teams"], "instructions": "Review the."}
    del partial["weather"]
    retained = language._local_parts(partial, FIELDS, LIMITS)
    pending = language._repair_fields(FIELDS, retained, 1, 27)
    assert pending == ["places", "weather", "instructions"]
    assert retained == {k: v for k, v in original.items() if k not in pending}
    with pytest.raises(ValidationError):
        Draft.model_validate(retained)

    # The retry grammar cannot change a quantity or resubmit another section.
    rule = language._grammar(pending, LIMITS).splitlines()[0]
    assert language._literal("teams") not in rule and rule.count("name") == LIMITS["places"]
    with pytest.raises(ValueError):
        language._local_parts(original, pending, LIMITS)
    retained.update(language._local_parts({k: original[k] for k in pending}, pending, LIMITS))
    assert language._repair_fields(FIELDS, retained, 2, 49) == []
    result = Draft.model_validate(retained)
    language._check_generated(result, FIELDS, LIMITS)
    assert result.model_dump() == original


def test_a_clipped_event_retries_the_group_without_rerolling_good_actions():
    data = draft()
    data.update(zip(language._ACTIVITIES, data.pop("activities"), strict=True))
    del data["events"]
    data.update(weather_update="Fog arrives.", resource_update="Supplies are.", access_update="Gate opens.")
    retained = language._local_parts(data, FIELDS, LIMITS)
    assert retained["activities"] == draft()["activities"]
    assert language._repair_fields(FIELDS, retained, 1, 25) == ["events"]
    with pytest.raises(ValueError):
        language._local_parts({"weather_update": "Fog arrives."}, ["events"], LIMITS)
    with pytest.raises(ValueError):
        language._local_parts({"events": draft()["events"], **data}, FIELDS, LIMITS)


@pytest.mark.parametrize(
    "key,value",
    [
        ("teams", "3"),
        ("vehicles", True),
        ("supplies", "ample"),
        ("delay_minutes", 11),
        ("places", ["Workshop 1", "Workshop 1"]),
        ("places", ["Only site"]),
        ("title", "Civilian school"),
        ("description", "Prepare medical stores."),
        ("objective", "Inspect a commercial fair."),
        ("weather", "https://example.invalid"),
        ("events", ["Road closed", "Road closed"]),
        ("activities", ["One", "Two"]),
        ("instructions", "Write plain English JSON."),
    ],
)
def test_rejected_fields_cannot_be_reused_by_a_later_pass(key, value):
    source = draft()
    retained = language._local_parts(source | {key: value}, FIELDS, LIMITS)
    assert key not in retained
    assert language._repair_fields(FIELDS, retained, 1, 7) == [key]
    assert language._local_parts({key: value}, [key], LIMITS) == {}
    assert retained | {key: source[key]} == source


def test_last_repair_requires_a_short_list_and_enough_time_for_one_more_call():
    valid = draft()
    del valid["weather"]
    deadline = language._INFERENCE_SECONDS
    assert language._repair_fields(FIELDS, valid, 2, deadline - 1) == ["weather"]
    assert language._repair_fields(FIELDS, valid, 2, deadline) == []
    assert language._repair_fields(FIELDS, {"title": valid["title"]}, 2, 20) == []
    assert language._repair_fields(["title"], {}, 1, 20) == ["title"]
    assert language._repair_fields(["title"], {}, 2, 20) == []


def test_blank_completion_retries_the_same_prompt_and_seed_inside_one_budget(monkeypatch, tmp_path):
    calls = []

    def run(args, **opts):
        calls.append((args, opts))
        data = b" [end of text]\n" if len(calls) == 1 else b'{"places":["Apex","Bluff"]} [end of text]'
        return language.subprocess.CompletedProcess(args, 0, data)

    monkeypatch.setattr(language.subprocess, "run", run)
    source = ["model", "-b", "128", "-ub", "128", "--seed", "19", "-f", "request.txt"]
    assert language._complete(source, tmp_path) == '{"places":["Apex","Bluff"]}'
    first, second = calls
    assert first[0] == source
    assert second[0] == ["model", "-b", "120", "-ub", "120", *source[5:]]
    assert first[1]["stderr"] == language.subprocess.DEVNULL
    assert 0 < second[1]["timeout"] <= first[1]["timeout"] <= language._INFERENCE_SECONDS


@pytest.mark.parametrize(("exit_status", "tries"), [(0, 2), (1, 1)])
def test_model_errors_do_not_return_an_empty_draft(monkeypatch, tmp_path, exit_status, tries):
    calls = []

    def run(args, **opts):
        calls.append(args)
        return language.subprocess.CompletedProcess(args, exit_status, b"")

    monkeypatch.setattr(language.subprocess, "run", run)
    with pytest.raises(ValueError, match="model"):
        language._complete(["model", "-b", "128", "-ub", "128"], tmp_path)
    assert len(calls) == tries


def test_counted_site_names_match_the_brief_without_repeating_or_copying_quantities():
    assert language._site_type("Two training depots") == "Depot"
    assert language._site_type("A pier and two airbases") == ""
    for count in range(1, 9):
        grammar = language._grammar(["places"], {"places": count}, site_type="Depot")
        names = [line for line in grammar.splitlines() if line.startswith("place-name-")]
        assert len(names) == count
        for word in language._CALL_SIGNS:
            assert sum(language._literal(word + " Depot") in rule for rule in names) == 1


def test_local_prose_keeps_the_title_and_retries_bad_measurements_and_truncated_instructions():
    result = language._local_parts(
        {
            "title": "Create a fictional Army readiness drill",
            "events": ["Snow slows service.", "Supplies have been reduced by 10 minutes due to the delay."],
            "instructions": "Check the vehicles for a7. Compare access for the 8.",
        },
        ["title", "events", "instructions"],
        {},
    )
    assert result == {"title": "Army readiness drill"}
    language._check_field("events", ["Supplies have been delayed by 10 minutes."], {})
