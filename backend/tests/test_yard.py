"""Executable Glass Yard handoff checks and comparison against the real picture after every feed window."""

import json
from collections import Counter
from contextlib import closing
from pathlib import Path

import pytest

from aimi.core.db import connect, immediate
from aimi.dt.packages import seed_examples
from aimi.dt.picture import check_projections, get_records, ingest, scenario
from aimi.dt.picture.common import instant, iso
from aimi.dt.picture.geography import tracks
from aimi.dt.yard import at, digest, indexes, pose, validate_yard

ROOT = Path(__file__).parents[2] / "fixtures" / "EX-YARD-01"


@pytest.fixture
def yard():
    content = {f.stem: json.loads(f.read_bytes()) for f in ROOT.glob("*.json")}
    content["updates"] = [json.loads(f.read_bytes()) for f in sorted((ROOT / "updates").glob("*.json"))]
    return content


def test_pinned_legacy_yard_is_still_a_playback_only_package(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT.parents[1] / "tools"))
    from yard_build import build

    original = build(version="1.0.0")
    assert digest(original) == "3f1a1efcb2c17d9f6277812e68a49211b756c61c359fb75effc57dfcd5a83299"
    assert all(not r["in_scope"] for r in original["records"])
    assert not original["activities"] and not original["options"] and not original["objectives"]
    validate_yard(original["scene"], original)


def test_checked_inventory_and_reversible_parenting(yard):
    scene = validate_yard(yard["scene"], yard)
    actors, models = indexes(scene)
    assert len(models) == 30 and len(actors) == 53
    assert Counter(models[a["model_key"]]["category"] for a in actors.values()) == dict(
        person=14, vehicle=12, equipment=15, building=10, scenery=2
    )
    assert Counter(a["team"] for a in actors.values() if a["model_key"] == "team") == {"Alder": 3, "Birch": 3}
    assert all(
        f["approval"] == "pending" and f["usage_rights"] == "original-local-trial" for f in models.values()
    )
    assert all(set(f["levels"]) == {"near", "medium", "far", "proxy"} for f in models.values())
    assert len(set(a["exercise_ref"] for a in actors.values() if a["exercise_ref"])) == 51
    assert scene["waypoints"]["bay"] == pose(actors, models, "GY-TNK-01", 90)[:3]
    for t in (0, 7, 29, 42, 49, 50, 90, 35, 39, 4, 0, 90):
        pallet = pose(actors, models, "GY-PAL-01", t)
        crate = pose(actors, models, "GY-CRT-01", t)
        assert crate[:2] == pallet[:2] and crate[2] == pytest.approx(pallet[2] + 0.23)
        assert at(actors["GY-PAL-01"], t)["parent"] == ("GY-FRK-01" if 25 <= t < 50 else None)
        assert pose(actors, models, "GY-MED-02", t)[1] - pose(actors, models, "GY-MED-01", t)[
            1
        ] == pytest.approx(2.4)
        if t >= 50:
            assert pallet == [103, 38, 0, 0]
    for key in ("GY-DRV-01", "GY-DRV-02"):
        for t in (5, 10, 60, 65):
            assert pose(actors, models, key, t - 0.000001)[:3] == pytest.approx(
                pose(actors, models, key, t)[:3], abs=0.00001
            )
    for actor in actors.values():
        assert all(s["caption"] and s["still"] and s["source_ref"] for s in actor["states"])


@pytest.mark.parametrize(
    "change",
    [
        "remote",
        "unit",
        "rights",
        "duplicate",
        "timing",
        "seat",
        "hand",
        "gate",
        "self",
        "count",
        "readiness",
        "register",
        "plan",
        "point",
        "missing",
        "report",
        "caption",
        "angle",
        "motion",
        "attachment",
        "registration",
        "clock",
        "control",
    ],
)
def test_reject_incompatible_content_before_publication(yard, change):
    scene = yard["scene"]
    actors, models = indexes(scene)
    driver = actors["GY-DRV-01"]["states"][1]
    report = yard["reports"][0]
    if change == "remote":
        models["generator"]["source"] = "https://invalid.example/asset"
    if change == "unit":
        scene["units"] = "feet"
    if change == "rights":
        models["mechanic"]["approval"] = "approved"
    if change == "duplicate":
        scene["actors"][1]["actor_key"] = scene["actors"][0]["actor_key"]
    if change == "timing":
        driver["at"] = 1
    if change == "seat":
        driver["attachment"] = "invalid"
    if change == "hand":
        model = models["mechanic"]
        del model["anchors"]["hand_left"]
        model.pop("sha256")
        model["sha256"] = digest(model)
    if change == "gate":
        actors["GY-GATE-01"]["states"][1]["clip"] = "waiting"
    if change == "self":
        driver.update(parent="GY-DRV-01", attachment="hip")
    if change == "count":
        scene["actors"].pop()
    if change == "readiness":
        yard["records"][0]["in_scope"] = True
    if change == "register":
        yard["records"].pop()
    if change == "plan":
        yard["options"][0]["plan"][0]["duration_min"] += 1
    if change == "point":
        report["position"]["x_m"] += 1
    if change == "missing":
        yard["updates"][0]["reports"].pop()
    if change == "report":
        report["external_ref"] = "other"
    if change == "caption":
        yard["reports"][1]["values"]["status_note"] = "Unrelated update"
    if change == "angle":
        report["position"]["orientation"]["pitch"] = 10
    if change == "motion":
        report["position"]["motion_state"] = "moving"
    if change == "attachment":
        driver["start"][0] += 2
    if change == "registration":
        yard["records"][0]["record_type"] = "crate"
    if change == "clock":
        yard["updates"][0]["effective_xt"] = scene["start_xt"]
    if change == "control":
        scene["controls"].pop()
    with pytest.raises(ValueError):
        validate_yard(scene, yard)


def test_dr12_t1_real_install_movers_and_independent_readiness(tmp_path):
    path = tmp_path / "yard.db"
    examples = seed_examples(path)
    g = next(r["generation"] for r in examples if r["code"] == "EX-YARD-01")
    other = next(r["generation"] for r in examples if r["code"] == "EX-NORTH-01")
    with closing(connect(path)) as db:
        north_before = [tuple(r) for r in db.execute("SELECT * FROM dt_entity WHERE exercise_id=?", (other,))]
        assert (
            db.execute(
                "SELECT count(*) FROM dt_entity WHERE exercise_id=? AND in_scope=1", (other,)
            ).fetchone()[0]
            == 10
        )
        assert [
            r[0]
            for r in db.execute("SELECT exercise_ref FROM dt_entity WHERE exercise_id=? AND in_scope=1", (g,))
        ] == ["GY-REGISTER"]
        assert db.execute("SELECT count(*) FROM dt_placement").fetchone()[0] == 53
        assert db.execute("SELECT count(*) FROM dt_asset").fetchone()[0] == 30
        start = instant("2026-01-01T09:00:00Z")
        previous = start
        for i in range(1, 31):
            end = start + i * 90000

            def advance(c, previous=previous, end=end):
                rows = scenario(c, g, previous, end)
                c.execute("UPDATE dt_exercise SET clock_xt=? WHERE id=?", (end, g))
                if rows:
                    ingest(c, g, rows, actor="demo-package-installer", now=end, receipt_xt=end)

            immediate(db, advance)
            previous = end
            points = tracks(db, g, "yard-scene", end, iso(start), iso(end))
            assert len(points) == (1 + (end - start) // 150000) * 51
            picture = {r["exercise_ref"]: r for r in get_records(db, g, end)}
            for key in ("GY-TNK-01", "GY-CAR-01"):
                fix = next(p for p in reversed(points) if p["exercise_ref"] == key)
                current = picture[key]["position"]
                assert all(
                    fix[k] == current[k]
                    for k in (
                        "x_m",
                        "y_m",
                        "z_m",
                        "observed_xt",
                        "received_xt",
                        "report_id",
                        "source",
                        "orientation",
                        "motion_state",
                    )
                )
        assert len(tracks(db, g, "yard-scene", end, iso(start), iso(end), iso(start))) == 51
        assert db.execute("SELECT count(*) FROM dt_report WHERE exercise_id=?", (g,)).fetchone()[0] == 1938
        assert check_projections(db, g) == []
        assert north_before == [
            tuple(r) for r in db.execute("SELECT * FROM dt_entity WHERE exercise_id=?", (other,))
        ]
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_dr11_t1_corrupt_import_rejected_and_verified_scene_round_trip(tmp_path):
    from shutil import copytree
    from uuid import uuid4

    from aimi.core.archives.service import ArchiveStore
    from aimi.core.http import Problem
    from aimi.core.permissions import migrate
    from aimi.core.recovery.activation import restore
    from aimi.dt.packages import build_package, unpack
    from aimi.dt.scenes import asset

    path = tmp_path / "yard.db"
    installed = seed_examples(path)
    yard = next(r for r in installed if r["code"] == "EX-YARD-01")
    xid = yard["id"]
    g = yard["generation"]
    with closing(connect(path)) as db:
        migrate(db)
        db.executescript("""
           INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
           VALUES('admin','admin','Admin','!',0,0);
           INSERT INTO core_role_assignment(id,user_id,role_code,granted_at)
           VALUES('yard-admin','admin','PLATFORM_ADMIN',0);
        """)
        original = asset(db, g, "yard-scene", "1.1.0")
        broken = tmp_path / "altered"
        copytree(ROOT, broken)
        edited = json.loads(original.body)
        edited["families"][0]["parts"][0]["size"][0] += 1
        (broken / "scene.json").write_text(json.dumps(edited), encoding="utf8")
        with pytest.raises(Problem) as err:
            unpack(build_package(broken))
        assert err.value.status == 422
        assert asset(db, g, "yard-scene", "1.1.0").body == original.body
        store = ArchiveStore(path, "admin")
        archive = store.create(xid)["id"]
        assert store.verify(archive)["verified_at"] > 0
        result = restore(store, archive, str(uuid4()), {xid: g})
        new_generation = result["generations"][xid]
        assert new_generation != g
        restored = asset(db, new_generation, "yard-scene", "1.1.0")
        assert original.body == restored.body and original.headers["ETag"] == restored.headers["ETag"]
        validate_yard(json.loads(restored.body))
        assert (
            db.execute(
                """SELECT COUNT(*) FROM dt_placement p
          JOIN dt_scene s ON s.id=p.scene_id
          JOIN dt_exercise e ON s.package_id=e.package_id
          JOIN dt_entity r ON r.exercise_id=e.id AND r.exercise_ref=p.exercise_ref WHERE e.id=?""",
                (new_generation,),
            ).fetchone()[0]
            == 51
        )
        assert check_projections(db, new_generation) == []
