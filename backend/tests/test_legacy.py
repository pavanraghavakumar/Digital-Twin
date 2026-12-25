"""Staged upgrade with a known, non-production v2.3 profile."""

import shutil
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest

from aimi.core.archives.files import ArchiveError, digest
from aimi.core.archives.service import ArchiveStore, active
from aimi.core.db import initialize
from aimi.core.recovery.activation import restore
from aimi.core.recovery.legacy import migrate, quarantine


@pytest.fixture
def legacy(tmp_path):
    source = tmp_path / "v23.sqlite"
    fixtures = Path(__file__).resolve().parents[2] / "fixtures/legacy"
    shutil.copytree(fixtures / "content", tmp_path / "content")
    with closing(sqlite3.connect(source)) as db:
        db.executescript((fixtures / "v23.sql").read_text(encoding="utf8"))
    return source, tmp_path / "offline/demo.sqlite"


def test_migrated_archive_restore_and_reconciliation(legacy):
    source, path = legacy
    prior = digest(source)
    result = migrate(source, path)
    assert digest(source) == prior
    rollback = path.parent / "legacy-rollback" / result["rollback_sha256"]
    assert digest(rollback) == result["rollback_sha256"]
    assert result["projection"] == [("entity", "availability", "known_available", "report")]
    assert result["roster"] == [("gen", "entity", "EXTERNAL-01")]
    assert result["decisions"] == [("decision", "run", "owner", 1000)]
    assert result["references"] == [("current",)]
    assert [r[1] for r in result["events"]] == list(range(1, 7))
    assert result["counts"]["dt_outcome"] == 2 and result["source_counts"]["dt_outcome"] == 3
    assert result["files"]["pkg/sensor.gltf"] == digest(path.parent / "content/pkg/sensor.gltf")
    with closing(initialize(path)) as db:
        assert {k: v for k, v in db.execute("SELECT exercise_id,state FROM core_feed")} == {
            "gen": "running",
            "other-gen": "paused",
        }
        assert db.execute("SELECT count(*) FROM dt_placement").fetchone()[0] == 1
        items = {r["source_key"]: r for r in quarantine(db)}
        assert set(items) == {"outcome/ambiguous", "placement/lost"}
        assert items["outcome/ambiguous"]["variance"] is None
        assert items["placement/lost"]["display"] == "marker/list"
        assert items["placement/lost"]["original"]["model_key"] == "missing-original"
        assert db.execute("SELECT count(*) FROM dt_execution").fetchone()[0] == 2
        assert (
            db.execute("SELECT scope_id FROM core_role_assignment WHERE id='grant'").fetchone()[0]
            == db.execute("SELECT scope_id FROM dt_exercise WHERE id='gen'").fetchone()[0]
        )
        before = active(db)
        store = ArchiveStore(path, "admin")
        selected = store.create()["id"]
        restored = restore(store, selected, str(uuid4()), before)
        assert len(restored["generations"]) == 2
        assert active(db) == restored["generations"]
        restored_gen = restored["generations"][next(k for k, v in before.items() if v == "gen")]
        assert tuple(
            db.execute(
                """SELECT r.result_sha256,d.decided_xt FROM dt_decision d JOIN dt_run r 
            ON d.primary_run_id=r.id WHERE d.exercise_id=?""",
                (restored_gen,),
            ).fetchone()
        ) == ("ok-run", 1000)
        assert [
            r[0]
            for r in db.execute(
                "SELECT seq FROM dt_receipt_order WHERE exercise_id=? ORDER BY seq", (restored_gen,)
            )
        ] == list(range(1, 7))
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    with pytest.raises(ArchiveError, match="unused target"):
        migrate(source, path)


@pytest.mark.parametrize("stage", ["backup", "converted", "verified"])
def test_interrupted_migration_keeps_original_and_retries(legacy, stage):
    source, target = legacy
    original = digest(source)

    def interrupt(hit):
        if hit == stage:
            raise InterruptedError("test interruption")

    with pytest.raises(InterruptedError):
        migrate(source, target, checkpoint=interrupt)
    assert not target.exists() and digest(source) == original
    assert len(list((target.parent / "legacy-rollback").iterdir())) == 1
    assert len(migrate(source, target)["scope_generations"]) == 2


@pytest.mark.parametrize(
    ("sql", "reason"),
    [
        ("ALTER TABLE dt_decision DROP COLUMN decided_xt", "decided_xt"),
        ("PRAGMA user_version=23099", "Unknown legacy schema"),
        ("UPDATE core_feed SET exercise_code='NONE'", "unique exercise"),
    ],
)
def test_unknown_shape_and_feed_fail_closed(legacy, sql, reason):
    source, target = legacy
    with closing(sqlite3.connect(source, isolation_level=None)) as db:
        db.execute(sql)
    before = digest(source)
    with pytest.raises(ArchiveError, match=reason):
        migrate(source, target)
    assert not target.exists()
    assert digest(source) == before


def test_unavailable_physical_art_keeps_the_original_key_and_blocks_full_replay(legacy):
    source, target = legacy
    (source.parent / "content/pkg/sensor.gltf").unlink()
    result = migrate(source, target)
    assert "pkg/sensor.gltf" in result["missing_files"]
    with closing(initialize(target)) as db:
        marker = {r["source_key"]: r for r in quarantine(db)}["placement/actor"]
        assert marker["original"]["model_key"] == "sensor"
        assert marker["display"] == "marker/list"
        assert not db.execute("SELECT 1 FROM dt_placement").fetchone()
    with pytest.raises(ArchiveError, match="sensor.gltf"):
        ArchiveStore(target, "admin").create()


def test_ambiguous_primary_does_not_create_recorded_approval(legacy):
    source, target = legacy
    with closing(sqlite3.connect(source, isolation_level=None)) as db:
        db.execute("UPDATE dt_run SET option_version_id='version' WHERE id='reference'")
    result = migrate(source, target)
    assert result["decisions"] == []
    assert result["counts"]["dt_execution"] == result["counts"]["dt_outcome"] == 0
    assert "decision/decision" in {key for key, _ in result["quarantine"]}


def test_migration_refuses_running_stack(legacy):
    source, target = legacy
    (source.parent / "processes.json").write_text("{}")
    with pytest.raises(ArchiveError, match="Stop"):
        migrate(source, target)
    assert not target.exists()


@pytest.mark.parametrize("exercise", [None, "", "no-such-exercise"])
def test_legacy_does_not_promote_unresolved_grants_to_global(legacy, exercise):
    source, target = legacy
    with closing(sqlite3.connect(source, isolation_level=None)) as db:
        db.execute("UPDATE core_role_assignment SET exercise_id=? WHERE id='grant'", (exercise,))
    before = digest(source)
    with pytest.raises(ArchiveError, match="scope"):
        migrate(source, target)
    assert digest(source) == before and not target.exists()


def test_legacy_profile_rejects_type_drift_even_if_value_would_coerce(legacy):
    source, target = legacy
    with closing(sqlite3.connect(source, isolation_level=None)) as db:
        ddl = db.execute("SELECT sql FROM sqlite_schema WHERE name='core_feed'").fetchone()[0]
        db.execute("ALTER TABLE core_feed RENAME TO old_feed")
        db.execute(ddl.replace("scenario_seed INTEGER", "scenario_seed TEXT"))
        db.execute("INSERT INTO core_feed SELECT * FROM old_feed")
        db.execute("DROP TABLE old_feed")
    with pytest.raises(ArchiveError, match="scenario_seed"):
        migrate(source, target)
    assert not target.exists()


def test_legacy_does_not_drop_orphaned_decision_support(legacy):
    source, target = legacy
    with closing(sqlite3.connect(source, isolation_level=None)) as db:
        db.execute("INSERT INTO dt_decision_run VALUES('unknown-decision','run')")
    result = migrate(source, target)
    assert any("unknown-decision" in key for key, _ in result["quarantine"])
    with closing(initialize(target)) as db:
        retained = next(row for row in quarantine(db) if "unknown-decision" in row["source_key"])
        assert retained["original"]["run_id"] == "run" and retained["link"] == "unlinked"
