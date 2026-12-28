"""ED-20. Validate names and bytes before any extraction or pointer update."""

import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import stat
import tempfile
import threading
import zipfile
import zlib
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Body, Request

from aimi.core.archives.files import ArchiveError, check_space, checked_key, local_file
from aimi.core.db import audit, connect, create_exercise, immediate, initialize
from aimi.core.db.transaction import publication_paused, utc_ms
from aimi.core.http import Problem, principal
from aimi.core.http.operations import Operation, once
from aimi.core.permissions import authorize, grants
from aimi.core.recovery.activation import _release_leases

from .access import emit, invalid, operation
from .contracts import PackageReceipt

router = APIRouter(tags=["packages"])
DATASETS = (
    "exercise",
    "areas",
    "records",
    "sources",
    "reports",
    "activities",
    "objectives",
    "options",
    "cases",
    "events",
)
MAX_ARCHIVE = 64 * 1024**2
MAX_RAW = 256 * 1024**2
MAX_FILE = 48 * 1024**2
SUFFIXES = {".json", ".glb", ".bin", ".png", ".jpg", ".jpeg", ".webp", ".ktx2", ".wasm", ".vtt"}
CODE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}")
PUBLISH_LOCK = threading.RLock()
ROOT = Path(__file__).resolve().parents[3] / "fixtures"


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def check(condition, field="manifest.json"):
    if not condition:
        invalid("Invalid or inconsistent exercise package.", field, "INVALID_PACKAGE")


def key(name):
    try:
        checked_key(name)
    except ArchiveError:
        check(False)
    check(len(name) <= 180 and all(CODE.fullmatch(p) for p in name.split("/")))
    check(Path(name).suffix in SUFFIXES and "--" not in name, name)
    return name


def decoded(raw, name):
    def unique(pairs):
        obj = dict(pairs)
        check(len(obj) == len(pairs), name)
        return obj

    try:
        value = json.loads(raw.decode("utf8"), object_pairs_hook=unique)
        json.dumps(value, allow_nan=False, ensure_ascii=False).encode()
        return value
    except UnicodeError, ValueError, RecursionError:
        check(False, name)


def references(data, files, field):
    if isinstance(data, list):
        for entry in data:
            references(entry, files, field)
    if isinstance(data, dict):
        check(data.get("data_origin", "synthetic") == "synthetic", field)
        for name, child in data.items():
            if (
                name in {"path", "local_path", "terrain_file", "uri", "texture_file", "clip_file", "file_key"}
                and child is not None
            ):
                check(isinstance(child, str) and child in files, field)
                if name == "terrain_file":
                    check(
                        child.startswith("terrain/")
                        and Path(child).suffix in {".json", ".bin", ".glb", ".png"},
                        field,
                    )
                if "sha256" in data:
                    check(data["sha256"] == digest(files[child]), field)
            if isinstance(child, str):
                check(not re.match(r"(?i)(?:https?:|file:|javascript:|data:|//|\\\\)", child.strip()), field)
            references(child, files, field)


@dataclass
class Package:
    checksum: str
    manifest: dict
    content: dict
    files: dict

    @property
    def code(self):
        return self.manifest["code"]

    @property
    def version(self):
        return self.manifest["version"]

    @property
    def identifier(self):
        return "p-" + self.checksum


def unpack(raw: bytes) -> Package:
    check(0 < len(raw) <= MAX_ARCHIVE)
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            check(1 <= len(entries) <= 4096 and sum(i.file_size for i in entries) <= MAX_RAW)
            names = set()
            for entry in entries:
                name = key(entry.filename)
                mode = entry.external_attr >> 16
                check(
                    entry.orig_filename == name
                    and not entry.flag_bits & 1
                    and entry.file_size <= MAX_FILE
                    and stat.S_IFMT(mode) in (0, stat.S_IFREG)
                    and not entry.external_attr & 0x400
                    and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    and name.casefold() not in names,
                    name,
                )
                names.add(name.casefold())
            check("manifest.json" in archive.namelist())
            manifest = decoded(archive.read("manifest.json"), "manifest.json")
            files = {i.filename: archive.read(i) for i in entries if i.filename != "manifest.json"}
        check(isinstance(manifest, dict) and manifest.get("data_origin") == "synthetic")
        check(manifest.get("format_version") in ("2.3", "2.4"))
        inventory = manifest.get("files")
        check(isinstance(inventory, dict) and set(files) == set(inventory))
        for name, body in files.items():
            meta = inventory[name]
            check(
                isinstance(meta, dict)
                and meta.get("sha256") == digest(body)
                and type(meta.get("bytes")) is int
                and meta.get("bytes") == len(body),
                name,
            )
        documents = {n: decoded(b, n) for n, b in files.items() if n.endswith(".json")}
        for name, obj in documents.items():
            references(obj, files, name)
        references(manifest, files, "manifest.json")
        content = {}
        for group in DATASETS:
            name = group + ".json"
            obj = documents.get(name)
            check(
                isinstance(obj, dict)
                if group == "exercise"
                else isinstance(obj, list) and all(isinstance(i, dict) for i in obj),
                name,
            )
            content[group] = obj
        updates = sorted(n for n in documents if n.startswith("updates/"))
        check(not updates or "updates.json" not in documents, "updates.json")
        check(updates == [f"updates/{i:03}.json" for i in range(1, len(updates) + 1)], "updates")
        content["updates"] = documents.get("updates.json", [documents[n] for n in updates])
        check(
            isinstance(content["updates"], list) and all(isinstance(r, dict) for r in content["updates"]),
            "updates",
        )
        exercise = content["exercise"]
        if exercise.get("code") == "EX-NORTH-01" and "executions/north.json" in documents:
            content["updates"].append(documents["executions/north.json"])
        check(
            exercise.get("data_origin") == "synthetic"
            and isinstance(exercise.get("name"), str)
            and 0 < len(exercise["name"].strip()) <= 160,
            "exercise.json",
        )
        for k in ("code", "version"):
            check(
                isinstance(exercise.get(k), str)
                and CODE.fullmatch(exercise[k])
                and exercise[k] == manifest.get(k),
                "exercise.json",
            )
        check(
            exercise.get("context", "corps_division") in ("corps_division", "fleet_maritime", "air_defence"),
            "exercise.json",
        )
        at = datetime.fromisoformat(exercise["clock_xt"])
        seed = exercise.get("scenario_seed", 1)
        check(at.tzinfo is not None and type(seed) is int and -(2**63) <= seed < 2**63, "exercise.json")
        pauses = exercise.get("pause_points", [])
        check(
            isinstance(pauses, list)
            and len(pauses) <= 1000
            and all(datetime.fromisoformat(t).tzinfo is not None for t in pauses),
            "exercise.json",
        )
        scene = documents.get("scene.json")
        if scene is not None:
            check(
                isinstance(scene, dict)
                and scene["exercise"] == exercise["code"]
                and scene["version"] == exercise["version"]
                and scene["data_origin"] == "synthetic",
                "scene.json",
            )
            if exercise["code"] == "EX-YARD-01":
                from .yard import validate_yard

                validate_yard(scene, content)
            elif exercise["code"] in {"EX-AIR-01", "EX-PORT-01"}:
                from .training import validate_training

                validate_training(scene, content, manifest)
            elif exercise["code"] == "EX-LANTERN-01":
                from .storyboard import validate_lantern

                check(
                    manifest["format_version"] == "2.4"
                    and set(files) == {*(n + ".json" for n in DATASETS), "scene.json"},
                    "scene.json",
                )
                validate_lantern(scene, content, manifest)
            else:
                check(False, "scene.json")
            content["scene"] = scene
        elif manifest["format_version"] == "2.4":
            check(
                exercise["code"] not in {"EX-YARD-01", "EX-AIR-01", "EX-PORT-01", "EX-LANTERN-01"},
                "scene.json",
            )
        return Package(digest(raw), manifest, content, files)
    except (
        zipfile.BadZipFile,
        KeyError,
        TypeError,
        ValueError,
        OverflowError,
        IndexError,
        AttributeError,
        RecursionError,
        zlib.error,
        NotImplementedError,
        RuntimeError,
        EOFError,
    ) as exc:
        raise Problem(422, "INVALID_PACKAGE", "Check the archive, bindings and data types.") from exc


def build_package(folder: Path, *, format_version="2.4") -> bytes:
    check(folder.is_dir() and not folder.is_symlink())
    files = {}
    for path in sorted(folder.rglob("*")):
        check(
            not path.is_symlink()
            and not path.is_junction()
            and path.resolve().is_relative_to(folder.resolve())
        )
        if path.is_dir() or path == folder / "manifest.json":
            continue
        name = key(path.relative_to(folder).as_posix())
        check(path.is_file() and path.stat().st_size <= MAX_FILE, name)
        files[name] = path.read_bytes()
    exercise = decoded(files.get("exercise.json", b""), "exercise.json")
    check(isinstance(exercise, dict), "exercise.json")
    manifest = {
        "code": exercise.get("code"),
        "version": exercise.get("version"),
        "format_version": format_version,
        "data_origin": "synthetic",
        "files": {n: {"bytes": len(b), "sha256": digest(b)} for n, b in files.items()},
    }
    files["manifest.json"] = json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode()
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100600 << 16
            archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    raw = output.getvalue()
    unpack(raw)
    return raw


def file_bytes(directory: Path, name: str, meta: dict):
    path = local_file(directory, name)
    if not path.is_file() or path.is_symlink() or path.stat().st_size != meta["bytes"]:
        raise OSError("Missing pinned file.")
    raw = path.read_bytes()
    if digest(raw) != meta["sha256"]:
        raise OSError("Changed pinned file.")
    return raw


def staged(path, package):
    root = path.parent / "content"
    root.mkdir(exist_ok=True)
    check(not root.is_symlink() and not root.is_junction())
    target = root / package.identifier
    if target.exists():
        check(not target.is_symlink() and not target.is_junction())
        for name, meta in package.manifest["files"].items():
            file_bytes(target, name, meta)
        return
    check_space(root, 2 * sum(len(v) for v in package.files.values()))
    pending = path.parent / (".pending-" + path.name)
    pending.mkdir(exist_ok=True)
    check(not pending.is_symlink() and not pending.is_junction())
    with tempfile.TemporaryDirectory(dir=pending, prefix=".import-") as tmp:
        source = Path(tmp) / "files"
        for name, raw in package.files.items():
            dest = local_file(source, name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as stream:
                stream.write(raw)
        (pending / package.identifier).touch(exist_ok=True)
        os.rename(source, target)


def collect_orphans(path):
    """Run at startup when no other process owns the local library."""
    with PUBLISH_LOCK, closing(connect(path)) as db:
        root = path.parent / "content"
        if root.is_symlink() or root.is_junction() or not root.is_dir():
            return
        keep = {r[0] for r in db.execute("SELECT id FROM dt_package")}
        keep.update(r[0].split("/")[0] for r in db.execute("SELECT file_key FROM core_archive_content"))
        pending = path.parent / (".pending-" + path.name)
        if not pending.is_dir() or pending.is_symlink() or pending.is_junction():
            return
        for ticket in pending.iterdir():
            if ticket.is_symlink() or ticket.is_junction() or ticket.resolve().parent != pending.resolve():
                continue
            if ticket.is_dir() and re.fullmatch(r"\.import-[\w-]{8}", ticket.name):
                shutil.rmtree(ticket)
            if not ticket.is_file() or not re.fullmatch(r"p-[0-9a-f]{64}", ticket.name):
                continue
            p = root / ticket.name
            if (
                p.name not in keep
                and p.is_dir()
                and not p.is_symlink()
                and not p.is_junction()
                and p.resolve().parent == root.resolve()
            ):
                shutil.rmtree(p)
            ticket.unlink(missing_ok=True)


def materialize(db, generation, package_id, content, actor, now):
    from .picture import install

    ex = content["exercise"]
    db.execute(
        """INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed,pause_rules_json)
        VALUES(?,?,?,?)""",
        (generation, ex["code"], ex.get("scenario_seed", 1), json.dumps(ex.get("pause_points", []))),
    )
    install(db, generation, content, actor=actor, now=now)
    if ex["code"] == "EX-LANTERN-01":
        from .storyboard import prepare_lantern

        prepare_lantern(db, generation, actor, now)


def new_generation(db, xid, package_id, content, actor, now, op, *, opened=False):
    ex = content["exercise"]
    gen = str(uuid4())
    start = int(datetime.fromisoformat(ex["clock_xt"]).timestamp() * 1000)
    db.execute(
        """INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,status,start_xt,clock_xt)
                  SELECT ?,?,max(generation_no)+1,?,?,?,?,?,?,? FROM dt_exercise WHERE scope_id=?""",
        (
            gen,
            xid,
            package_id,
            ex["name"],
            ex.get("context", "corps_division"),
            package_id,
            "open" if opened else "closed",
            start,
            start,
            xid,
        ),
    )
    materialize(db, gen, package_id, content, actor, now)
    db.execute("UPDATE dt_exercise_scope SET active_id=?,version=version+1 WHERE id=?", (gen, xid))
    db.execute(
        "INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES(?,?,?,?)",
        (xid, gen, now, op),
    )
    return gen


def log_import(db, actor, checksum, now, count, error=None):
    ident = str(uuid4())
    db.execute(
        """INSERT INTO core_import_batch(id,kind,file_name,sha256,accepted_count,rejected_count,
                  problems_json,imported_by,imported_at) VALUES(?,'dt_package','exercise.aimiex',?,?,?,?,?,?)""",
        (ident, checksum, count, int(error is not None), json.dumps([error] if error else []), actor, now),
    )
    return ident


def publish(db, package, actor, role, now, op, cid, *, opened=False):
    ex = package.content["exercise"]
    existing = db.execute(
        "SELECT id,sha256,manifest_json FROM dt_package WHERE code=? AND package_version=?",
        (package.code, package.version),
    ).fetchone()
    scope = db.execute("SELECT id,active_id FROM dt_exercise_scope WHERE code=?", (package.code,)).fetchone()
    if existing:
        if existing["sha256"] != package.checksum:
            previous = json.loads(existing["manifest_json"])["files"]
            current = package.manifest["files"]
            name = next(
                (n for n in sorted(set(previous) | set(current)) if previous.get(n) != current.get(n)),
                "manifest.json",
            )
            raise Problem(
                409,
                "PACKAGE_VERSION_CONFLICT",
                "Use a new package version.",
                errors=[{"field": name, "message": "Content differs."}],
            )
        if not scope:
            invalid("Installed package has no active scope.")
        xid, generation = scope
        duplicate = True
    else:
        duplicate = False
        count = sum(len(v) for v in package.content.values() if isinstance(v, list))
        batch = log_import(db, actor, package.checksum, now, count)
        db.execute(
            """INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id)
                      VALUES(?,?,?,?,?,?)""",
            (
                package.identifier,
                package.code,
                package.version,
                package.checksum,
                json.dumps(package.manifest),
                batch,
            ),
        )
        if "scene" in package.content:
            from .scenes import install_scene

            install_scene(db, package)
        if not scope:
            xid, generation = create_exercise(
                db,
                code=package.code,
                name=ex["name"],
                package_id=package.identifier,
                snapshot=package.identifier,
                context=ex.get("context", "corps_division"),
                operation_id=op,
                start_xt=int(datetime.fromisoformat(ex["clock_xt"]).timestamp() * 1000),
                now=now,
            )
            materialize(db, generation, package.identifier, package.content, actor, now)
            if opened:
                db.execute("UPDATE dt_exercise SET status='open' WHERE id=?", (generation,))
        else:
            xid = scope["id"]
            _release_leases(db, scope["active_id"], now)
            generation = new_generation(
                db, xid, package.identifier, package.content, actor, now, op, opened=opened
            )
        audit(
            db,
            action="dt.package.imported",
            object_type="package",
            object_id=package.identifier,
            correlation_id=cid,
            operation_id=op,
            actor=actor,
            role=role,
            scope_id=xid,
            generation=generation,
            now=now,
        )
        emit(db, generation, "dt.package.imported", package.identifier, now)
    row = db.execute(
        """SELECT e.name,e.version,e.status,p.package_version FROM dt_exercise e JOIN dt_package p
                    ON e.package_id=p.id WHERE e.id=?""",
        (generation,),
    ).fetchone()
    return {
        **dict(row),
        "id": xid,
        "generation": generation,
        "code": package.code,
        "duplicate": duplicate,
        "imported_count": 0 if duplicate else count,
        "data_origin": "synthetic",
    }


def authorize_import(db, request, package):
    actor = principal(db, request, "dt.exercise.manage")
    scope = db.execute(
        """SELECT s.id,s.active_id,e.package_id FROM dt_exercise_scope s
                     JOIN dt_exercise e ON e.id=s.active_id WHERE s.code=?""",
        (package.code,),
    ).fetchone()
    if scope and scope["id"] in actor.scopes:
        actor = authorize(db, actor.user_id, "dt.exercise.manage", scope_id=scope["id"])
    elif any(
        g["scope_id"] is None and "dt.exercise.manage" in g["permissions"] for g in grants(db, actor.user_id)
    ):
        actor = authorize(db, actor.user_id, "dt.exercise.manage", role="PLATFORM_ADMIN")
    elif scope:
        actor = authorize(db, actor.user_id, "dt.exercise.manage", scope_id=scope["id"])
    else:
        raise Problem(403, "PERMISSION_DENIED", "A new exercise requires administrator access.")
    request.state.role = actor.role
    if scope:
        request.state.scope_id = scope["id"]
        request.state.generation = scope["active_id"]
        if publication_paused(db, scope["id"]):
            raise Problem(503, "DEMO_RESETTING", "The exercise is being restored.")
        installed = db.execute(
            "SELECT 1 FROM dt_package WHERE code=? AND package_version=?", (package.code, package.version)
        ).fetchone()
        if not installed and request.headers.get("X-Generation") != scope["active_id"]:
            raise Problem(409, "STALE_GENERATION", "Confirm the current exercise before replacing it.")
    return actor


@router.post("/dt/packages", operation_id="importPackage", response_model=PackageReceipt)
def upload(request: Request, raw: bytes = Body(media_type="application/zip")) -> dict:
    path = request.app.state.db_path
    now = request.app.state.now()
    with closing(connect(path)) as db:
        actor = principal(db, request, "dt.exercise.manage")
        try:
            package = unpack(raw)
            actor = authorize_import(db, request, package)
            if package.code.startswith("EX-AI-") or "creator" in package.content["exercise"]:
                # Authoring has its own consent, approval and roster checks. Generic
                # ZIP import must not provide a second path around those checks.
                # Restoring backed-up generations uses the recovery service.
                known = db.execute(
                    "SELECT 1 FROM dt_package WHERE code=? AND package_version=? AND sha256=?",
                    (package.code, package.version, package.checksum),
                ).fetchone()
                if not known:
                    invalid("Use Create Exercise with AI to review this training draft.", "exercise.json")

            def commit(c):
                current = authorize_import(c, request, package)
                if current != actor:
                    raise Problem(403, "PERMISSION_DENIED", "Refresh your permissions.")
                op = Operation(
                    actor.user_id,
                    "POST",
                    "/dt/packages",
                    request.headers.get("Idempotency-Key", ""),
                    package.code,
                )
                result = once(
                    c,
                    op,
                    {"sha256": package.checksum},
                    now,
                    lambda: (
                        200,
                        publish(
                            c,
                            package,
                            actor.user_id,
                            actor.role,
                            now,
                            operation(request),
                            request.state.correlation_id,
                        ),
                    ),
                )[1]
                if not c.execute(
                    "SELECT 1 FROM dt_exercise_scope WHERE id=? AND active_id=?",
                    (result["id"], result["generation"]),
                ).fetchone():
                    raise Problem(
                        409, "STALE_GENERATION", "This import belongs to a previous exercise generation."
                    )
                return result

            with PUBLISH_LOCK:
                staged(path, package)
                return immediate(db, commit, correlation_id=request.state.correlation_id)
        except (
            Problem,
            ValueError,
            TypeError,
            AttributeError,
            OverflowError,
            sqlite3.IntegrityError,
            KeyError,
            ArchiveError,
            OSError,
        ) as exc:
            error = (
                exc
                if isinstance(exc, Problem)
                else Problem(422, "INVALID_PACKAGE", "Check the package data and references.")
            )
            if isinstance(exc, (OSError, ArchiveError)):
                error = Problem(503, "CONTENT_UNAVAILABLE", "Check verified local content and free space.")
            if error.status not in (401, 403, 404):
                immediate(
                    db,
                    lambda c: log_import(
                        c, actor.user_id, digest(raw), now, 0, {"code": error.code, "errors": error.errors}
                    ),
                )
            raise error from None


def seed_examples(path: Path, *, include_lantern=False, include_training=False, include_collection=False):
    """Explicit offline setup, before the one-time identity seed assigns the initial scopes."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    names = ["EX-NORTH-01", "EX-YARD-01"]
    if include_lantern:
        names.append("EX-LANTERN-01")
    if include_training:
        names.extend(["EX-AIR-01", "EX-PORT-01"])
    if include_collection:
        from .collection import CODES

        names.extend(CODES)
    packages = [unpack(build_package(ROOT / name)) for name in names]
    check([package.code for package in packages] == names, "exercise.json")
    with closing(initialize(path)) as db, PUBLISH_LOCK:
        for package in packages:
            staged(path, package)

        def setup(c):
            stamp = utc_ms()
            actor = "demo-package-installer"
            c.execute(
                """INSERT OR IGNORE INTO core_user(id,username,display_name,password_hash,
                      must_change_password,status,created_at) VALUES(?,?,'Offline package installer','!',1,'disabled',?)""",
                (actor, actor, stamp),
            )
            return [
                publish(c, p, actor, None, stamp, str(uuid4()), str(uuid4()), opened=True) for p in packages
            ]

        return immediate(db, setup)
