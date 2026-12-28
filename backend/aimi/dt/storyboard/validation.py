"""Allow only the reviewed first-party authoring source and its complete manifest."""

import hashlib
import json
from functools import lru_cache

from aimi.core.http import Problem

from .authored import CODE, SCENE, TEAM_CODES, VERSION, VERSIONS, digest, encoded, file_bytes, reference


def reject(field):
    raise Problem(
        422,
        "INVALID_STORY",
        "The fictional package does not match the local review.",
        errors=[{"field": field, "message": "Restore the reviewed Lantern Basin version."}],
    )


def difference(expected, received, field):
    if type(expected) is not type(received):
        reject(field)
    if isinstance(expected, dict):
        for key in expected:
            if key not in received:
                reject(f"{field}.{key}")
            difference(expected[key], received[key], f"{field}.{key}")
        if len(expected) != len(received):
            reject(field)
    elif isinstance(expected, list):
        if len(expected) != len(received):
            reject(field)
        for i, (a, b) in enumerate(zip(expected, received, strict=True)):
            key = a.get("key", a.get("actor_key", a.get("at", i))) if isinstance(a, dict) else i
            difference(a, b, f"{field}[{key}]")
    elif expected != received:
        reject(field)


@lru_cache(maxsize=2)
def reviewed_manifest(version=VERSION):
    return dict(
        code=CODE,
        version=version,
        data_origin="synthetic",
        format_version="2.4",
        files={
            k: {"sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)}
            for k, raw in file_bytes(version).items()
        },
    )


def validate_lantern(scene, content=None, manifest=None):
    """Reject added channels, actor or schedule substitutions even when the archive was rehashed."""
    version = scene.get("version") if isinstance(scene, dict) else None
    if version not in VERSIONS:
        reject("scene.version")
    if manifest is not None:
        difference(reviewed_manifest(version), manifest, "manifest")
    expected_data = reference(version)
    difference(expected_data["scene"], scene, "scene")
    if content is not None:
        for name, expected in expected_data.items():
            if name != "scene":
                difference(expected, content.get(name), name)
        if content.get("updates") or set(content) - set(expected_data) - {"updates"}:
            reject("updates")
    return scene


def binding(story, version=VERSION):
    return dict(
        story=story,
        scene=SCENE,
        revision=version,
        teams=TEAM_CODES,
        opening="dawn",
        manifest=digest(reviewed_manifest(version)),
    )


def script(scene, story):
    branch = next(s for s in scene["branches"] if s["key"] == story)
    body = {k: v for k, v in scene.items() if k != "branches"}
    return encoded(dict(**body, branch=branch))


def verified_scene(db, generation):
    from ..access import missing
    from ..scenes import bytes_for

    row = db.execute(
        """SELECT p.*,s.id AS sid,s.revision FROM dt_exercise e
        JOIN dt_package p ON p.id=e.package_id JOIN dt_scene s ON s.package_id=p.id
        JOIN dt_exercise_scope x ON x.id=e.scope_id
        WHERE e.id=? AND x.code=? AND e.status='open' AND p.code=?
        AND s.scene_code=? AND s.revision=p.package_version AND s.data_origin='synthetic'""",
        (generation, CODE, CODE, SCENE),
    ).fetchone()
    if not row or row["package_version"] not in VERSIONS:
        missing()
    version = row["package_version"]
    manifest = reviewed_manifest(version)
    if row["id"] != "p-" + row["sha256"] or json.loads(row["manifest_json"]) != manifest:
        reject("manifest")
    # The authorised active snapshot must still match the inventory at presentation time.
    for name, entry in manifest["files"].items():
        raw, _ = bytes_for(db, row, name)
        if hashlib.sha256(raw).hexdigest() != entry["sha256"]:
            reject(name)
    scene = reference(version)["scene"]
    placed = db.execute(
        "SELECT actor_key,model_key,parent_key FROM dt_placement WHERE scene_id=?", (row["sid"],)
    )
    if set(map(tuple, placed)) != {(a["actor_key"], a["model_key"], a["parent"]) for a in scene["actors"]}:
        reject("placements")
    return row, scene
