import json
import shutil
from pathlib import Path

import pytest

from aimi.core.prototypes import estimate, feasibility, inspect_package


def test_no_unlicensed_substitution_and_new_art_reestimation(tmp_path):
    src = Path(__file__).resolve().parents[2] / "fixtures/prototypes"
    shutil.copytree(src, tmp_path / "scene")
    scene = tmp_path / "scene"
    meta = inspect_package(scene)
    with pytest.raises(ValueError, match="Production rights"):
        inspect_package(scene, release=True)
    del meta["families"][0]["license"]
    (scene / "register.json").write_text(json.dumps(meta))
    with pytest.raises(ValueError, match="licence"):
        inspect_package(scene)
    assert estimate({}, rights_failure=True)["reestimate"]
    assert estimate({}, new_artwork=True)["reestimate"]
    assert not estimate({"art": 90})["reestimate"]
    assert estimate({"art": 90.01})["over"] == ["art"]


def test_phase_review_never_infers_signoff_from_fresh_schema():
    result = feasibility(
        clean_build=True,
        restore=False,
        migrated_restart=False,
        hardware=True,
        graphics_review=True,
        owner_signoff=False,
        essential_only=True,
    )
    assert result["decision"] == "hold"
    assert set(result["missing"]) == {"archive restore", "migrated restart", "owner approval"}
    assert result["designation"] == "Core preview" and "Advanced scope" in result["remaining"]


def test_graphics_budget_rejects_excess_and_accepts_reduced_detail(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "tools"))
    from graphics import checks

    row = dict(
        level="Medium",
        triangles=600000,
        draw_calls=350,
        max_texture_edge=2048,
        buffer_bytes=511 * 2**20,
        target_bytes=2**20,
        people=16,
        other_movers=12,
        family_triangles={"person": 18000, "tracked": 45000, "building": 100, "aircraft": 3000, "ship": 3000},
    )
    assert all(checks(row).values())
    for field, result in (
        ("triangles", "triangles"),
        ("draw_calls", "draw_calls"),
        ("max_texture_edge", "texture_edge"),
        ("target_bytes", "estimated_bytes"),
        ("people", "movers"),
        ("other_movers", "movers"),
    ):
        assert not checks({**row, field: row[field] + 1})[result]
    for family in ("person", "tracked"):
        row["family_triangles"][family] += 1
        assert not checks(row)["family_sizes"]
        row["family_triangles"][family] -= 1
    assert all(checks(row).values())


@pytest.mark.parametrize("days", [True, float("nan"), float("inf"), -1])
def test_invalid_effort_cannot_clear_the_cost_gate(days):
    with pytest.raises(ValueError):
        estimate({"qa": days})


@pytest.mark.parametrize(
    "property_name,value", [("placements", True), ("owner", "  "), ("motion", []), ("fallback", 42)]
)
def test_bad_family_record_does_not_count_as_evidence(tmp_path, property_name, value):
    scene = tmp_path / "scene"
    shutil.copytree(Path(__file__).resolve().parents[2] / "fixtures/prototypes", scene)
    meta = inspect_package(scene)
    meta["families"][-1][property_name] = value
    (scene / "register.json").write_text(json.dumps(meta))
    with pytest.raises(ValueError):
        inspect_package(scene)


def test_local_trial_does_not_imply_release_rights(tmp_path):
    scene = tmp_path / "scene"
    shutil.copytree(Path(__file__).resolve().parents[2] / "fixtures/prototypes", scene)
    meta = inspect_package(scene)
    for family in meta["families"]:
        family["release_review"] = "approved"
    (scene / "register.json").write_text(json.dumps(meta))
    with pytest.raises(ValueError, match="Production rights"):
        inspect_package(scene, release=True)
