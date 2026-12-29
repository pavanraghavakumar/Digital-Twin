"""Preview, verify and restore selected exercise generations as one transaction."""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing

from aimi.core.archives.files import (
    ArchiveError,
    InsufficientStorage,
    check_space,
    digest,
    local_file,
    readonly,
    storage_full,
)
from aimi.core.archives.service import (
    DB_KEY,
    ArchiveStore,
    active,
    journal,
    now,
    public,
)
from aimi.core.db import connect, immediate

from . import discard_operation
from .generations import Candidate


def _staging_bytes(manifest):
    return 2 * sum(item["bytes"] for item in manifest["files"].values())


def preview(store: ArchiveStore, archive_id: str):
    with closing(connect(store.path)) as db:
        row, manifest, _ = store.inspect(db, archive_id)
        current = active(db, row["scope_id"], members=manifest["generations"])
        return public(row) | {
            "current_generations": current,
            "required_bytes": store.snapshot_space(db, current, restore_bytes=_staging_bytes(manifest)),
            "verified": True,
            "confirmed": False,
        }


def _release_leases(db, generation, stamp):
    db.execute(
        """UPDATE core_task SET status='failed',error='STALE_GENERATION',finished_at=?,
        lease_token=NULL,lease_until_at=NULL,version=version+1 WHERE exercise_id=?
        AND status IN ('queued','running')""",
        (stamp, generation),
    )
    db.execute(
        """UPDATE core_feed_batch SET state='cancelled',lease_until_at=?
        WHERE exercise_id=? AND state='pending'""",
        (stamp, generation),
    )


def _check_staged_content(store, manifest, rollback):
    """Recheck bytes after staging, without holding SQLite's writer lock."""
    seen = set()
    for source in (manifest, rollback):
        for key, meta in source["files"].items():
            pin = meta["sha256"], meta["bytes"]
            if pin not in seen:
                store.blobs.verify(key, meta)
                seen.add(pin)
    for key, meta in manifest["files"].items():
        if key == DB_KEY:
            continue
        path = local_file(store.content, key)
        if not path.is_file() or path.stat().st_size != meta["bytes"] or digest(path) != meta["sha256"]:
            raise ArchiveError(f"Staged content missing or changed for {key}.", 503, "ARCHIVE_UNAVAILABLE")


def restore(store: ArchiveStore, archive_id: str, operation: str, expected: dict[str, str]):
    """Require explicit prior-generation confirmation. A committed operation is replayable."""
    with closing(connect(store.path)) as db:
        store.check(db)
        prior = db.execute("SELECT * FROM core_recovery WHERE operation_id=?", (operation,)).fetchone()
        if prior:
            if prior["archive_id"] != archive_id or prior["action"] != "restore":
                raise ArchiveError("Operation ID has different inputs.", 409, "IDEMPOTENCY_MISMATCH")
            if prior["stage"] in ("committed", "collecting", "complete"):
                result = json.loads(prior["outcome"])
                if result["actor"] != store.actor or result["previous"] != expected:
                    raise ArchiveError("Operation ID has different inputs.", 409, "IDEMPOTENCY_MISMATCH")
                return result
            raise ArchiveError("Prior operation was interrupted. Preview again and use a new operation ID.")
        row, manifest, _ = store.inspect(db, archive_id)
        scope = row["scope_id"]
        if not expected or set(manifest["generations"]) != set(expected):
            raise ArchiveError("Confirm the exact set of affected exercises.")
        current = active(db, scope, members=expected)
        if current != expected:
            raise ArchiveError("Active generation changed. Preview again.", 409, "VERSION_CONFLICT")
        staging = _staging_bytes(manifest)
        required = store.snapshot_space(db, current, restore_bytes=staging)
        check_space(store.blobs.root, required)
        generations = immediate(
            db, lambda conn: store.reserve(conn, operation, scope, archive=archive_id, expected=expected)
        )
        try:
            rollback = store.snapshot(db, scope, generations, operation)
            check_space(store.blobs.root, staging)
            rollback_row, rollback_manifest = store.pinned(db, rollback["id"])
            path = store.blobs.verify(DB_KEY, manifest["files"][DB_KEY])
            with closing(readonly(path)) as frozen:
                candidates = [Candidate.stage(frozen, k, v) for k, v in manifest["generations"].items()]
                for key in manifest["packages"]:
                    archived = frozen.execute("SELECT * FROM dt_package WHERE id=?", (key,)).fetchone()
                    present = db.execute("SELECT * FROM dt_package WHERE id=?", (key,)).fetchone()
                    if not present or dict(present) != dict(archived):
                        raise ArchiveError("The pinned package is unavailable or changed.")
            details = {
                c.scope: {
                    "previous": expected[c.scope],
                    "candidate": c.generation,
                    "source": manifest["generations"][c.scope],
                    "rollback": rollback["id"],
                }
                for c in candidates
            }
            immediate(db, lambda conn: journal(conn, operation, "restoring", versions=details))
            for file, meta in manifest["files"].items():
                if file == DB_KEY:
                    continue
                original = store.blobs.verify(file, meta)
                local = local_file(store.content, file)
                if local.exists() and digest(local) != meta["sha256"]:
                    raise ArchiveError(f"Conflicting local content for {file}.")
                if not local.exists():
                    store.blobs.copy(original, local, meta["sha256"], file)
            store.checkpoint("before_activation")
            _check_staged_content(store, manifest, rollback_manifest)
            result = {
                "data_origin": "synthetic",
                "operation_id": operation,
                "id": archive_id,
                "confirmed": True,
                "previous": expected,
                "generations": {c.scope: c.generation for c in candidates},
                "rollback_id": rollback["id"],
                "actor": store.actor,
                "reload": True,
            }

            def activate(conn):
                store.check(conn)
                for pinned in (row, rollback_row):
                    current, _ = store.pinned(conn, pinned["id"])
                    if current["manifest_json"] != pinned["manifest_json"]:
                        raise ArchiveError("Archive or generation changed. Preview again.")
                if active(conn, scope, members=expected) != expected:
                    raise ArchiveError("Archive or generation changed. Preview again.")
                conn.execute("PRAGMA defer_foreign_keys=ON")
                stamp = now()
                for c in candidates:
                    c.insert(conn)
                    previous = expected[c.scope]
                    _release_leases(conn, previous, stamp)
                    switched = conn.execute(
                        """UPDATE dt_exercise_scope SET active_id=?,version=version+1
                        WHERE id=? AND active_id=?""",
                        (c.generation, c.scope, previous),
                    )
                    if switched.rowcount != 1:
                        raise ArchiveError("Generation changed. Preview again.")
                    conn.execute(
                        "INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES(?,?,?,?)",
                        (c.scope, c.generation, stamp, operation),
                    )
                    store.event(
                        conn,
                        operation,
                        "generation.reload",
                        archive_id,
                        scope=c.scope,
                        generation=c.generation,
                        previous={"generation": previous},
                    )
                    conn.execute(
                        "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES(?,?,?,?)",
                        (stamp, "generation.reload", c.scope, previous),
                    )
                journal(conn, operation, "committed", result)

            immediate(db, activate)
        except Exception as exc:
            discard_operation(db, store.path, operation)
            if isinstance(exc, (OSError, sqlite3.Error)) and storage_full(exc):
                raise InsufficientStorage(required) from exc
            if isinstance(exc, sqlite3.IntegrityError):
                raise ArchiveError("Candidate generation failed evidence checks.") from exc
            raise
        store.checkpoint("after_activation")
        store.finish(db, operation, scope, result)
        return result
