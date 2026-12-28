"""A generated draft must survive real package installation, feed and solver reads."""

from itertools import combinations
from math import dist
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError
from test_admin_support import NOW
from test_admin_support import store as store

from aimi.dt.batches.routes import common_inputs, realised
from aimi.dt.creator.package import LANDSCAPE, compile_package
from aimi.dt.creator.schema import Draft
from aimi.dt.options.search import search
from aimi.dt.packages import publish, unpack
from aimi.dt.picture.baseline import capture
from aimi.dt.picture.common import iso
from aimi.dt.picture.ingest import ingest
from aimi.dt.picture_import import scenario
from aimi.dt.simulation.engine import MINUTE, simulate
from aimi.dt.simulation.inputs import prepare

CODE = "EX-AI-A1B2C3D4"


def draft(**changes):
    values = dict(
        title="Cedar support readiness",
        description="Inspect provisions at three military training sites.",
        objective="Supply the field kitchens before the shift ends.",
        domain="land",
        places=["Cedar Vale", "Blue River", "Elm Rise"],
        teams=4,
        vehicles=3,
        supplies="normal",
        weather="Rain becoming heavy",
        events=["First delivery arrived", "Rain reduces loading capacity"],
        activities=["Check routes", "Deliver supplies", "Confirm stock"],
        deadline_minutes=50,
        staff_limit=6,
        delay_minutes=40,
        instructions="Capture the verified shift. Compare both plans.",
    )
    return Draft.model_validate(values | changes)


@pytest.mark.parametrize("domain", list(LANDSCAPE))
def test_reproducible_package_with_registered_distinct_sites(domain):
    d = draft(domain=domain)
    raw = compile_package(d, CODE)
    assert raw == compile_package(Draft.model_validate_json(d.model_dump_json()), CODE)
    package = unpack(raw)
    doc = package.content
    assert package.code == CODE and doc["exercise"]["creator"] == d.model_dump()
    assert doc["areas"][0]["code"] == LANDSCAPE[domain]
    assert [t["name"] for t in doc["activities"]] == d.activities
    assert [e["name"] for e in doc["events"]] == d.events
    assert {r["shared_ref"] for r in doc["reports"]} == {r["exercise_ref"] for r in doc["records"]}
    assert len({tuple(r["position"].values()) for r in doc["records"]}) == len(doc["records"])
    assert len(doc["updates"][1]["outcomes"]) == 3
    assert all(o["binding"] == "active" for o in doc["updates"][1]["outcomes"])
    assert all(t["binding"] == f"{LANDSCAPE[domain]}-L{i}" for i, t in enumerate(doc["activities"], 1))


@pytest.mark.parametrize("domain", list(LANDSCAPE))
def test_full_roster_keeps_clear_of_registered_sites_and_feed_waypoints(domain):
    d = draft(domain=domain, places=[f"District {n}" for n in range(8)], teams=15, vehicles=40)
    doc = unpack(compile_package(d, CODE)).content

    def xy(row):
        return row["position"]["x_m"], row["position"]["y_m"]

    fixed = [xy(r) for r in doc["records"] if int(r["exercise_ref"][-2:]) <= 6]
    slots = [xy(r) for r in doc["records"] if int(r["exercise_ref"][-2:]) > 6]
    stops = [xy(r) for update in doc["updates"] for r in update["reports"] if "position" in r]
    assert len(fixed) == 6 and len(slots) == 59 and len(stops) == 6
    assert all(dist(a, b) >= 21 for a, b in combinations(slots, 2))
    assert all(dist(a, b) >= 78 for a in slots for b in fixed)
    assert all(dist(a, b) >= 62 for a in slots for b in stops)


@pytest.mark.parametrize(
    "change",
    [
        {"title": "<script>stop</script>"},
        {"places": ["A", " a "]},
        {"places": []},
        {"teams": 0},
        {"teams": True},
        {"vehicles": 41},
        {"deadline_minutes": 19},
        {"staff_limit": 21},
        {"delay_minutes": 0},
        {"domain": "external"},
        {"objective": "Army training at a shopping mall"},
        {"objective": "Navy replenishment of a cruise ship"},
        {"objective": "Army transfer for a school bus"},
        {"objective": "Air Force drill at a public hospital"},
        {"weather": "https://example.org"},
        {"description": "Open a live sensor feed"},
        {"activities": ["A", "B"]},
        {"activities": ["A", "A", "B"]},
        {"events": ["one"]},
        {"instructions": "Use STANAG input"},
        {"path": ".."},
        {"objective": "untrusted\u202ecopy"},
    ],
)
def test_untrusted_draft_never_supplies_protocols_paths_or_invalid_counts(change):
    with pytest.raises(ValidationError):
        draft(**change)


@pytest.mark.parametrize("teams,limit,peak", [(2, 10, 3), (1, 9, 2), (15, 4, 4), (15, 20, 18)])
def test_effort_follows_the_largest_usable_crew_without_changing_the_staff_ceiling(teams, limit, peak):
    d = draft(teams=teams, staff_limit=limit, deadline_minutes=60, domain="logistics")
    doc = unpack(compile_package(d, CODE)).content
    assert doc["exercise"]["version"] == "1.2.0"
    assert doc["objectives"][0]["max_concurrent_staff"] == limit
    assert max(m["staff"] for a in doc["activities"] for m in a["modes"]) == peak
    assert doc["objectives"][0]["max_staff_min"] == peak * 60


def test_edits_recompile_inputs_and_no_path_is_caller_controlled():
    d = draft()
    raw = compile_package(d, CODE)
    text = unpack(raw).content
    for field, value in [("vehicles", 0), ("teams", 1), ("supplies", "limited"), ("places", ["Tiny hamlet"])]:
        changed = unpack(compile_package(draft(**{field: value}), CODE)).content
        assert changed["activities"] != text["activities"]
    with pytest.raises(ValueError):
        compile_package(d, "EX-AI-../12345")
    with pytest.raises(ValidationError):
        compile_package(d.model_copy(update={"staff_limit": 0}), CODE)


def test_install_feed_resource_extremes_paired_projection_and_scene_bindings(store):
    db = store[0]
    db.execute("BEGIN IMMEDIATE")
    try:
        for index, settings in enumerate(
            [
                dict(domain="air", teams=1, vehicles=0, staff_limit=2, places=["Glen"], delay_minutes=1),
                dict(
                    domain="multi",
                    teams=15,
                    vehicles=40,
                    staff_limit=20,
                    places=[f"Point {n}" for n in range(8)],
                    events=[f"Update {n}" for n in range(5)],
                    supplies="limited",
                    delay_minutes=60,
                ),
                dict(domain="maritime", supplies="ample"),
            ]
        ):
            d = draft(**settings)
            pkg = unpack(compile_package(d, f"EX-AI-CASE000{index}"))
            result = publish(db, pkg, "admin", "PLATFORM_ADMIN", NOW, str(uuid4()), str(uuid4()), opened=True)
            g = result["generation"]
            scope = SimpleNamespace(generation=g, actor="admin", correlation_id="checks")
            start = db.execute("SELECT start_xt FROM dt_exercise WHERE id=?", (g,)).fetchone()[0]
            feed = scenario(db, g, start, start + 10 * MINUTE)
            assert all(event in [r["summary"] for r in feed] for event in [*d.events, d.weather])
            ingest(db, g, feed, actor=scope.actor, now=NOW, receipt_xt=start + 10 * MINUTE)
            baseline = capture(db, scope, dict(name="Verified", assumption_ids=[]), start + 10 * MINUTE, NOW)
            assert not baseline["gaps"]
            assert sum(r["record_type"] == "team" for r in baseline["records"]) == d.teams
            assert sum(r["record_type"] == "transport" for r in baseline["records"]) == d.vehicles
            options = [
                row[0]
                for row in db.execute(
                    """SELECT v.id FROM dt_option_version v
                JOIN dt_option o ON v.option_id=o.id WHERE o.exercise_id=? ORDER BY o.is_reference DESC""",
                    (g,),
                )
            ]
            objective = db.execute("SELECT id FROM dt_objective WHERE exercise_id=?", (g,)).fetchone()[0]
            case = db.execute(
                "SELECT id FROM dt_case_set WHERE exercise_id=? AND method='seeded'", (g,)
            ).fetchone()[0]
            body = dict(
                baseline_id=baseline["id"],
                objective_id=objective,
                horizon_xt=iso(start + 160 * MINUTE),
                option_version_ids=options,
                case_set_id=case,
            )
            inputs, library = prepare(db, g, body)
            assert inputs["bindings"] == {f"ACTION-{i}": f"{LANDSCAPE[d.domain]}-L{i}" for i in range(1, 4)}
            assert search(inputs, library)["options"]
            paired = common_inputs(db, g, body)
            reference, priority = paired["plans"]
            assert simulate(priority)["completion_xt"] < simulate(reference)["completion_xt"]
            sample = paired["dataset"]
            assert sample["count"] == 128 and sample["ranges"][0]["high"] == d.delay_minutes

            def outcomes():
                return [simulate(realised(reference, sample, c))["completion_xt"] for c in sample["cases"]]

            assert outcomes() == outcomes() and len(set(outcomes())) > 1
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
    finally:
        db.rollback()
