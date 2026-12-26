"""Scoped snapshot catalogue, lifecycle and retention."""

from __future__ import annotations

import json
import tempfile
import time
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

from aimi import __version__
from aimi.core.db import REVISION, audit, connect, immediate
from aimi.core.db.connection import PREVIOUS, StorageError, _verify_schema
from aimi.core.recovery import release_retention, verified_rollback
from aimi.core.recovery.generations import replay

from .files import (
    ArchiveError,
    BlobStore,
    check_space,
    digest,
    fingerprint,
    integrity,
    inventory,
    local_file,
    online_backup,
    package_files,
    readonly,
)

DB_KEY = "snapshot.sqlite3"


def now() -> int:
    return time.time_ns() // 1_000_000


def active(db, scope: str | None = None, *, members: dict[str, str] | None = None):
    rows = db.execute(
        "SELECT id,active_id FROM dt_exercise_scope WHERE ? IS NULL OR id=? ORDER BY id", (scope, scope)
    )
    result = {r[0]: r[1] for r in rows}
    if scope is not None and not result:
        raise ArchiveError("Exercise not found.", 404, "NOT_FOUND")
    if members is not None:
        # A historical global archive cannot own scopes added after its capture.
        if not members.keys() <= result.keys() or (scope is not None and members.keys() != result.keys()):
            raise ArchiveError("Affected exercises changed. Preview again.")
        result = {key: result[key] for key in members}
    return result


def get_archive(db, archive_id):
    row = db.execute(
        """SELECT * FROM core_archive WHERE id=? AND retired_at IS NULL 
        AND verified_at IS NOT NULL""",
        (archive_id,),
    ).fetchone()
    if not row:
        raise ArchiveError("Archive not found.", 404, "NOT_FOUND")
    return dict(row)


def read_manifest(row):
    data = json.loads(row["manifest_json"])
    if (
        not isinstance(data, dict)
        or not {
            "id",
            "scope_id",
            "created_at",
            "generations",
            "files",
            "build",
            "schema_revision",
            "operation_id",
            "schema_hash",
            "data_origin",
            "packages",
            "evidence",
        }
        <= data.keys()
    ):
        raise ArchiveError("Incomplete archive manifest.")
    if (
        data["id"] != row["id"]
        or data["scope_id"] != row["scope_id"]
        or type(data["created_at"]) is not int
        or data["created_at"] != row["created_at"]
        or not all(
            isinstance(data[field], str) and data[field]
            for field in ("build", "schema_revision", "operation_id", "schema_hash")
        )
        or not all(
            isinstance(data[field], dict) for field in ("generations", "files", "packages", "evidence")
        )
        or DB_KEY not in data["files"]
        or data["data_origin"] != "synthetic"
        or any(not isinstance(v, str) for v in data["generations"].values())
    ):
        raise ArchiveError("Archive catalogue mismatch.")
    return data


def public(row):
    data = read_manifest(row)
    return {
        "id": row["id"],
        "scope_id": row["scope_id"],
        "created_at": row["created_at"],
        "verified_at": row["verified_at"],
        "generations": data["generations"],
        "build": data["build"],
        "schema_revision": data["schema_revision"],
        "file_count": len(data["files"]),
        "data_origin": "synthetic",
    }


def journal(db, operation, stage, outcome=None, *, versions=None):
    db.execute(
        """UPDATE core_recovery SET stage=?,outcome=?,updated_at=?,
        scope_versions_json=COALESCE(?,scope_versions_json) WHERE operation_id=?""",
        (
            stage,
            json.dumps(outcome) if outcome is not None else None,
            now(),
            json.dumps(versions) if versions is not None else None,
            operation,
        ),
    )


def discard_pending_files(db, path, operation):
    """Reclaim only newly written, unreferenced blobs under the capture reservation."""
    row = db.execute(
        """SELECT outcome FROM core_recovery WHERE operation_id=?
          AND stage='capturing' AND outcome IS NOT NULL""",
        (operation,),
    ).fetchone()
    if not row:
        return
    path = Path(path).resolve()
    try:
        blobs = BlobStore(path.parent / "archives" / path.name / "blobs", base=path.parent)
    except ArchiveError, OSError:
        # Reclamation must not strand a capture guard on unsafe or unavailable media.
        return
    for checksum in json.loads(row[0]).get("new_blobs", []):
        if not db.execute(
            "SELECT 1 FROM core_archive_content WHERE content_digest=? LIMIT 1", (checksum,)
        ).fetchone():
            try:
                blobs.blob(checksum).unlink(missing_ok=True)
            except ArchiveError, OSError:
                continue


class ArchiveStore:
    def __init__(
        self,
        path: Path | str,
        actor: str,
        *,
        correlation_id: str | None = None,
        reauthorize: Callable | None = None,
        checkpoint: Callable | None = None,
    ):
        self.path = Path(path).resolve()
        self.actor = actor
        self.correlation = correlation_id or str(uuid4())
        self.content = self.path.parent / "content"
        self.blobs = BlobStore(
            self.path.parent / "archives" / self.path.name / "blobs", base=self.path.parent
        )
        self.checkpoint = checkpoint or (lambda stage: None)
        self.reauthorize = reauthorize

    def check(self, db):
        if self.reauthorize:
            self.reauthorize(db)
        if not db.execute(
            """SELECT 1 FROM core_user u JOIN core_role_assignment a ON u.id=a.user_id
            JOIN core_role r ON a.role_code=r.code JOIN core_role_permission p ON r.code=p.role_code
            WHERE u.id=? AND u.status='active' AND u.must_change_password=0
            AND COALESCE(u.locked_until_at,0)<=? AND a.scope_id IS NULL AND a.revoked_at IS NULL
            AND r.code='PLATFORM_ADMIN' AND r.scope_kind='global' AND p.permission_code='core.archive.manage'
            """,
            (self.actor, now()),
        ).fetchone():
            raise ArchiveError("Global archive permission required.", 403, "PERMISSION_DENIED")

    def event(self, db, operation, action, archive, *, scope=None, generation=None, previous=None):
        audit(
            db,
            action=action,
            object_type="archive",
            object_id=archive,
            correlation_id=self.correlation,
            operation_id=operation,
            actor=self.actor,
            role="PLATFORM_ADMIN",
            scope_id=scope,
            generation=generation,
            previous=previous,
            now=now(),
        )
        db.execute(
            "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES(?,?,?,?)",
            (now(), action, archive, generation),
        )

    def list(self, limit=50, cursor=None):
        engine = create_engine("sqlite://", creator=lambda: connect(self.path), poolclass=NullPool)
        try:
            with engine.connect() as connection:
                self.check(connection.connection.driver_connection)
                if not 1 <= limit <= 200:
                    raise ArchiveError("Invalid archive page size.", 422, "VALIDATION_FAILED")
                # A failed catalogue entry must not hide earlier verified snapshots.
                # Stream the small retained catalogue once so total, cursor and page
                # all use the same read snapshot and the same validation predicate.
                rows = connection.execute(
                    text("""SELECT * FROM core_archive
                    WHERE retired_at IS NULL AND verified_at IS NOT NULL
                    ORDER BY created_at DESC,id DESC""")
                ).mappings()
                items = []
                total = 0
                reached = cursor is None
                for row in rows:
                    try:
                        item = public(row)
                    except ArchiveError:
                        continue
                    total += 1
                    if not reached:
                        reached = item["id"] == cursor
                    elif len(items) <= limit:
                        items.append(item)
                if not reached:
                    raise ArchiveError("Invalid archive cursor.", 422, "VALIDATION_FAILED")
                return {
                    "items": items[:limit],
                    "total": total,
                    "next_cursor": items[limit - 1]["id"] if len(items) > limit else None,
                    "data_origin": "synthetic",
                }
        finally:
            engine.dispose()

    def reserve(self, db, operation, scope, *, archive=None, expected=None):
        self.check(db)
        generations = active(db, scope, members=expected)
        if expected is not None and generations != expected:
            raise ArchiveError("Active generation changed. Preview again.", 409, "VERSION_CONFLICT")
        # Serialize catalogue changes. Only the selected scope keys prevent publication.
        if db.execute(
            "SELECT 1 FROM core_recovery WHERE stage IN ('capturing','restoring','committed','collecting')"
        ).fetchone():
            raise ArchiveError("Another archive operation is active.")
        db.execute(
            """INSERT INTO core_recovery(operation_id,action,archive_id,scope_versions_json,stage,updated_at)
            VALUES(?,'restore',?,?,'capturing',?)""",
            (operation, archive, json.dumps({k: {"previous": v} for k, v in generations.items()}), now()),
        )
        return generations

    def validate(self, db, manifest):
        if (
            manifest.get("schema_revision") not in (PREVIOUS, REVISION)
            or (manifest["schema_revision"] == REVISION and manifest.get("schema_hash") != fingerprint(db))
            or manifest.get("data_origin") != "synthetic"
        ):
            raise ArchiveError("Incompatible archive schema or origin.")
        for key, meta in manifest["files"].items():
            if key != DB_KEY:
                self.blobs.verify(key, meta)
        path = self.blobs.verify(DB_KEY, manifest["files"][DB_KEY])
        with closing(readonly(path)) as frozen:
            if fingerprint(frozen) != manifest["schema_hash"] or [
                r[0] for r in frozen.execute("SELECT version_num FROM alembic_version")
            ] != [manifest["schema_revision"]]:
                raise ArchiveError("Incompatible archived schema.")
            try:
                _verify_schema(frozen, manifest["schema_revision"])
            except StorageError as exc:
                raise ArchiveError("Archive schema differs from its registered migration.") from exc
            integrity(frozen)
            generations = manifest["generations"]
            guard = frozen.execute(
                """SELECT scope_versions_json FROM core_recovery
                    WHERE operation_id=? AND stage='capturing'""",
                (manifest["operation_id"],),
            ).fetchone()
            recorded = {k: {"previous": v} for k, v in generations.items()}
            if (
                not guard
                or json.loads(guard[0]) != recorded
                or active(frozen, manifest["scope_id"], members=generations) != generations
            ):
                raise ArchiveError("Snapshot generation mismatch.")
            packages, files = inventory(frozen, generations)
            recorded = {k: v["sha256"] for k, v in manifest["files"].items() if k != DB_KEY}
            if packages != manifest["packages"] or files != recorded:
                raise ArchiveError("Archive dependency graph changed.")
            if replay(frozen, generations) != manifest["evidence"]:
                raise ArchiveError("Archived counts or historical replay changed.")
        return path

    @staticmethod
    def pinned(db, archive_id):
        """Compare the catalogue with the independent file pins without filesystem I/O."""
        row = get_archive(db, archive_id)
        manifest = read_manifest(row)
        files = {
            r[0]: {"sha256": r[1], "bytes": r[2]}
            for r in db.execute(
                "SELECT file_key,content_digest,byte_count FROM core_archive_content WHERE archive_id=?",
                (archive_id,),
            )
        }
        if files != manifest["files"]:
            raise ArchiveError("Archive file inventory mismatch.")
        return row, manifest

    def inspect(self, db, archive_id):
        self.check(db)
        row, manifest = self.pinned(db, archive_id)
        path = self.validate(db, manifest)
        return row, manifest, path

    def verify(self, archive_id):
        with closing(connect(self.path)) as db:
            try:
                row, _, _ = self.inspect(db, archive_id)
            except ArchiveError as exc:
                if exc.status not in (403, 404):

                    def fail(conn):
                        self.check(conn)
                        conn.execute(
                            "UPDATE core_archive SET verified_at=NULL WHERE id=? AND retired_at IS NULL",
                            (archive_id,),
                        )
                        self.event(conn, str(uuid4()), "archive.invalid", archive_id)

                    immediate(db, fail)
                raise

            def mark(conn):
                self.check(conn)
                get_archive(conn, archive_id)
                row["verified_at"] = now()
                conn.execute(
                    "UPDATE core_archive SET verified_at=? WHERE id=?", (row["verified_at"], archive_id)
                )
                self.event(conn, str(uuid4()), "archive.verified", archive_id, scope=row["scope_id"])
                return public(row)

            return immediate(db, mark)

    def snapshot(self, db, scope, generations, operation):
        """Hold only a durable scope guard across the online backup and streamed I/O."""
        archive = str(uuid4())
        _, pinned = inventory(db, generations)
        package_bytes = 0
        for key in pinned:
            source = local_file(self.content, key)
            if not source.is_file():
                raise ArchiveError(f"Original content missing for {key}.", 503, "ARCHIVE_UNAVAILABLE")
            package_bytes += source.stat().st_size
        pages = db.execute("PRAGMA page_count").fetchone()[0] * db.execute("PRAGMA page_size").fetchone()[0]
        check_space(self.blobs.root, 3 * pages + 2 * package_bytes)
        self.checkpoint("capturing")
        with tempfile.TemporaryDirectory(dir=self.blobs.root) as stage:
            path = Path(stage) / DB_KEY
            online_backup(db, path)
            sha = digest(path)
            with closing(readonly(path)) as frozen:
                packages, keys = inventory(frozen, generations)
                proof = replay(frozen, generations)
                schema = fingerprint(frozen)
            new_blobs = [value for value in {sha, *keys.values()} if not self.blobs.blob(value).exists()]
            immediate(db, lambda conn: journal(conn, operation, "capturing", {"new_blobs": new_blobs}))
            files = {DB_KEY: {"sha256": sha, "bytes": self.blobs.put(path, sha, DB_KEY)}}
            for key, sha in keys.items():
                size = self.blobs.put(local_file(self.content, key), sha, key)
                files[key] = {"sha256": sha, "bytes": size}
        self.checkpoint("objects_staged")
        manifest = {
            "id": archive,
            "scope_id": scope,
            "data_origin": "synthetic",
            "build": __version__,
            "schema_revision": REVISION,
            "created_at": now(),
            "schema_hash": schema,
            "generations": generations,
            "packages": packages,
            "files": files,
            "evidence": proof,
            "operation_id": operation,
        }
        self.validate(db, manifest)

        def publish(conn):
            self.check(conn)
            if active(conn, scope, members=generations) != generations:
                raise ArchiveError("Generation changed during capture.")
            conn.execute(
                """INSERT INTO core_archive(id,scope_id,manifest_json,created_at,verified_at)
                 VALUES(?,?,?,?,?)""",
                (archive, scope, json.dumps(manifest), manifest["created_at"], now()),
            )
            conn.executemany(
                "INSERT INTO core_archive_content VALUES (?,?,?,?)",
                [(archive, k, v["sha256"], v["bytes"]) for k, v in files.items()],
            )
            self.event(
                conn, operation, "archive.created", archive, scope=scope, generation=generations.get(scope)
            )
            return public(get_archive(conn, archive))

        return immediate(db, publish)

    def finish(self, db, operation, scope, result):
        """Finalize only after validation. Never remove files from the live package tree."""
        proof = verified_rollback(db, self.path, operation)
        published = result.get("rollback_id") or result["id"]
        if proof is not None and (proof["id"] != published or proof["scope_id"] != scope):
            proof = None

        def finalize(conn):
            journal(conn, operation, "complete", result)
            retired = release_retention(conn, proof)
            if retired:
                journal(conn, operation, "collecting", result)
            return retired

        retired = immediate(db, finalize)
        if not retired:
            return
        # Reclaim only retired digests, excluding every retained archive and every
        # installed package (including those reachable only by historical runs).
        try:
            keep = set()
            for pkg in db.execute("SELECT * FROM dt_package"):
                keep.update(package_files(db, pkg).values())
            unused = db.execute(
                """SELECT content_digest FROM core_archive_content
                WHERE archive_id IN (SELECT value FROM json_each(?))
                EXCEPT SELECT c.content_digest FROM core_archive_content c
                JOIN core_archive a ON a.id=c.archive_id WHERE a.retired_at IS NULL""",
                (json.dumps(retired),),
            )
            for (sha,) in unused:
                if sha not in keep:
                    self.blobs.blob(sha).unlink(missing_ok=True)
        except OSError, ArchiveError:
            # Keep the verified content on uncertain reclamation.
            pass
        finally:
            immediate(db, lambda conn: journal(conn, operation, "complete", result))

    def create(self, scope=None):
        operation = str(uuid4())
        with closing(connect(self.path)) as db:
            generations = immediate(db, lambda conn: self.reserve(conn, operation, scope))
            try:
                result = self.snapshot(db, scope, generations, operation)
                self.finish(db, operation, scope, result)
                return result
            except Exception:
                discard_pending_files(db, self.path, operation)
                immediate(db, lambda conn: journal(conn, operation, "discarded"))
                raise
