"""Encrypted, independently restorable snapshots of a stopped installation."""

from __future__ import annotations

import hashlib
import json
import ntpath
import os
import sqlite3
import stat
import struct
import tempfile
import time
import zipfile
from contextlib import closing, contextmanager
from pathlib import Path, PurePosixPath

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from ..archives.files import (
    ArchiveError,
    check_space,
    checked_key,
    digest,
    integrity,
    online_backup,
    package_files,
    readonly,
)
from ..archives.service import ArchiveStore, read_manifest
from ..db.connection import PREVIOUS, REVISION, StorageError, _verify_schema

MAGIC = b"AIMI-RECOVERY\x01"
BLOCK = 1024 * 1024
STORES = ("aimi.sqlite", "aimi.information.sqlite3")
TREES = ("content", "archives")
CATALOGUE = "inventory.json"


def regular(path: Path) -> None:
    if path.is_symlink() or path.is_junction() or not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError("Use a private regular file without links.")


def material(path: Path, *separate: Path) -> bytes:
    regular(path)
    if any(path.resolve().is_relative_to(folder.resolve()) for folder in separate):
        raise ValueError("Keep keys outside the application and media directories.")
    if path.stat().st_size != 32 or (os.name != "nt" and path.stat().st_mode & 0o077):
        raise ValueError("Use a private 32-byte key readable only by the custodian.")
    return path.read_bytes()


def _new_file(path: Path, *, owner_only: bool) -> int:
    if owner_only and os.name == "nt":
        # POSIX creation modes alone do not override inherited permissions on Windows.
        from ..admin.provision import _windows_file

        return _windows_file(path)
    return os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)


def private(path: Path, content: bytes, *, owner_only: bool = True):
    with os.fdopen(_new_file(path, owner_only=owner_only), "wb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())


def cipher(master, salt):
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=MAGIC).derive(master)
    return AESGCM(key)


def transform(source, target, key, *, encrypt):
    # Authenticate each bounded block, its position, and a separate end marker.
    # Restoration writes only to a private temporary file until all tags verify.
    salt = os.urandom(32) if encrypt else source.read(len(MAGIC) + 32)
    if encrypt:
        target.write(MAGIC + salt)
    else:
        if len(salt) != len(MAGIC) + 32 or not salt.startswith(MAGIC):
            raise ValueError("Unknown recovery format.")
        salt = salt[len(MAGIC) :]
    aes = cipher(key, salt)
    sequence = 0
    while True:
        nonce = sequence.to_bytes(12, "big")
        if encrypt:
            data = source.read(BLOCK)
            frame = struct.pack(">I", len(data))
            target.write(frame)
            target.write(aes.encrypt(nonce, data, MAGIC + frame))
        else:
            frame = source.read(4)
            if len(frame) != 4 or (size := int.from_bytes(frame, "big")) > BLOCK:
                raise ValueError("Invalid or truncated recovery volume.")
            try:
                data = aes.decrypt(nonce, source.read(size + 16), MAGIC + frame)
            except InvalidTag as exc:
                raise ValueError("Wrong key or altered recovery volume.") from exc
            target.write(data)
        if not data:
            if not encrypt and source.read(1):
                raise ValueError("Unexpected data after the final recovery block.")
            break
        sequence += 1


def files(root):
    if root.is_symlink() or root.is_junction() or not root.is_dir():
        raise ValueError("Select a real directory without links.")
    for child in sorted(root.iterdir()):
        if child.is_dir():
            yield from files(child)
        else:
            regular(child)
            yield child


def _objects(db):
    return {
        name: (kind, sql.replace("\r\n", "\n"))
        for kind, name, sql in db.execute(
            "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'"
        )
    }


def _companion(db):
    # Derive the expected SQLite representation from our trusted DDL, never
    # execute an upgrade against the snapshot being admitted.
    source = Path(__file__).resolve().parents[2] / "dt" / "information" / "schema.sql"
    with closing(sqlite3.connect(":memory:")) as reference:
        reference.executescript(source.read_text(encoding="utf-8"))
        expected = _objects(reference)
    actual = _objects(db)
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version == 1:
        # The v1 upgrade adds the bucket and trigger. Accept equivalent existing
        # covering indexes only if their original definitions match exactly.
        for name in ("info_bucket", "info_rollup"):
            expected.pop(name)
        for name in ("info_window", "info_window_area", "info_window_status", "info_cutoff"):
            if name not in actual:
                expected.pop(name)
    if version not in (1, 2) or actual != expected:
        raise ValueError("Unsupported or incomplete information store schema.")
    if (
        version == 2
        and db.execute(
            """WITH totals AS (
              SELECT generation,area,status,has_conflict,coalesce(stale_at/60000,-1) AS minute,count(*) AS n
              FROM info_record WHERE version>0 GROUP BY generation,area,status,has_conflict,coalesce(stale_at/60000,-1)
           )
           SELECT 1 FROM (SELECT * FROM totals EXCEPT SELECT * FROM info_bucket)
           UNION ALL SELECT 1 FROM (SELECT * FROM info_bucket EXCEPT SELECT * FROM totals) LIMIT 1"""
        ).fetchone()
    ):
        raise ValueError("Information store counts do not match the recorded evidence.")


def verify_db(path):
    try:
        with closing(readonly(path)) as db:
            integrity(db)
            if path.name == STORES[0]:
                revisions = [row[0] for row in db.execute("SELECT version_num FROM alembic_version")]
                if len(revisions) != 1 or revisions[0] not in (REVISION, PREVIOUS):
                    raise ValueError("Unsupported recovery schema.")
                _verify_schema(db, revisions[0])
            elif path.name == STORES[1]:
                _companion(db)
            else:
                raise ValueError("Unexpected recovery store.")
    except (ArchiveError, sqlite3.Error, StorageError) as exc:
        raise ValueError("Recovery store failed integrity or schema verification.") from exc


def _verify_pins(root, entries, inventory):
    """Check the staged catalogue against independent application content pins."""
    with closing(readonly(entries[STORES[0]])) as db:
        if STORES[1] in entries:
            with closing(readonly(entries[STORES[1]])) as companion:
                for generation, scope in companion.execute(
                    "SELECT generation,scope_id FROM info_head UNION SELECT generation,scope_id FROM info_audit"
                ):
                    if not db.execute(
                        "SELECT 1 FROM dt_exercise WHERE id=? AND scope_id=?", (generation, scope)
                    ).fetchone():
                        raise ValueError("Information store belongs to a different exercise generation.")
        installed = {}
        for package in db.execute("SELECT * FROM dt_package"):
            for key, pin in package_files(db, package).items():
                installed["content/" + key] = pin
            meta = json.loads(package["manifest_json"]).get("files")
            if isinstance(meta, dict):
                for name, descriptor in meta.items():
                    if isinstance(descriptor, dict) and "bytes" in descriptor:
                        member = "content/" + package["id"] + "/" + name
                        if (
                            type(descriptor["bytes"]) is not int
                            or member not in entries
                            or entries[member].stat().st_size != descriptor["bytes"]
                        ):
                            raise ValueError("Package file size differs from its registered length.")
        # Older installations may have flat, uncatalogued content files. Only
        # package subdirectories are governed by the package library.
        present = {
            key: sha for key, sha in inventory.items() if key.startswith("content/") and key.count("/") > 1
        }
        if installed != present:
            raise ValueError("Missing, changed or extra installed package content.")
        required = set()
        allowed = set()
        prefix = "archives/" + STORES[0] + "/blobs/"
        for row in db.execute("SELECT * FROM core_archive"):
            pinned = {}
            live = row["verified_at"] is not None and row["retired_at"] is None
            for key, sha, size in db.execute(
                "SELECT file_key,content_digest,byte_count FROM core_archive_content WHERE archive_id=?",
                (row["id"],),
            ):
                pinned[key] = {"sha256": sha, "bytes": size}
                name = prefix + sha
                allowed.add(name)
                if live:
                    required.add(name)
                if name in entries and (inventory[name] != sha or entries[name].stat().st_size != size):
                    raise ValueError("Archived bytes differ from the retained content pins.")
            if not live:
                # Retention may have already reclaimed unshared retired blobs.
                continue
            manifest = read_manifest(row)
            if manifest["files"] != pinned or not required.issubset(entries):
                raise ValueError("Missing or inconsistent retained archive content.")
            # Verify the frozen DB, generations, replay counts, and asset graph.
            # Construction is safe now that the regular, required blobs exist.
            ArchiveStore(root / STORES[0], "offline-verification").validate(db, manifest)
        stored = {key for key in entries if key.startswith("archives/")}
        if not stored <= allowed:
            raise ValueError("Unexpected archived content.")


def _validate(root, entries, inventory):
    try:
        _verify_pins(root, entries, inventory)
    except (ArchiveError, sqlite3.Error, StorageError, TypeError, KeyError, AttributeError) as exc:
        raise ValueError("Invalid package or archive evidence.") from exc


def _unique(pairs):
    data = dict(pairs)
    if len(pairs) != len(data):
        raise ValueError("Duplicate recovery inventory entry.")
    return data


def _member(name):
    relative = PurePosixPath(name)
    try:
        checked_key(name)
    except ArchiveError as exc:
        raise ValueError("Invalid recovery member.") from exc
    if (
        relative.as_posix() != name
        or any(ntpath.isreserved(part) for part in relative.parts)
        or (
            name not in (*STORES, "service-credentials.json")
            and (len(relative.parts) < 2 or relative.parts[0] not in TREES)
        )
    ):
        raise ValueError("Invalid recovery member.")
    return relative


@contextmanager
def _storage_errors():
    """Keep internal paths, SQL, and catalogue values out of CLI diagnostics."""
    try:
        yield
    except ArchiveError as exc:
        if exc.code == "INSUFFICIENT_STORAGE":
            raise ValueError(
                "Insufficient space. Free room for staging and rollback before retrying."
            ) from exc
        raise ValueError(
            "Could not verify or capture the installation. Check the original stores and content."
        ) from exc
    except (sqlite3.Error, StorageError) as exc:
        raise ValueError(
            "Could not read the stopped installation. Verify the database and its revision."
        ) from exc
    except (zipfile.BadZipFile, zipfile.LargeZipFile, NotImplementedError) as exc:
        raise ValueError("Unsupported or damaged recovery archive. Use a complete verified copy.") from exc


@_storage_errors()
def protect(home: Path, output: Path, keyfile: Path):
    """Caller holds the launcher lock. No working store or old backup is replaced."""
    if home.is_symlink() or home.is_junction() or not home.is_dir():
        raise ValueError("Use a real installation directory without links.")
    key = material(keyfile, home, output.parent)
    if os.path.lexists(output) or output.resolve().is_relative_to(home.resolve()):
        raise ValueError("Choose a new backup file outside the active installation.")
    if os.path.lexists(home / "processes.json"):
        raise ValueError("Stop the application before backing up both stores.")
    regular(home / STORES[0])
    # Cleartext staging stays on the protected home volume.
    with tempfile.TemporaryDirectory(dir=home) as staging:
        temp = Path(staging)
        entries = {}
        for name in STORES:
            src = home / name
            if not os.path.lexists(src):
                if name == STORES[0] or any(
                    os.path.lexists(home / (name + suffix)) for suffix in ("-wal", "-shm", "-journal")
                ):
                    raise ValueError(
                        "An installation database is missing. Keep the sidecars and recover the original store."
                    )
                continue
            regular(src)
            for suffix in ("-wal", "-shm", "-journal"):
                sidecar = home / (name + suffix)
                if os.path.lexists(sidecar):
                    regular(sidecar)
            dest = temp / name
            with closing(sqlite3.connect(src.resolve().as_uri() + "?mode=ro", uri=True)) as db:
                db.execute("PRAGMA trusted_schema=OFF")
                online_backup(db, dest)
            verify_db(dest)
            entries[name] = dest
        service = home / "service-credentials.json"
        if os.path.lexists(service):
            regular(service)
            entries[service.name] = service
        for tree in TREES:
            if os.path.lexists(home / tree):
                for path in files(home / tree):
                    entries[path.relative_to(home).as_posix()] = path
        if len(entries) != len({name.casefold() for name in entries}):
            raise ValueError("Conflicting recovery paths.")
        for name in entries:
            _member(name)
        inventory = {k: digest(path) for k, path in entries.items()}
        _validate(home, entries, inventory)
        check_space(temp, sum(f.stat().st_size for f in entries.values()) + BLOCK)
        with zipfile.ZipFile(temp / "data", "x", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, path in entries.items():
                # File contents can change between inventory and ZIP creation,
                # even when the application itself is stopped.
                regular(path)
                checksum = hashlib.sha256()
                with path.open("rb") as src, archive.open(name, "w", force_zip64=True) as target:
                    while chunk := src.read(BLOCK):
                        checksum.update(chunk)
                        target.write(chunk)
                if checksum.hexdigest() != inventory[name]:
                    raise ValueError("A recovery item changed during backup.")
            archive.writestr(CATALOGUE, json.dumps(inventory, sort_keys=True))
        payload_size = (temp / "data").stat().st_size
        check_space(
            output.parent, payload_size + len(MAGIC) + 32 + 20 * ((payload_size + BLOCK - 1) // BLOCK + 1)
        )
        with tempfile.TemporaryDirectory(dir=output.parent) as out:
            stage = Path(out) / "sealed"
            with (temp / "data").open("rb") as src, stage.open("xb") as dst:
                transform(src, dst, key, encrypt=True)
                dst.flush()
                os.fsync(dst.fileno())
            # Refuse races with an existing destination.
            os.link(stage, output)
    return len(entries)


def _end_recovered_sessions(path: Path) -> None:
    """Revocations after capture are unknown. Require fresh login on the verified copy."""
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA synchronous=FULL")
        with db:
            db.execute(
                "UPDATE core_session SET revoked_at=? WHERE revoked_at IS NULL",
                (time.time_ns() // 1_000_000,),
            )
    verify_db(path)


@_storage_errors()
def recover(volume: Path, destination: Path, keyfile: Path):
    regular(volume)
    if os.path.lexists(destination):
        raise ValueError("Restore into a new directory. Keep the original home for rollback.")
    if destination.parent.resolve().is_relative_to(volume.parent.resolve()):
        raise ValueError("Restore to protected storage separate from the backup media.")
    key = material(keyfile, destination, volume.parent)
    check_space(destination.parent, volume.stat().st_size)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        stage = Path(tmp) / "restored"
        stage.mkdir(mode=0o700)
        with volume.open("rb") as src, (Path(tmp) / "data").open("xb") as out:
            transform(src, out, key, encrypt=False)
        with zipfile.ZipFile(Path(tmp) / "data") as archive:
            names = archive.namelist()
            if len(names) != len(set(n.casefold() for n in names)) or CATALOGUE not in names:
                raise ValueError("Invalid recovery inventory.")
            if any(
                info.is_dir()
                or info.orig_filename != info.filename
                or (
                    info.create_system == 3 and stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG)
                )
                for info in archive.infolist()
            ):
                raise ValueError("Recovery volumes may only contain regular files.")
            check_space(stage, sum(i.file_size for i in archive.infolist()))
            expected = json.loads(archive.read(CATALOGUE), object_pairs_hook=_unique)
            if not isinstance(expected, dict):
                raise ValueError("Invalid recovery inventory.")
            if set(expected) != (set(names) - {CATALOGUE}) or STORES[0] not in expected:
                raise ValueError("Missing recovery items.")
            entries = {}
            for name, checksum in expected.items():
                relative = _member(name)
                path = stage / relative
                path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                with (
                    archive.open(name) as src,
                    os.fdopen(_new_file(path, owner_only=name == "service-credentials.json"), "wb") as dst,
                ):
                    while chunk := src.read(BLOCK):
                        dst.write(chunk)
                    dst.flush()
                    os.fsync(dst.fileno())
                entries[name] = path
                if digest(path) != checksum:
                    raise ValueError("Restored bytes differ from the protected inventory.")
                if name in STORES:
                    verify_db(path)
        _validate(stage, entries, expected)
        # All original bytes, schema, evidence and pins must pass before this
        # one allowed change. A failed update must never publish the copy.
        _end_recovered_sessions(entries[STORES[0]])
        if os.path.lexists(destination):
            raise ValueError("The restore destination is no longer empty. Choose a new directory.")
        stage.rename(destination)
    return len(expected)
