"""Measure a disposable v2.3 conversion, six snapshots, activation and restart."""

import json
import shutil
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from uuid import uuid4

from aimi.cli.preflight import size
from aimi.core.archives.files import digest
from aimi.core.archives.service import ArchiveStore, active
from aimi.core.db import initialize
from aimi.core.recovery.activation import restore
from aimi.core.recovery.legacy import migrate, quarantine

ROOT = Path(__file__).resolve().parents[1]


def rehearse(folder: Path):
    profile = ROOT / "fixtures/legacy"
    source = folder / "original.sqlite"
    target = folder / "candidate"
    db_path = target / "demo.sqlite"
    shutil.copytree(profile / "content", folder / "content")
    with closing(sqlite3.connect(source)) as db:
        db.executescript((profile / "v23.sql").read_text(encoding="utf8"))
    prior = digest(source)
    measurements = {}

    def record(label):
        measurements[label] = {
            "working_directory_bytes": size(target),
            "staging_bytes": sum(
                size(p)
                for p in target.iterdir()
                if p.is_dir()
                and p.name not in {"archives", "content", "legacy-rollback"}
            ),
            "content_bytes": size(target / "content"),
            "archives_bytes": size(target / "archives"),
            "rollback_bytes": size(target / "legacy-rollback"),
        }

    begin = perf_counter()
    result = migrate(source, db_path, checkpoint=record)
    migration_ms = round((perf_counter() - begin) * 1000)
    assert digest(source) == prior
    assert (
        digest(target / "legacy-rollback" / result["rollback_sha256"])
        == result["rollback_sha256"]
    )
    with closing(initialize(db_path)) as db:
        previous = active(db)
        assert len(previous) == 2
        flags = sorted(r["source_key"] for r in quarantine(db))
        assert flags == ["outcome/ambiguous", "placement/lost"]
        assert dict(db.execute("SELECT exercise_id, state FROM core_feed")) == {
            "gen": "running",
            "other-gen": "paused",
        }
        scope = next(k for k, gen in previous.items() if gen == "gen")
    record("reopened")
    store = ArchiveStore(db_path, "admin")
    start = perf_counter()
    versions = [store.create()["id"] for _ in range(6)]
    retained = store.list()
    assert retained["total"] == 5
    assert {r["id"] for r in retained["items"]} == set(versions[1:])
    for archive_id in versions[1:]:
        store.verify(archive_id)
    capture_ms = round((perf_counter() - start) * 1000)
    record("retained")
    operation = str(uuid4())
    start = perf_counter()
    restored = restore(store, versions[-2], operation, previous)
    assert restore(store, versions[-2], operation, previous) == restored
    with closing(initialize(db_path)) as db:
        assert active(db) == restored["generations"]
        generation = active(db)[scope]
        assert generation != "gen"
        assert (
            db.execute(
                "SELECT count(*) FROM dt_activation WHERE operation_id=?", (operation,)
            ).fetchone()[0]
            == 2
        )
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        decision = db.execute(
            """SELECT r.result_sha256, d.decided_xt FROM dt_decision d JOIN dt_run r
               ON r.id = d.primary_run_id WHERE d.exercise_id = ?""",
            (generation,),
        ).fetchone()
        assert tuple(decision) == ("ok-run", 1000)
        sequences = [
            r[0]
            for r in db.execute(
                "SELECT seq FROM dt_receipt_order WHERE exercise_id=? ORDER BY seq",
                (generation,),
            )
        ]
        assert sequences == list(range(1, 7))
    restore_ms = round((perf_counter() - start) * 1000)
    record("restored")
    return {
        "data_origin": "synthetic",
        "source_profile_sha256": digest(profile / "v23.sql"),
        "source_unchanged": digest(source) == prior,
        "rollback_verified": True,
        "scopes_restored": len(previous),
        "snapshots_created": 6,
        "retained_before_activation": retained["total"],
        "quarantine": flags,
        "receipt_order": sequences,
        "decision_xt": decision[1],
        "integrity": "ok",
        "foreign_key_errors": 0,
        "retry_returned_saved_activation": True,
        "timings_ms": {
            "migrate": migration_ms,
            "capture_and_verify": capture_ms,
            "restore_retry_reopen": restore_ms,
        },
        "disk_samples": measurements,
    }


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit(
            "Run without Python optimisation so verification assertions remain enabled."
        )
    with TemporaryDirectory(prefix="aimi-rehearse-") as folder:
        evidence = rehearse(Path(folder))
    output = ROOT / "artifacts/rehearsal.json"
    output.parent.mkdir(exist_ok=True, parents=True)
    output.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf8")
    print(
        "Two scopes restored. Counts, history, quarantine and replay verified.", output
    )
