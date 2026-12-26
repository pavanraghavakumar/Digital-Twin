"""Journal restart hook, run once before spawning publishers."""

import json
import sqlite3
from contextlib import closing

from aimi.core.archives.files import ArchiveError, package_files
from aimi.core.db import connect, immediate


def _verified_rollback(db, path, operation):
    """Recheck the promoted copy before releasing older generations after a fault.

    A capture may have stopped before publication. Never infer an archive scope
    from an absent row, which would accidentally select the global catalogue.
    """
    from aimi.core.archives.service import ArchiveStore, read_manifest

    row = db.execute(
        """SELECT * FROM core_archive a WHERE a.retired_at IS NULL AND a.verified_at IS NOT NULL
           AND json_extract(a.manifest_json,'$.operation_id')=?
           AND (SELECT count(*) FROM core_archive b WHERE b.scope_id IS a.scope_id
                AND b.retired_at IS NULL AND b.verified_at IS NOT NULL)>5""",
        (operation,),
    ).fetchone()
    if not row:
        return None
    try:
        manifest = read_manifest(row)
        files = {
            r[0]: {"sha256": r[1], "bytes": r[2]}
            for r in db.execute(
                "SELECT file_key,content_digest,byte_count FROM core_archive_content WHERE archive_id=?",
                (row["id"],),
            )
        }
        if files != manifest["files"]:
            return None
        ArchiveStore(path, "recovery").validate(db, manifest)
    except ArchiveError, OSError, ValueError, TypeError, KeyError, sqlite3.DatabaseError:
        # Uncertain integrity: keep prior verified copies for explicit inspection.
        return None
    return row


def _release_retention(db, proof):
    from aimi.core.archives.service import now

    if proof is None:
        return
    # Release only in the same transaction that closes the journal. Keep
    # the just-verified snapshot even if the host wall clock moved backwards.
    db.execute(
        """UPDATE core_archive SET retired_at=? WHERE id IN (
             SELECT id FROM core_archive WHERE scope_id IS ? AND id<>? AND retired_at IS NULL
             AND verified_at IS NOT NULL ORDER BY created_at DESC,rowid DESC LIMIT -1 OFFSET 4)
             AND EXISTS(SELECT 1 FROM core_archive WHERE id=? AND manifest_json=?
                        AND verified_at IS NOT NULL AND retired_at IS NULL)
             AND NOT EXISTS(SELECT 1 FROM core_recovery
                            WHERE stage IN ('capturing','restoring','committed','collecting'))""",
        (now(), proof["scope_id"], proof["id"], proof["id"], proof["manifest_json"]),
    )


def discard_operation(db, path, operation):
    """Abort an uncommitted activation without stranding its verified rollback."""
    from aimi.core.archives.service import discard_pending_files, journal

    discard_pending_files(db, path, operation)
    proof = _verified_rollback(db, path, operation)

    def discard(conn):
        journal(conn, operation, "discarded")
        _release_retention(conn, proof)

    immediate(db, discard)


def _resume_collection(db, path):
    """Only the startup hook runs here and the journal still excludes new captures."""
    from aimi.core.archives.service import ArchiveStore

    try:
        store = ArchiveStore(path, "recovery")
        retained = set()
        for package in db.execute("SELECT * FROM dt_package"):
            retained.update(package_files(db, package).values())
        for (sha,) in db.execute("""SELECT c.content_digest FROM core_archive_content c
            JOIN core_archive a ON a.id=c.archive_id WHERE a.retired_at IS NOT NULL
            EXCEPT SELECT c.content_digest FROM core_archive_content c
            JOIN core_archive a ON a.id=c.archive_id WHERE a.retired_at IS NULL"""):
            if sha not in retained:
                store.blobs.blob(sha).unlink(missing_ok=True)
    except ArchiveError, OSError:
        # Reclamation is optional. A missing dependency must not cause deletion.
        return


def recover_pending(path):
    from aimi.core.archives.service import discard_pending_files, journal

    def recover(db):
        rows = db.execute("""SELECT * FROM core_recovery WHERE action IN ('restore','reset')
            AND stage IN ('capturing','restoring','committed','collecting')""").fetchall()
        for row in rows:
            operation = row["operation_id"]
            if row["stage"] == "collecting":
                journal(db, operation, "complete", json.loads(row["outcome"]))
                continue
            if row["stage"] == "committed":
                versions = json.loads(row["scope_versions_json"])
                for scope, item in versions.items():
                    if not db.execute(
                        """SELECT 1 FROM dt_exercise_scope s JOIN dt_activation a
                         ON s.id=a.scope_id AND s.active_id=a.exercise_id
                         WHERE s.id=? AND s.active_id=? AND a.operation_id=?""",
                        (scope, item["candidate"], operation),
                    ).fetchone():
                        raise ArchiveError(
                            "Recovery requires inspection. Active generation does not match journal."
                        )
                journal(db, operation, "complete", json.loads(row["outcome"]))
            else:
                # SQLite rolls back uncommitted candidate rows, including every pointer.
                journal(db, operation, "discarded")
            _release_retention(db, proofs.get(operation))
        return len(rows)

    with closing(connect(path)) as db:
        # This hook runs before accepting requests, while the durable capture guard
        # still excludes new snapshots. Keep filesystem I/O outside write locks.
        proofs = {}
        for (
            row
        ) in db.execute("""SELECT operation_id,stage FROM core_recovery WHERE action IN ('restore','reset')
                          AND stage IN ('capturing','restoring','committed','collecting')"""):
            if row["stage"] == "collecting":
                _resume_collection(db, path)
                continue
            if row["stage"] == "capturing":
                discard_pending_files(db, path, row[0])
            proofs[row[0]] = _verified_rollback(db, path, row[0])
        return immediate(db, recover)
