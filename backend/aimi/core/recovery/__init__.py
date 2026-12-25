"""Journal restart hook, run once before spawning publishers."""

import json
from contextlib import closing

from aimi.core.archives.files import ArchiveError
from aimi.core.db import connect, immediate


def recover_pending(path):
    from aimi.core.archives.service import discard_pending_files, journal, now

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
                # The outgoing snapshot is protected until all switched pointers
                # and their activation records are accounted for on restart.
                rollback = json.loads(row["outcome"])["rollback_id"]
                db.execute(
                    """UPDATE core_archive SET retired_at=?
                    WHERE id IN (SELECT id FROM core_archive
                      WHERE scope_id IS (SELECT scope_id FROM core_archive WHERE id=?)
                      AND retired_at IS NULL AND verified_at IS NOT NULL
                      ORDER BY created_at DESC,rowid DESC LIMIT -1 OFFSET 5)""",
                    (now(), rollback),
                )
                journal(db, operation, "complete", json.loads(row["outcome"]))
            else:
                # SQLite rolls back uncommitted candidate rows, including every pointer.
                journal(db, operation, "discarded")
        return len(rows)

    with closing(connect(path)) as db:
        # This hook runs before accepting requests, while the durable capture guard
        # still excludes new snapshots. Keep filesystem I/O outside write locks.
        for row in db.execute(
            "SELECT operation_id FROM core_recovery WHERE action IN ('restore','reset') AND stage='capturing'"
        ):
            discard_pending_files(db, path, row[0])
        return immediate(db, recover)
