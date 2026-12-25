"""Look up catalogue identifiers through the active exercise or a pinned same-scope run."""

import json
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Request, Response

from aimi.core.archives.files import ArchiveError
from aimi.core.http import Problem

from .access import missing, read
from .packages import file_bytes

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["geography"])
MIME = {
    ".glb": "model/gltf-binary",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".vtt": "text/vtt",
    ".json": "application/json",
    ".ktx2": "image/ktx2",
    ".wasm": "application/wasm",
}


def install_scene(db, package):
    scene = package.content["scene"]
    sid = str(uuid4())
    db.execute(
        """INSERT INTO dt_scene(id,package_id,scene_code,revision,domain,layers_json)
                  VALUES(?,?,?,?,?,?)""",
        (
            sid,
            package.identifier,
            scene["id"],
            scene["version"],
            scene["domain"],
            json.dumps(scene.get("layers", [])),
        ),
    )
    for model in scene["families"]:
        db.execute(
            """INSERT INTO dt_asset VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
            (
                package.identifier,
                model["model_key"],
                model["family"],
                "scene.json",
                package.manifest["files"]["scene.json"]["sha256"],
                model["owner"],
                model["usage_rights"],
                model["approval"],
                json.dumps(model["levels"]),
                json.dumps(model["clips"]),
                model["fallback_label"],
            ),
        )
    for actor in scene["actors"]:
        db.execute(
            "INSERT INTO dt_placement VALUES(?,?,?,?,?,?,?,?)",
            (
                sid,
                package.identifier,
                actor["actor_key"],
                actor["model_key"],
                actor.get("exercise_ref"),
                actor.get("parent"),
                actor["basis"],
                json.dumps({"pose": actor["states"][0]["start"], "attachment": actor.get("attachment")}),
            ),
        )
        db.execute(
            "INSERT INTO dt_track VALUES(?,?,?,?)",
            (sid, actor["actor_key"], scene["version"], json.dumps(actor["states"])),
        )


def pinned(db, generation, run_id=None):
    if run_id:
        row = db.execute(
            """SELECT p.* FROM dt_run r JOIN dt_package p ON p.id=r.package_id
                 JOIN dt_exercise e ON e.id=r.exercise_id AND e.package_id=r.package_id
                 JOIN dt_exercise a ON a.scope_id=e.scope_id
                 WHERE r.id=? AND a.id=?""",
            (run_id, generation),
        ).fetchone()
    else:
        row = db.execute(
            "SELECT p.* FROM dt_exercise e JOIN dt_package p ON p.id=e.package_id WHERE e.id=?", (generation,)
        ).fetchone()
    if not row:
        missing()
    return row


def fragment(db, generation, run_id=None):
    package = pinned(db, generation, run_id)
    rows = db.execute(
        "SELECT * FROM dt_scene WHERE package_id=? ORDER BY scene_code", (package["id"],)
    ).fetchall()
    items = [
        {
            "id": row["scene_code"],
            "version": row["revision"],
            "domain": row["domain"],
            "layers": json.loads(row["layers_json"]),
            "modes": ["live", "recorded", "reduced-motion"],
            "asset_key": row["scene_code"],
            "placements": [
                {
                    "actor_key": actor["actor_key"],
                    "model_key": actor["model_key"],
                    "exercise_ref": actor["exercise_ref"],
                    "parent": actor["parent_key"],
                    "basis": actor["basis"],
                    "transform": json.loads(actor["transform_json"]),
                }
                for actor in db.execute(
                    "SELECT * FROM dt_placement WHERE scene_id=? ORDER BY actor_key", (row["id"],)
                )
            ],
            "models": [
                {
                    "key": asset["model_key"],
                    "fallback": asset["fallback_label"],
                    "variants": list(json.loads(asset["variants_json"])),
                    "clips": json.loads(asset["clips_json"]),
                }
                for asset in db.execute(
                    "SELECT * FROM dt_asset WHERE package_id=? ORDER BY model_key", (package["id"],)
                )
            ],
            "permissions": ["dt.exercise.read"],
            "data_origin": "synthetic",
        }
        for row in rows
    ]
    return {
        "items": items,
        "scenes": items,
        "package_version": package["package_version"],
        "available": bool(items),
        "fallback": None if items else "Scene unavailable. Use markers and the accessible list.",
    }


def bytes_for(db, package, name):
    files = json.loads(package["manifest_json"]).get("files", {})
    if not isinstance(files, dict) or name not in files or not isinstance(files[name], dict):
        missing()
    meta = files[name]
    try:
        path = Path(db.execute("PRAGMA database_list").fetchone()[2]).parent / "content" / package["id"]
        if path.is_symlink() or path.is_junction():
            raise OSError
        return file_bytes(path, name, meta), meta
    except OSError, ArchiveError, KeyError:
        raise Problem(
            503,
            "ASSET_UNAVAILABLE",
            "The pinned asset is unavailable. Retry or restore the verified version.",
            errors=[{"field": "asset", "message": name}],
        ) from None


def asset(db, generation, key, version=None, run_id=None):
    package = pinned(db, generation, run_id)
    if version is not None and version != package["package_version"]:
        missing()
    scene = db.execute(
        "SELECT 1 FROM dt_scene WHERE package_id=? AND scene_code=?", (package["id"], key)
    ).fetchone()
    name = "scene.json" if scene else key.replace("--", "/")
    if not scene and not name.startswith(
        ("terrain/", "models/", "textures/", "clips/", "decoders/", "assets/")
    ):
        missing()
    raw, meta = bytes_for(db, package, name)
    return Response(
        content=raw,
        media_type=MIME.get(Path(name).suffix, "application/octet-stream"),
        headers={
            "X-Content-SHA256": meta["sha256"],
            "ETag": '"' + meta["sha256"] + '"',
            "X-Package-Version": package["package_version"],
        },
    )


@router.get("/scenes", operation_id="listScenes")
def scenes(request: Request, xid: str, run_id: str | None = None) -> dict:
    return read(request, xid, lambda db, s: fragment(db, s.generation, run_id))


@router.get("/scenes/{id}", operation_id="getScene")
def detail(request: Request, xid: str, id: str, run_id: str | None = None) -> dict:
    def lookup(db, s):
        p = pinned(db, s.generation, run_id)
        if not db.execute(
            "SELECT 1 FROM dt_scene WHERE package_id=? AND scene_code=?", (p["id"], id)
        ).fetchone():
            missing()
        raw, _ = bytes_for(db, p, "scene.json")
        scene = json.loads(raw)
        if scene.get("id") != id:
            missing()
        return {**scene, "permissions": ["dt.exercise.read"], "package_version": p["package_version"]}

    return read(request, xid, lookup)


@router.get(
    "/scene-assets/{version}/{key}",
    operation_id="getSceneAsset",
    response_class=Response,
    responses={
        200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}
    },
)
def get_asset(request: Request, xid: str, version: str, key: str, run_id: str | None = None):
    return read(request, xid, lambda db, s: asset(db, s.generation, key, version, run_id))
