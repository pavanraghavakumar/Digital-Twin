"""Offline prototype acceptance checks, separate from production asset approval."""

import hashlib
import json
import math
from pathlib import Path

EXPECTED = {"person": 32, "tracked": 22, "building": 1, "aircraft": 1, "ship": 1, "radar": 1, "water": 1}
BASELINE = {"backend": 67, "angular": 59, "art": 75, "animation": 75, "qa": 54}


def inspect_package(root: Path, *, release=False):
    register = root / "register.json"
    if register.is_symlink() or not register.is_file():
        raise ValueError("A local prototype register is required.")
    meta = json.loads(register.read_text(encoding="utf8"))
    if not isinstance(meta, dict) or (meta.get("origin"), meta.get("binding"), meta.get("source")) != (
        "synthetic",
        "scripted",
        "scene.mjs",
    ):
        raise ValueError("Only the isolated synthetic prototype is admitted")
    if not isinstance(meta.get("version"), str) or not meta["version"].strip():
        raise ValueError("A package version is required.")
    source = root / "scene.mjs"
    if (
        source.is_symlink()
        or not source.is_file()
        or hashlib.sha256(source.read_bytes()).hexdigest() != meta.get("digest")
    ):
        raise ValueError("Source changed. Review the artwork, regenerate the digest and remeasure.")
    rows = meta.get("families")
    if (
        not isinstance(rows, list)
        or len(rows) != len(EXPECTED)
        or any(
            not isinstance(r, dict)
            or not isinstance(r.get("id"), str)
            or type(r.get("placements")) is not int
            for r in rows
        )
        or {r["id"]: r["placements"] for r in rows} != EXPECTED
    ):
        raise ValueError("Unknown, duplicate or missing family. Re-estimate the artwork.")
    for row in rows:
        if any(
            not isinstance(row.get(k), str) or not row[k].strip() for k in ("owner", "fallback", "motion")
        ):
            raise ValueError("Family ownership, motion and accessible fallback are required")
        if row.get("license") != "original-local-trial":
            raise ValueError(f"Unapproved licence for {row['id']}. Exclude and re-estimate this family.")
        if release and (
            row.get("release_review") != "approved"
            or meta.get("review") != "approved"
            or meta.get("usage") != "release"
        ):
            raise ValueError("Production rights and visual approval remain outstanding.")
    return meta


def estimate(actual_days: dict[str, float], *, rights_failure=False, new_artwork=False):
    if set(actual_days) - BASELINE.keys() or any(
        type(x) not in (int, float) or x < 0 or (isinstance(x, float) and not math.isfinite(x))
        for x in actual_days.values()
    ):
        raise ValueError("Unknown role or invalid effort")
    over = [r for r, n in actual_days.items() if n * 100 > BASELINE[r] * 120]
    return {
        "reestimate": bool(over or rights_failure or new_artwork),
        "over": over,
        "unmeasured": sorted(BASELINE.keys() - actual_days.keys()),
    }


def feasibility(
    *,
    clean_build: bool,
    restore: bool,
    migrated_restart: bool,
    hardware: bool,
    graphics_review: bool,
    owner_signoff: bool,
    essential_only: bool,
):
    checks = {
        "clean builds": clean_build,
        "archive restore": restore,
        "migrated restart": migrated_restart,
        "hardware": hardware,
        "graphics review": graphics_review,
        "owner approval": owner_signoff,
    }
    gaps = [name for name, ok in checks.items() if ok is not True]
    return {
        "decision": "hold" if gaps else "go",
        "missing": gaps,
        "remaining": ["Advanced scope", "full integrated acceptance"] if essential_only else [],
        "designation": "Core preview" if essential_only else "phase review",
    }
