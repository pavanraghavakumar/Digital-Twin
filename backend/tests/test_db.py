"""Real-file v2.4 replay and the 21 named rejections from issue #3."""

import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from aimi.core.db import (
    REVISION,
    StorageError,
    check_pragmas,
    connect,
    initialize,
    schema_counts,
    verify,
)

EVIDENCE = Path(__file__).parents[2] / "fixtures" / "db" / "evidence.sql"


@pytest.fixture
def db(tmp_path):
    with closing(initialize(tmp_path / "db.sqlite")) as db:
        db.executescript(EVIDENCE.read_text(encoding="utf8"))
        yield db


def test_fresh_replay_activation_wal_reader_and_restart(tmp_path):
    path = tmp_path / "file.sqlite"
    with closing(initialize(path)) as db:
        db.executescript(EVIDENCE.read_text(encoding="utf8"))
        assert schema_counts(db) == {"tables": 76, "indexes": 34, "triggers": 85}
        assert db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == REVISION
        assert (
            db.execute("SELECT COUNT(*) FROM pragma_table_list WHERE schema='main' AND strict=1").fetchone()[
                0
            ]
            == 76
        )
        assert (
            db.execute("SELECT count(*) FROM dt_decision_run WHERE decision_id='decision'").fetchone()[0] == 2
        )
        with closing(connect(path)) as reader:
            check_pragmas(reader)
            reader.execute("BEGIN")
            assert reader.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"
            db.executescript("""
              BEGIN IMMEDIATE;
              INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
                SELECT 'new',scope_id,2,starting_snapshot,name,context,package_id,start_xt,start_xt FROM dt_exercise;
              UPDATE dt_exercise_scope SET active_id='new',version=version+1 WHERE id='scope';
              INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES('scope','new',7000,'switch');
              COMMIT;
            """)
            assert reader.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"
            reader.commit()
            assert reader.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "new"
    with closing(initialize(path)) as reopened:
        verify(reopened)
        assert reopened.execute("PRAGMA foreign_key_check").fetchall() == []
        assert reopened.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert [r[0] for r in reopened.execute("SELECT exercise_id FROM dt_activation ORDER BY seq")] == [
            "gen",
            "new",
        ]
        assert [
            r[0]
            for r in reopened.execute(
                """SELECT e.state FROM dt_execution e JOIN dt_decision d ON d.id=e.decision_id
               WHERE d.exercise_id='gen' AND d.primary_run_id=e.run_id ORDER BY e.attempt_no"""
            )
        ] == ["cancelled", "completed"]
        assert tuple(
            reopened.execute("SELECT id,supersedes_id FROM dt_outcome WHERE receipt_seq=5").fetchone()
        ) == ("correction", "observation")


def test_legacy_never_receives_fresh_schema(tmp_path):
    path = tmp_path / "legacy.sqlite"
    with closing(sqlite3.connect(path)) as old:
        old.executescript("CREATE TABLE history(a TEXT); INSERT INTO history VALUES('keep');")
    old_hash = path.read_bytes()
    with pytest.raises(StorageError, match="staged upgrade"):
        initialize(path)
    assert path.read_bytes() == old_hash


def test_bad_settings_and_unsupported_paths(db):
    db.execute("PRAGMA foreign_keys=OFF")
    with pytest.raises(StorageError, match="foreign_keys"):
        check_pragmas(db)
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=DELETE")
    with pytest.raises(StorageError, match="journal_mode"):
        check_pragmas(db)
    for path in (":memory:", "//server/share/db", "file:data?mode=memory"):
        with pytest.raises(StorageError, match="local disk"):
            connect(path)


def test_schema_and_integrity_rechecked(db):
    db.execute("DROP INDEX ix_report_received")
    with pytest.raises(StorageError, match="counts"):
        verify(db)


def batch(name, num, state):
    return f"""INSERT INTO core_feed_batch(id,exercise_id,batch_no,attempt,from_xt,to_xt,lease_owner,
        lease_token,lease_until_at,expected_parts,expected_count,manifest_json,digest,state)
        VALUES ('{name}','gen',{num},2,0,3000,'owner','lease',10000,1,1,'{{}}','digest','{state}')"""


def support(decision, run="run"):
    return f"INSERT INTO dt_decision_run VALUES('{decision}','{run}')"


def decision(name, version="version", prior=None):
    previous = f"'{prior}','revision'" if prior else "NULL,NULL"
    return f"""INSERT INTO dt_decision VALUES('{name}','gen','{version}','compare','run',
        'Training','[]','New evidence','owner',2000,2001,{previous})"""


def start(name, attempt):
    return f"""INSERT INTO dt_execution(id,exercise_id,decision_id,run_id,attempt_no,started_xt,
        started_by,reason,state) VALUES('{name}','gen','decision','run',{attempt},5000,'owner','Test','active')"""


def outcome(prior):
    return f"""INSERT INTO dt_outcome VALUES('duplicate','gen','execution','run','check',
           4000,3,'spare',6,{prior})"""


# Each tuple sets up valid parents first. Deferred FKs are exercised at commit.
CASES = [
    (
        "01_duplicate_feed",
        [],
        "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES('gen','second',99)",
        "UNIQUE constraint failed: core_feed.exercise_id",
    ),
    (
        "02_pending",
        [batch("one", 2, "pending")],
        batch("two", 3, "pending"),
        "UNIQUE constraint failed: core_feed_batch.exercise_id",
    ),
    (
        "03_confirmation",
        [],
        batch("two", 1, "confirmed"),
        "UNIQUE constraint failed: core_feed_batch.exercise_id, core_feed_batch.batch_no",
    ),
    ("04_feed_part", [], "UPDATE core_feed_part SET digest='new'", "APPEND_ONLY"),
    ("05_final_receipt", [], "UPDATE core_feed_receipt SET stream_seq=9", "APPEND_ONLY"),
    (
        "06_scope_pointer",
        [
            "INSERT INTO dt_exercise_scope VALUES('other','EX-OTHER','other-gen',1)",
            """INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
           SELECT 'other-gen','other',1,starting_snapshot,name,context,package_id,start_xt,clock_xt FROM dt_exercise""",
        ],
        "UPDATE dt_exercise_scope SET active_id='other-gen' WHERE id='scope'",
        "FOREIGN KEY constraint failed",
    ),
    ("07_report", [], "UPDATE dt_report SET summary='changed' WHERE id='report'", "APPEND_ONLY"),
    ("08_field", [], "DELETE FROM dt_report_value WHERE report_id='report'", "APPEND_ONLY"),
    ("09_captured_evidence", [], "UPDATE dt_baseline_field SET effective_value='new'", "APPEND_ONLY"),
    ("10_plan_version", [], "UPDATE dt_option_version SET plan_json='[]'", "APPEND_ONLY"),
    (
        "11_primary_version",
        [support("bad")],
        decision("bad", "reference-version"),
        "FOREIGN KEY constraint failed",
    ),
    ("12_bad_evidence", [support("bad"), support("bad", "failed")], decision("bad"), "INVALID_EVIDENCE"),
    ("13_late_support", [], support("decision", "failed"), "SEALED_EVIDENCE"),
    (
        "14_revision_fork",
        [support("next"), decision("next", prior="decision"), support("fork")],
        decision("fork", prior="decision"),
        "UNIQUE constraint failed: dt_decision.supersedes_decision_id",
    ),
    ("15_final_run", [], "UPDATE dt_run SET staff_min=0 WHERE id='run'", "FINAL_RUN"),
    (
        "16_late_activity",
        [],
        "INSERT INTO dt_run_activity(run_id,activity_code,status,staff,staff_min) VALUES('run','late','not_started',1,0)",
        "FINAL_RUN",
    ),
    (
        "17_competing_execution",
        [start("active", 3)],
        start("parallel", 4),
        "UNIQUE constraint failed: dt_execution.exercise_id",
    ),
    (
        "18_duplicate_outcome",
        [],
        outcome("NULL"),
        "UNIQUE constraint failed: dt_outcome.execution_id, dt_outcome.activity_code",
    ),
    (
        "19_correction_fork",
        [],
        outcome("'observation'"),
        "UNIQUE constraint failed: dt_outcome.supersedes_id",
    ),
    ("20_frozen_case", [], "UPDATE dt_case SET changes_json='[]'", "FROZEN_CASE_SET"),
    ("21_audit", [], "DELETE FROM core_audit_event", "APPEND_ONLY"),
]


@pytest.mark.parametrize(
    "setup,mutation,expected", [(s, m, e) for _, s, m, e in CASES], ids=[name for name, *_ in CASES]
)
def test_named_rejections(db, setup, mutation, expected):
    def fingerprint():
        return (list(db.iterdump()), db.execute("SELECT max(seq) FROM core_change_event").fetchone()[0])

    before = fingerprint()
    db.execute("BEGIN IMMEDIATE")
    for sql in setup:
        db.execute(sql)
    with pytest.raises(sqlite3.IntegrityError) as err:
        db.execute(mutation)
        db.commit()
    assert str(err.value) == expected
    db.rollback()
    assert fingerprint() == before
    verify(db)


def test_existing_wrong_revision_remains_byte_identical(tmp_path):
    path = tmp_path / "v23.sqlite"
    with closing(sqlite3.connect(path)) as conn:
        conn.executescript("""
            CREATE TABLE alembic_version (version_num TEXT PRIMARY KEY);
            INSERT INTO alembic_version VALUES('v23');
            CREATE TABLE evidence (name TEXT);
            INSERT INTO evidence VALUES('original');
        """)
    before = path.read_bytes()
    with pytest.raises(StorageError, match="version mismatch"):
        initialize(path)
    assert path.read_bytes() == before
    assert not (tmp_path / "v23.sqlite-wal").exists()


@pytest.mark.parametrize(
    "change",
    [
        "DROP TRIGGER immutable_run; CREATE TRIGGER immutable_run BEFORE UPDATE ON dt_run BEGIN SELECT 1; END;",
        "DROP INDEX ux_first_outcome; CREATE INDEX ux_first_outcome ON dt_outcome(activity_code);",
    ],
)
def test_replaced_schema_guard_cannot_hide_behind_unchanged_counts(db, change):
    original = schema_counts(db)
    db.executescript(change)
    assert schema_counts(db) == original
    with pytest.raises(StorageError, match="schema"):
        verify(db)


def test_offline_fk_violation_is_rejected_on_reopen(tmp_path):
    path = tmp_path / "bad.sqlite"
    with closing(initialize(path)) as conn:
        conn.execute("PRAGMA foreign_keys=OFF")
        conn.execute(
            "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES('missing','test',1)"
        )
    with pytest.raises(StorageError, match="integrity"):
        initialize(path)


@pytest.mark.parametrize("version", [(3, 51, 2), (3, 52, 0)])
def test_unsupported_linked_sqlite_rejected_before_store_creation(monkeypatch, tmp_path, version):
    monkeypatch.setattr(sqlite3, "sqlite_version_info", version)
    target = tmp_path / "blocked.sqlite"
    with pytest.raises(StorageError, match="Linked SQLite"):
        initialize(target)
    assert not target.exists()


def test_invalid_origin_types_and_json_rollback(db):
    for sql in (
        "UPDATE dt_exercise SET data_origin='live'",
        "UPDATE dt_exercise SET committed_seq='not an integer'",
        "UPDATE core_feed SET pause_rules_json='not JSON'",
    ):
        before = list(db.iterdump())
        with pytest.raises(sqlite3.IntegrityError):
            db.execute(sql)
        assert before == list(db.iterdump())
