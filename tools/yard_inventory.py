"""Produce the reviewable catalogue from the same checked scene that is shipped offline."""

import hashlib
import json
from pathlib import Path

from yard_build import ROOT, indexes, validate_yard


def inventory():
    raw = (ROOT / "scene.json").read_bytes()
    scene = validate_yard(json.loads(raw))
    actors, models = indexes(scene)
    lines = [
        "# Glass Yard inventory",
        "",
        "**SYNTHETIC DATA · DEMONSTRATION** / **FICTIONAL SCENARIO**",
        "",
        f"Package {scene['exercise']} · {scene['version']} · {len(actors)} placements · {len(models)} local families.",
        f"The scene file contains {len(raw):,} bytes. Its SHA-256 digest is `{hashlib.sha256(raw).hexdigest()}`.",
        "",
        "The 3D artist role owns all local recipe families. Each is an original local trial with approval pending.",
        "The scene uses metres in east, north and up order with the origin at each ground pivot. All surfaces use local material colours and no texture maps.",
        "The first table gives bounding-box dimensions and authored primitive triangles before dynamic limbs, shadows, proxies and minimap. The browser trial measures complete rendered views separately.",
        "",
        "| Family | Placements | E × N × U (m) | Near / middle / far | Rig anchors |",
        "| --- | --- | --- | --- | --- |",
    ]
    for key, model in models.items():
        ids = ", ".join(k for k, a in actors.items() if a["model_key"] == key)
        size = " × ".join(f"{hi - lo:.3f}" for lo, hi in zip(*model["bounds"], strict=True))
        levels = " / ".join(str(model["levels"][k]["triangles"]) for k in ("near", "medium", "far"))
        lines.append(f"| {key} | {ids} | {size} | {levels} | {', '.join(model['anchors'])} |")
    lines += [
        "",
        "## Revision ledger",
        "",
        "The family digest covers the complete recipe except its own digest. Each level also carries its own digest in scene.json.",
        "Every placement includes its identity, reporting reference or decorative designation, captions, still descriptions, attachment and timing.",
        "",
        "| Family | Revision | Available actions | SHA-256 |",
        "| --- | --- | --- | --- |",
    ]
    for key, model in models.items():
        lines.append(f"| {key} | {model['revision']} | {', '.join(model['clips'])} | `{model['sha256']}` |")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    document = Path(__file__).resolve().parents[1] / "docs" / "yard-inventory.md"
    document.write_text(inventory(), encoding="utf8", newline="\n")
