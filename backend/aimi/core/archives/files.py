"""Private, content-addressed archive storage. Client input never selects a filesystem path."""

from __future__ import annotations

import errno
import hashlib
import json
import os
import re
import shutil
import sqlite3
import tempfile
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path, PurePosixPath


class ArchiveError(Exception):
    def __init__(self, detail: str, status: int = 409, code: str = "RECOVERY_CONFLICT"):
        super().__init__(detail)
        self.status = status
        self.code = code


def digest(file: Path) -> str:
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class InsufficientStorage(ArchiveError):
    def __init__(self, required: int):
        super().__init__(
            f"Free at least {required} bytes for staging and rollback.", 507, "INSUFFICIENT_STORAGE"
        )


def storage_full(exc: OSError | sqlite3.Error) -> bool:
    return (
        getattr(exc, "errno", None) == errno.ENOSPC
        or getattr(exc, "sqlite_errorcode", 0) & 255 == sqlite3.SQLITE_FULL
    )


def check_space(root: Path, required: int) -> None:
    if shutil.disk_usage(root).free < required:
        raise InsufficientStorage(required)


def readonly(path: Path) -> sqlite3.Connection:
    # Only immutable, closed, verified snapshots may be opened with immutable=1.
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("PRAGMA query_only=ON")
    return db


def integrity(db: sqlite3.Connection) -> None:
    if (
        db.execute("PRAGMA integrity_check").fetchone()[0] != "ok"
        or db.execute("PRAGMA foreign_key_check").fetchone()
    ):
        raise ArchiveError("Database failed integrity or foreign-key verification.")


def fingerprint(db: sqlite3.Connection) -> str:
    schema = [
        tuple(r)
        for r in db.execute(
            "SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]
    return hashlib.sha256(json.dumps(schema).encode()).hexdigest()


def online_backup(db: sqlite3.Connection, dest: Path) -> None:
    if dest.exists():
        raise ArchiveError("Backup destination already exists.")
    with closing(sqlite3.connect(dest)) as target:
        db.backup(target, pages=256)
        target.execute("PRAGMA journal_mode=DELETE")
        target.execute("PRAGMA trusted_schema=OFF")
        integrity(target)
    # Ensure close/checkpoint is complete before hashing a self-contained SQLite file.
    with dest.open("rb+") as f:
        os.fsync(f.fileno())


def checked_key(key: str) -> str:
    if (
        not isinstance(key, str)
        or not key
        or not key.isprintable()
        or ":" in key
        or "\\" in key
        or PurePosixPath(key).is_absolute()
        or any(
            part in ("", ".", "..")
            or part.endswith((" ", "."))
            or getattr(os.path, "isreserved", lambda _: False)(part)
            for part in key.split("/")
        )
    ):
        raise ArchiveError("Invalid local package key.")
    return key


def local_file(root: Path, key: str) -> Path:
    path = root
    for part in ("", *checked_key(key).split("/")):
        path = path / part
        if path.is_symlink() or path.is_junction():
            raise ArchiveError("Linked archive or package paths are unavailable.")
    if not path.resolve().is_relative_to(root.resolve()):
        raise ArchiveError("Package key escapes the local content directory.")
    if path.is_file() and path.stat().st_nlink != 1:
        raise ArchiveError("Linked archive or package files are unavailable.")
    return path


def checksum(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch("[a-fA-F0-9]{64}", value):
        raise ArchiveError("Invalid content digest in archive.")
    return value.lower()


def _descriptors(value) -> Iterator[tuple[str, str | None]]:
    """Nested catalogues, variants, local decoders and clip descriptors."""
    if isinstance(value, list):
        for part in value:
            yield from _descriptors(part)
    if isinstance(value, dict):
        path = value.get("path") or value.get("local_path")
        if path:
            yield checked_key(path), value.get("sha256") or value.get("digest")
        for part in value.values():
            yield from _descriptors(part)


def package_files(db: sqlite3.Connection, pkg: sqlite3.Row) -> dict[str, str]:
    manifest = json.loads(pkg["manifest_json"])
    if not isinstance(manifest, dict) or manifest.get("data_origin", "synthetic") != "synthetic":
        raise ArchiveError("Unsupported package manifest or origin.")
    files = manifest.get("files", {})
    if isinstance(files, dict):
        records = [
            (name, meta.get("sha256") if isinstance(meta, dict) else meta) for name, meta in files.items()
        ]
    elif isinstance(files, list):
        records = [
            (m.get("path") or m.get("file_key"), m.get("sha256")) for m in files if isinstance(m, dict)
        ]
        if len(records) != len(files):
            raise ArchiveError("Invalid manifest file list.")
    else:
        raise ArchiveError("Invalid manifest file list.")
    inventory = {}

    def include(name, sha):
        name = checked_key(name)
        if not sha:
            if name not in inventory:
                raise ArchiveError(f"Missing pinned content digest for {name}.")
            return
        if inventory.setdefault(name, checksum(sha)) != checksum(sha):
            raise ArchiveError(f"Conflicting original versions for {name}.")

    for name, sha in records:
        include(name, sha)
    for name, sha in _descriptors(manifest):
        include(name, sha)
    for asset in db.execute("SELECT * FROM dt_asset WHERE package_id=?", (pkg["id"],)):
        include(asset["local_path"], asset["digest"])
        for field in ("clips_json", "variants_json"):
            for name, sha in _descriptors(json.loads(asset[field])):
                include(name, sha)
    for (terrain,) in db.execute(
        """SELECT DISTINCT a.terrain_file FROM dt_area a
            JOIN dt_exercise e ON a.exercise_id=e.id WHERE e.package_id=? AND a.terrain_file IS NOT NULL""",
        (pkg["id"],),
    ):
        include(terrain, None)
    if "/" in checked_key(pkg["id"]):
        raise ArchiveError("Invalid package identifier.")
    return {pkg["id"] + "/" + key: value for key, value in inventory.items()}


def inventory(db: sqlite3.Connection, scopes: dict[str, str]) -> tuple[dict, dict]:
    packages = {}
    files = {}
    for scope, generation in scopes.items():
        package = db.execute(
            """SELECT p.* FROM dt_package p JOIN dt_exercise e ON e.package_id=p.id
             WHERE e.scope_id=? AND e.id=?""",
            (scope, generation),
        ).fetchone()
        if not package:
            raise ArchiveError("Missing generation or pinned package.")
        pid = package["id"]
        if pid not in packages:
            packages[pid] = {k: package[k] for k in ("code", "package_version", "sha256")}
            files.update(package_files(db, package))
    return packages, files


class BlobStore:
    def __init__(self, root: Path, *, base: Path | None = None):
        self._base = base or root.parent
        self._key = root.relative_to(self._base).as_posix()
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)

    @property
    def root(self) -> Path:
        # The archive directory can be redirected after a request has started.
        return local_file(self._base, self._key)

    def blob(self, sha: str) -> Path:
        return local_file(self.root, checksum(sha))

    def put(self, source: Path, sha: str, key: str) -> int:
        target = self.blob(sha)
        if not source.is_file() or digest(source) != sha:
            raise ArchiveError(f"Original content missing or changed for {key}.", 503, "ARCHIVE_UNAVAILABLE")
        if not target.exists() or digest(target) != sha:
            self.copy(source, target, sha, key)
        return target.stat().st_size

    @staticmethod
    def copy(source: Path, target: Path, sha: str, key: str) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as f:
            tmp = Path(f.name)
        try:
            shutil.copyfile(source, tmp)
            with tmp.open("rb+") as f:
                os.fsync(f.fileno())
            if digest(tmp) != sha:
                raise ArchiveError(f"Content changed during staging for {key}.")
            tmp.replace(target)
        finally:
            tmp.unlink(missing_ok=True)

    def verify(self, key: str, meta: dict) -> Path:
        file = self.blob(meta["sha256"])
        if not file.is_file() or file.stat().st_size != meta["bytes"] or digest(file) != meta["sha256"]:
            raise ArchiveError(
                f"Archive content unavailable for {checked_key(key)}.", 503, "ARCHIVE_UNAVAILABLE"
            )
        return file
