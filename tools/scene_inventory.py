"""Reconcile local scene sources for asset review without granting any rights."""

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "docs/measurements/scene-inventory.json"
DETAILS = ("near", "medium", "far", "proxy")


def digest(value):
    body = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(body.encode()).hexdigest()


def check_family(model, story):
    key = model["model_key"]
    assert model["sha256"] == digest({k: v for k, v in model.items() if k != "sha256"}), key
    assert model["owner"] and model["usage_rights"] and model["approval"] and model["revision"], key
    assert model["source"] == "scene.json" and model["data_origin"] == "synthetic", key
    assert set(model["levels"]) == set(DETAILS), key
    for index, detail in enumerate(DETAILS):
        level = model["levels"][detail]
        parts = [p for p in model["parts"] if DETAILS.index(p["level" if story else "detail"]) >= index]
        proxy = [key, "proxy"] if story else ["named-proxy"]
        assert (parts or detail == "proxy") and level["parts"] == (len(parts) or 1), (key, detail)
        assert level["sha256"] == digest(parts or proxy), (key, detail)


def inventory(code, expected_families, expected_actors):
    path = ROOT / "fixtures" / code / "scene.json"
    content = path.read_bytes()
    scene = json.loads(content)
    story = code == "EX-LANTERN-01"
    assert scene["exercise"] == code and scene["data_origin"] == "synthetic"
    families = {f["model_key"]: f for f in scene["families"]}
    actors = {a["actor_key"]: a for a in scene["actors"]}
    assert len(families) == len(scene["families"]) == expected_families
    assert len(actors) == len(scene["actors"]) == expected_actors
    assert {a["model_key"] for a in actors.values()} == families.keys()
    for family in families.values():
        check_family(family, story)
    for actor in actors.values():
        assert actor["data_origin"] == "synthetic" and actor["states"]
        assert not actor["parent"] or actor["parent"] in actors
        if not story:
            assert actor["model_revision"] == families[actor["model_key"]]["revision"]
    states = [s for a in actors.values() for s in a["states"]]
    extension = scene.get("return_track", [])
    assert all(s["still"].strip() for s in states + extension)
    if story:
        captions = [scene["opening"], *scene["branches"]]
        assert all(c["caption"].strip() for part in captions for c in part["cues"])
        counts = {"cue_counts_opening_A_B": [len(part["cues"]) for part in captions]}
    else:
        assert all(s["source_ref"].strip() and s["caption"].strip() for s in states + extension)
        counts = {"captioned_source_states": len(states), "additional_return_states": len(extension)}
    return {
        "exercise": code,
        "name": scene["name"],
        "version": scene["version"],
        "source": path.relative_to(ROOT).as_posix(),
        "source_sha256": hashlib.sha256(content).hexdigest(),
        "families": len(families),
        "placements": len(actors),
        "base_states": len(states),
        **counts,
        "asset_owners": dict(Counter(m["owner"] for m in families.values())),
        "usage_rights": dict(Counter(m["usage_rights"] for m in families.values())),
        "approval": dict(Counter(m["approval"] for m in families.values())),
        "verified_level_digests": len(families) * len(DETAILS),
        "by_model": {
            key: {
                "revision": f["revision"],
                "sha256": f["sha256"],
                "instances": sorted(a for a, v in actors.items() if v["model_key"] == key),
            }
            for key, f in sorted(families.items())
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Regenerate the review inventory.")
    report = {
        "scope": "Static integrity only. Rights, visual fidelity and device performance require separate review.",
        "detail_keys": list(DETAILS),
        "scenes": [
            inventory("EX-LANTERN-01", 6, 13),
            inventory("EX-AIR-01", 25, 42),
            inventory("EX-PORT-01", 22, 34),
        ],
    }
    if parser.parse_args().write:
        REPORT.write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf8", newline="\n"
        )
    if json.loads(REPORT.read_bytes()) != report:
        raise SystemExit(
            "Scene sources differ from the stored inventory. Review the changes before updating it."
        )
    for scene in report["scenes"]:
        print(scene["name"], scene["placements"], "placements,", scene["approval"])


if __name__ == "__main__":
    main()
