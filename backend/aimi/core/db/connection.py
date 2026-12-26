"""On-disk SQLite admission and the fresh-store migration boundary."""

import os
import sqlite3
from contextlib import closing
from functools import cache
from pathlib import Path

REVISION = "v24_analysis"
PREVIOUS = "v24_initial"
EXPECTED_COUNTS = {"tables": 76, "indexes": 34, "triggers": 85}
BASE_COUNTS = {"tables": 71, "indexes": 32, "triggers": 65}
PRAGMAS = {
    "foreign_keys": 1,
    "journal_mode": "wal",
    "synchronous": 2,
    "busy_timeout": 5000,
    "trusted_schema": 0,
}


class StorageError(RuntimeError):
    """The current store may not be used by this build."""


def _local(path: str | Path) -> Path:
    if str(path) in ("", ":memory:") or str(path).startswith(("//", "\\\\", "file:")):
        raise StorageError("Use a regular file on local disk for SQLite WAL")
    target = Path(path).resolve()
    if os.name == "nt":
        from ctypes import windll

        if target.drive.startswith("\\\\") or windll.kernel32.GetDriveTypeW(target.anchor) == 4:
            raise StorageError("SQLite WAL requires local storage, not a mapped drive")
    elif Path("/proc/self/mountinfo").is_file():
        # Linux bind mounts may hide NFS or SMB under an ordinary path.
        mounts = Path("/proc/self/mountinfo").read_text().splitlines()
        mounted = [
            (Path(s.split()[4].replace(r"\040", " ")), s.partition(" - ")[2].split()[0]) for s in mounts
        ]
        fs = max(((len(m.parts), fs) for m, fs in mounted if target.is_relative_to(m)), default=(0, ""))[1]
        if fs in {"nfs", "nfs4", "cifs", "smb3", "fuse.sshfs", "9p"}:
            raise StorageError("SQLite WAL requires a local filesystem")
    return target


def check_pragmas(db: sqlite3.Connection) -> None:
    for name, expected in PRAGMAS.items():
        if db.execute(f"PRAGMA {name}").fetchone()[0] != expected:
            raise StorageError(f"SQLite cannot enforce {name}={expected} on this volume")


def _check_runtime() -> None:
    version = sqlite3.sqlite_version_info
    if version < (3, 51, 3) or version == (3, 52, 0):
        raise StorageError("Linked SQLite must be at least 3.51.3, excluding 3.52.0")


def connect(path: str | Path, *, exclusive_lease: bool = False) -> sqlite3.Connection:
    """Caller owns the returned connection. Use contextlib.closing, even on Windows."""
    _check_runtime()
    if exclusive_lease and sqlite3.threadsafety != 3:
        raise StorageError("SQLite connection handoff requires serialized threading mode")
    db = sqlite3.connect(_local(path), isolation_level=None, timeout=5, check_same_thread=not exclusive_lease)
    try:
        db.row_factory = sqlite3.Row
        for name, value in PRAGMAS.items():
            db.execute(f"PRAGMA {name} = {value}").fetchone()
        check_pragmas(db)
        # A receipt seals a snapshot after its children have been inserted. Apply
        # the guard to all application writers, including existing v2.4 stores,
        # without changing the fingerprint of previously verified archives.
        if db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='dt_receipt_order'"
        ).fetchone():
            for table in ("dt_baseline_record", "dt_baseline_field"):
                db.execute(f"""CREATE TEMP TRIGGER seal_{table} BEFORE INSERT ON main.{table}
                    WHEN EXISTS(SELECT 1 FROM dt_baseline b JOIN dt_receipt_order r
                        ON r.exercise_id=b.exercise_id AND r.kind='baseline' AND r.object_id=b.id
                        WHERE b.id=NEW.baseline_id)
                    BEGIN SELECT RAISE(ABORT,'Baseline is sealed'); END""")
            db.execute("""CREATE TEMP TRIGGER seal_comparison BEFORE INSERT ON main.dt_comparison_run
                WHEN EXISTS(SELECT 1 FROM dt_comparison c JOIN dt_receipt_order r
                    ON r.exercise_id=c.exercise_id AND r.kind='comparison' AND r.object_id=c.id
                    WHERE c.id=NEW.comparison_id)
                OR EXISTS(SELECT 1 FROM dt_decision WHERE comparison_id=NEW.comparison_id)
                BEGIN SELECT RAISE(ABORT,'Comparison is sealed'); END""")
            for table in ("dt_comparison", "dt_comparison_run"):
                for operation in ("UPDATE", "DELETE"):
                    db.execute(f"""CREATE TEMP TRIGGER protect_{table}_{operation}
                        BEFORE {operation} ON main.{table}
                        BEGIN SELECT RAISE(ABORT,'Comparison is sealed'); END""")
        return db
    except BaseException:
        db.close()
        raise


def schema_counts(db: sqlite3.Connection) -> dict[str, int]:
    objects = db.execute(
        "SELECT type, count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' "
        "AND name != 'alembic_version' AND sql IS NOT NULL GROUP BY type"
    )
    counts = dict(objects)
    return {
        "tables": counts.get("table", 0),
        "indexes": counts.get("index", 0),
        "triggers": counts.get("trigger", 0),
    }


def _migration_root() -> Path:
    installed = Path(__file__).parent / "migrations"
    return installed if installed.is_dir() else Path(__file__).parents[3] / "migrations"


@cache
def analysis_ddl() -> tuple[str, ...]:
    statements = []
    for name in ("batches", "adversary"):
        source = (Path(__file__).parents[2] / "dt" / name / "schema.sql").read_text("utf8")
        statement = ""
        for line in source.splitlines(keepends=True):
            if not statement and (not line.strip() or line.lstrip().startswith("--")):
                continue
            statement += line
            if sqlite3.complete_statement(statement):
                statements.append(statement.strip().removesuffix(";").replace(" IF NOT EXISTS ", " ", 1))
                statement = ""
        if statement.strip():
            raise StorageError("Incomplete extension statement")
    return tuple(statements)


@cache
def _declared_objects(revision: str = REVISION) -> frozenset[str]:
    """Read the installed baseline without executing any DDL against an existing store."""
    source = (_migration_root() / "v24_initial.sql").read_text(encoding="utf-8")
    objects = set()
    statement = ""
    for line in source.splitlines(keepends=True):
        if statement or line.startswith("CREATE "):
            statement += line
            if sqlite3.complete_statement(statement):
                objects.add(statement.strip().removesuffix(";"))
                statement = ""
    if statement.strip() or len(objects) != sum(BASE_COUNTS.values()):
        raise StorageError("Incomplete v2.4 schema in this build")
    if revision == REVISION:
        objects.update(analysis_ddl())
    return frozenset(objects)


def _verify_schema(db: sqlite3.Connection, revision: str = REVISION) -> None:
    if not db.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='alembic_version'").fetchone():
        raise StorageError("Unversioned store. Stop applications, back up, and use the staged upgrade.")
    if [r[0] for r in db.execute("SELECT version_num FROM alembic_version")] != [revision]:
        raise StorageError("Database version mismatch. Use a compatible build or the staged upgrade.")
    if (
        schema_counts(db) != (BASE_COUNTS if revision == PREVIOUS else EXPECTED_COUNTS)
        or db.execute(
            """SELECT name FROM pragma_table_list WHERE schema='main' AND type='table'
           AND name NOT LIKE 'sqlite_%' AND name!='alembic_version' AND strict=0"""
        ).fetchone()
    ):
        raise StorageError("Unexpected v2.4 object counts or non-STRICT table")
    actual = {
        sql.replace("\r\n", "\n")
        for (sql,) in db.execute(
            "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' "
            "AND name != 'alembic_version'"
        )
    }
    if actual != _declared_objects(revision):
        raise StorageError("Unexpected v2.4 schema definition. Inspect the store before opening it.")


def verify(db: sqlite3.Connection) -> None:
    """Inspect application tables separately from Alembic metadata."""
    check_pragmas(db)
    _verify_schema(db)
    if [r[0] for r in db.execute("PRAGMA integrity_check")] != ["ok"] or db.execute(
        "PRAGMA foreign_key_check"
    ).fetchone():
        raise StorageError("Database integrity check failed. Recover a verified archive.")


def _migrate(path: Path) -> None:
    # A verified existing store needs neither Alembic nor an ORM at process startup.
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine
    from sqlalchemy.pool import NullPool

    config = Config()
    config.set_main_option("script_location", str(_migration_root()).replace("%", "%%"))
    engine = create_engine("sqlite://", creator=lambda: connect(path), poolclass=NullPool)
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            fresh = not connection.exec_driver_sql("SELECT 1 FROM sqlite_schema LIMIT 1").first()
            if not fresh:
                db = connection.connection.driver_connection
                # Recheck inside the writer lock, including the concurrent-start case.
                if db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == REVISION:
                    verify(db)
                    connection.commit()
                    return
                _verify_schema(db, PREVIOUS)
                if (
                    db.execute("PRAGMA integrity_check").fetchone()[0] != "ok"
                    or db.execute("PRAGMA foreign_key_check").fetchone()
                ):
                    raise StorageError("Refusing to upgrade damaged storage")
            config.attributes["connection"] = connection
            command.upgrade(config, "head")
            verify(connection.connection.driver_connection)
            connection.commit()
    finally:
        engine.dispose()


def initialize(path: str | Path, *, create: bool = True) -> sqlite3.Connection:
    """Verify an existing v2.4 store. Only a provisioning caller may create a new store."""
    _check_runtime()
    target = _local(path)
    if create:
        target.parent.mkdir(parents=True, exist_ok=True)
    empty = True
    upgrade = False
    if target.exists() and target.stat().st_size:
        # Inspect first without changing the journal mode of a legacy store.
        with closing(sqlite3.connect(target.as_uri() + "?mode=ro", uri=True)) as probe:
            probe.execute("PRAGMA trusted_schema = OFF")
            probe.execute("BEGIN")
            empty = probe.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchone() is None
            if not empty:
                versioned = probe.execute(
                    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='alembic_version'"
                ).fetchone()
                upgrade = bool(
                    versioned
                    and [r[0] for r in probe.execute("SELECT version_num FROM alembic_version")] == [PREVIOUS]
                )
                _verify_schema(probe, PREVIOUS if upgrade else REVISION)
    if empty:
        if not create:
            raise StorageError("Select an initialized v2.4 database.")
    if empty or upgrade:
        _migrate(target)
    db = connect(target)
    try:
        verify(db)
        return db
    except BaseException:
        db.close()
        raise
