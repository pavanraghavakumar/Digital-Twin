"""Preflight an immutable staging plan, then insert it in the importer's transaction."""

import json
import sqlite3
from dataclasses import dataclass
from pathlib import Path

from .contracts import Identity
from .validation import AssetError, unique, validate_package


@dataclass(frozen=True, slots=True)
class PreparedFragment:
    manifest_json: str
    scene: tuple[str, ...]
    assets: tuple[tuple[str, ...], ...]
    placements: tuple[tuple[str | None, ...], ...]
    tracks: tuple[tuple[str, ...], ...]


def prepare_fragment(root: Path, expected: Identity) -> PreparedFragment:
    """Read source files and reproduce GLBs before the importer takes its write lock."""
    package = validate_package(root, expected=expected)
    manifest = package.manifest
    scene_id = f"{manifest.package}:{manifest.revision}:{manifest.scene_id}"
    layers = package.scene.model_dump_json(exclude={"actors", "tracks"})
    assets = []
    for model in package.families.values():
        main = model.levels["proxy" if model.proxy_only else "medium"]
        assets.append(
            (
                manifest.package,
                model.model_key,
                model.family,
                main.path,
                main.sha256,
                model.owner,
                model.usage_rights,
                model.approval,
                model.model_dump_json(exclude={"clips"}),
                json.dumps(model.clips),
                model.fallback_label,
            )
        )
    return PreparedFragment(
        manifest_json=manifest.model_dump_json(),
        scene=(scene_id, manifest.package, manifest.scene_id, manifest.revision, manifest.domain, layers),
        assets=tuple(assets),
        placements=tuple(
            (
                scene_id,
                manifest.package,
                actor.actor_key,
                actor.model_key,
                actor.exercise_ref,
                actor.parent,
                actor.basis,
                actor.model_dump_json(),
            )
            for actor in package.scene.actors
        ),
        tracks=tuple(
            (scene_id, t.actor_key, f"{t.revision}:{t.basis}", t.model_dump_json())
            for t in package.scene.tracks
        ),
    )


def stage_fragment(connection: sqlite3.Connection, prepared: PreparedFragment) -> str:
    """Insert into an exactly pinned dt_package. The importer owns rollback and publication."""
    if not connection.in_transaction:
        raise AssetError("Importer transaction required")
    manifest = json.loads(prepared.manifest_json)
    row = connection.execute(
        "SELECT code,package_version,manifest_json FROM dt_package WHERE id=?", (manifest["package"],)
    ).fetchone()
    if (
        not row
        or tuple(row[:2]) != (manifest["exercise"], manifest["revision"])
        or json.loads(row[2], object_pairs_hook=unique) != manifest
    ):
        raise AssetError("Missing or mismatched package, revision or pinned manifest")
    connection.execute(
        """INSERT INTO dt_scene(id,package_id,scene_code,revision,domain,layers_json)
           VALUES (?,?,?,?,?,?)""",
        prepared.scene,
    )
    connection.executemany(
        """INSERT INTO dt_asset(package_id,model_key,family,local_path,digest,owner,
           usage_rights,approval,variants_json,clips_json,fallback_label)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
        prepared.assets,
    )
    connection.executemany(
        """INSERT INTO dt_placement(scene_id,package_id,actor_key,model_key,
           exercise_ref,parent_key,basis,transform_json) VALUES(?,?,?,?,?,?,?,?)""",
        prepared.placements,
    )
    connection.executemany(
        """INSERT INTO dt_track(scene_id,actor_key,track_revision,states_json)
           VALUES(?,?,?,?)""",
        prepared.tracks,
    )
    return prepared.scene[0]
