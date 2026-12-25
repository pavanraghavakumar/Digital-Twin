"""Staged migration of the explicitly documented, anonymised v2.3 profile.

The original v2.3 DDL was not supplied. Unknown profiles are never guessed.
"""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from uuid import NAMESPACE_URL, uuid4, uuid5

from aimi.core.archives.files import (
    ArchiveError,
    BlobStore,
    check_space,
    digest,
    integrity,
    local_file,
    online_backup,
    package_files,
    readonly,
)
from aimi.core.archives.service import active, now
from aimi.core.db import immediate, initialize

from .generations import replay

# Only names in this versioned allow-list can appear in generated SQL.
COPY = """core_user core_role core_permission core_role_permission core_import_batch dt_package
dt_scene dt_asset dt_area dt_record_type dt_field_def dt_source_type dt_source dt_entity
dt_report dt_report_value dt_assumption dt_objective dt_baseline dt_baseline_record
dt_baseline_field dt_option dt_option_version dt_run dt_run_activity dt_comparison
dt_comparison_run dt_receipt_order""".split()

# (target table, removed target fields, explicit legacy fields)
SPECIAL = {
    "dt_exercise": ("dt_exercise", {"scope_id", "generation_no"}, {"code"}),
    "core_audit_event": ("core_audit_event", {"scope_id"}, set()),
    "core_role_assignment": ("core_role_assignment", {"scope_id"}, {"exercise_id"}),
    "core_feed": ("core_feed", {"exercise_id"}, {"exercise_code"}),
    "dt_decision": ("dt_decision", {"primary_run_id"}, set()),
    "dt_decision_run": ("dt_decision_run", set(), set()),
    "legacy_attempt": ("dt_execution", set(), set()),
    "dt_outcome": ("dt_outcome", {"execution_id"}, {"decision_id", "attempt_no"}),
    "legacy_placement": ("dt_placement", set(), set()),
}
PROFILE = 20300


def _columns(db, name):
    return {r["name"]: r["type"].upper() for r in db.execute(f"PRAGMA table_xinfo({name})")}


def _inspect(source, target):
    if source.execute(
        "SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') OR upper(sql) LIKE 'CREATE VIRTUAL TABLE %'"
    ).fetchone():
        raise ArchiveError("Unsupported legacy schema object.")
    if source.execute("PRAGMA user_version").fetchone()[0] != PROFILE:
        raise ArchiveError("Unknown legacy schema. Expected the reviewed synthetic profile 20300.")
    tables = {
        r[0]
        for r in source.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    }
    if tables != set(COPY) | set(SPECIAL):
        raise ArchiveError(f"Unknown or missing legacy tables: {sorted(tables ^ (set(COPY) | set(SPECIAL)))}")
    for name in sorted(tables):
        dest, remove, add = SPECIAL.get(name, (name, set(), set()))
        expected = {k: t for k, t in _columns(target, dest).items() if k not in remove}
        expected.update({k: "INTEGER" if k == "attempt_no" else "TEXT" for k in add})
        actual = _columns(source, name)
        if expected != actual:
            fields = sorted(k for k in expected.keys() | actual.keys() if expected.get(k) != actual.get(k))
            raise ArchiveError(f"Unsupported columns in {name}: {fields}")
    return {name: source.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in sorted(tables)}


def _insert(db, table, row):
    # Keys were checked against the target schema before this transformation.
    db.execute(
        f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' for _ in row)})", tuple(row.values())
    )


def _flag(db, kind, key, reason, raw):
    db.execute(
        "INSERT INTO dt_migration_issue(id,source_key,reason,raw_json) VALUES(?,?,?,?)",
        (str(uuid4()), f"{kind}/{key}", reason, json.dumps(raw, sort_keys=True)),
    )


def quarantine(db):
    """Historical UI adapter. Never assign a variance to an unlinked outcome."""
    results = []
    for row in db.execute("SELECT source_key,reason,raw_json FROM dt_migration_issue ORDER BY rowid"):
        kind = row["source_key"].partition("/")[0]
        results.append(
            {
                "source_key": row["source_key"],
                "reason": row["reason"],
                "source": "legacy",
                "data_origin": "synthetic",
                "link": "unlinked",
                "variance": None,
                "display": "marker/list" if kind in {"placement", "asset"} else "history",
                "original": json.loads(row["raw_json"]),
            }
        )
    return results


def _rows(source, table):
    return [dict(r) for r in source.execute(f"SELECT * FROM {table} ORDER BY rowid")]


def _identities(source, db, operation):
    scopes = {}
    feeds = _rows(source, "core_feed")
    if len(feeds) != 1:
        raise ArchiveError("Expected a single explicitly named legacy feed.")
    feed = feeds[0]
    named = feed.pop("exercise_code")
    exercises = _rows(source, "dt_exercise")
    if sum(r["code"] == named for r in exercises) != 1:
        raise ArchiveError("Legacy feed has no unique exercise.")
    for item in exercises:
        generation = item["id"]
        code = item.pop("code")
        scope = str(uuid5(NAMESPACE_URL, "aimi:exercise:" + generation))
        scopes[generation] = scope
        db.execute(
            "INSERT INTO dt_exercise_scope(id,code,active_id) VALUES(?,?,?)", (scope, code, generation)
        )
        _insert(db, "dt_exercise", item | {"scope_id": scope, "generation_no": 1})
        db.execute(
            "INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES (?,?,?,?)",
            (scope, generation, now(), operation),
        )
        if code == named:
            _insert(db, "core_feed", feed | {"exercise_id": generation})
        else:
            db.execute(
                """INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed,state)
               VALUES(?,?,0,'paused')""",
                (generation, code),
            )

    def map_scope(generation):
        if generation is None:
            return None
        if not generation or generation not in scopes:
            raise ArchiveError("Unknown exercise scope in legacy grants or audit history.")
        return scopes[generation]

    roles = dict(source.execute("SELECT code,scope_kind FROM core_role"))
    for grant in _rows(source, "core_role_assignment"):
        scope_id = map_scope(grant.pop("exercise_id"))
        if roles.get(grant["role_code"]) != ("global" if scope_id is None else "exercise"):
            raise ArchiveError("Legacy grant does not match the role scope.")
        _insert(db, "core_role_assignment", grant | {"scope_id": scope_id})
    for audit in _rows(source, "core_audit_event"):
        _insert(db, "core_audit_event", audit | {"scope_id": map_scope(audit["exercise_id"])})


def _evidence(source, db):
    for link in source.execute("""SELECT r.* FROM dt_decision_run r
          WHERE NOT EXISTS(SELECT 1 FROM dt_decision d WHERE d.id=r.decision_id)"""):
        _flag(db, "decision-support", link["decision_id"], "Original decision is missing.", dict(link))
    for row in _rows(source, "dt_decision"):
        links = [
            dict(r) for r in source.execute("SELECT * FROM dt_decision_run WHERE decision_id=?", (row["id"],))
        ]
        candidates = [
            x["run_id"]
            for x in links
            if db.execute(
                "SELECT 1 FROM dt_run WHERE id=? AND exercise_id=? AND option_version_id=? AND status='succeeded'",
                (x["run_id"], row["exercise_id"], row["option_version_id"]),
            ).fetchone()
        ]
        if len(candidates) != 1 or (
            row["supersedes_decision_id"]
            and not db.execute(
                "SELECT 1 FROM dt_decision WHERE id=?", (row["supersedes_decision_id"],)
            ).fetchone()
        ):
            _flag(
                db,
                "decision",
                row["id"],
                "Primary projection or previous decision is ambiguous.",
                row | {"links": links},
            )
            continue
        for link in links:
            _insert(db, "dt_decision_run", link)
        _insert(db, "dt_decision", row | {"primary_run_id": candidates[0]})
    for row in _rows(source, "legacy_attempt"):
        if not db.execute(
            "SELECT 1 FROM dt_decision WHERE id=? AND primary_run_id=? AND exercise_id=?",
            (row["decision_id"], row["run_id"], row["exercise_id"]),
        ).fetchone():
            _flag(db, "execution", row["id"], "No unique approved projection.", row)
            continue
        _insert(db, "dt_execution", row)
    for row in sorted(_rows(source, "dt_outcome"), key=lambda row: row["receipt_seq"]):
        attempts = db.execute(
            """SELECT id FROM dt_execution WHERE decision_id=? AND exercise_id=? AND run_id=?
            AND (? IS NULL OR attempt_no=?)""",
            (row["decision_id"], row["exercise_id"], row["run_id"], row["attempt_no"], row["attempt_no"]),
        ).fetchall()
        if len(attempts) != 1 or (
            row["supersedes_id"]
            and not db.execute("SELECT 1 FROM dt_outcome WHERE id=?", (row["supersedes_id"],)).fetchone()
        ):
            _flag(db, "outcome", row["id"], "Unlinked outcome. Missing or ambiguous historical attempt.", row)
            continue
        row.pop("decision_id")
        row.pop("attempt_no")
        _insert(db, "dt_outcome", row | {"execution_id": attempts[0][0]})


def _projection(db):
    if db.execute("SELECT 1 FROM dt_report WHERE withdraws_id IS NOT NULL").fetchone():
        raise ArchiveError("The synthetic profile has no withdrawal mapping. Keep the verified original.")
    # Resolve independently for each field, using source event identity for stable ties.
    db.execute("""INSERT INTO dt_entity_field(entity_id,field_code,value,report_id,observed_xt,received_xt)
        SELECT entity_id,field_code,value,id,observed_xt,received_xt FROM (
          SELECT r.entity_id,v.field_code,v.value,r.id,r.observed_xt,r.received_xt,
          row_number() OVER(PARTITION BY r.entity_id,v.field_code
            ORDER BY r.observed_xt DESC,r.received_xt DESC,r.source_event_key DESC) AS pos
          FROM dt_report r JOIN dt_report_value v ON r.id=v.report_id WHERE r.association='resolved'
        ) WHERE pos=1""")
    db.execute("""INSERT INTO dt_entity_state(entity_id,projection_seq,exercise_id,record_type_id,
        area_id,location_id,availability,freshness_observed_xt)
        SELECT e.id,coalesce(r.receipt_seq,0),e.exercise_id,e.record_type_id,e.registered_area_id,
            e.registered_location_id,coalesce(f.value,'unknown'),f.observed_xt FROM dt_entity e
            LEFT JOIN dt_entity_field f ON e.id=f.entity_id AND f.field_code='availability'
            LEFT JOIN dt_report r ON f.report_id=r.id""")


def _convert(source, db, operation, missing_models):
    db.execute("PRAGMA defer_foreign_keys=ON")
    _identities(source, db, operation)
    seals = []
    for table in COPY:
        for row in _rows(source, table):
            if table == "dt_run" and row["status"] in ("succeeded", "failed"):
                seals.append((row["status"], row["id"]))
                row["status"] = "queued"
            _insert(db, table, row)
    db.executemany("UPDATE dt_run SET status=? WHERE id=?", seals)
    _projection(db)
    _evidence(source, db)
    for row in _rows(source, "legacy_placement"):
        asset = db.execute(
            "SELECT 1 FROM dt_asset WHERE package_id=? AND model_key=?", (row["package_id"], row["model_key"])
        ).fetchone()
        count = source.execute(
            "SELECT count(*) FROM legacy_placement WHERE actor_key=? AND scene_id=?",
            (row["actor_key"], row["scene_id"]),
        ).fetchone()[0]
        if not asset or count != 1 or (row["package_id"], row["model_key"]) in missing_models:
            _flag(
                db,
                "placement",
                row["actor_key"],
                "Original model missing or binding ambiguous. Use marker/list.",
                row,
            )
            continue
        _insert(db, "dt_placement", row)


def _report(db):
    def values(sql):
        return [tuple(r) for r in db.execute(sql)]

    return {
        "scope_generations": active(db),
        "evidence": replay(db, active(db)),
        "roster": values("SELECT exercise_id,id,exercise_ref FROM dt_entity ORDER BY id"),
        "projection": values(
            "SELECT entity_id,field_code,value,report_id FROM dt_entity_field ORDER BY entity_id,field_code"
        ),
        "events": values(
            "SELECT exercise_id,seq,received_xt,kind,object_id FROM dt_receipt_order ORDER BY exercise_id,seq"
        ),
        "decisions": values("SELECT id,primary_run_id,decided_by,decided_xt FROM dt_decision ORDER BY id"),
        "references": values("SELECT id FROM dt_option WHERE is_reference=1 ORDER BY id"),
        "quarantine": values("SELECT source_key,reason FROM dt_migration_issue ORDER BY source_key"),
        "counts": {
            r[0]: db.execute(f"SELECT COUNT(*) FROM {r[0]}").fetchone()[0]
            for r in db.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB '[cd][ot]*' ORDER BY name"
            )
        },
    }


def migrate(source_path: Path, target_path: Path, *, checkpoint=lambda _: None):
    """Create a separate verified store. An interrupted attempt never alters the original."""
    source_path = Path(source_path).resolve()
    target_path = Path(target_path).resolve()
    if not source_path.is_file() or target_path.exists() or source_path == target_path:
        raise ArchiveError("A readable legacy source and an unused target are required.")
    if any((folder / "processes.json").exists() for folder in (source_path.parent, target_path.parent)):
        raise ArchiveError("Stop the local demo stack before attempting a migration.")
    target_path.parent.mkdir(parents=True, exist_ok=True)
    check_space(target_path.parent, max(source_path.stat().st_size * 5, 4 * 1024 * 1024))
    operation = str(uuid4())
    with (
        tempfile.TemporaryDirectory(dir=target_path.parent) as parent,
        closing(sqlite3.connect(source_path.as_uri() + "?mode=ro", uri=True)) as live,
    ):
        live.execute("PRAGMA trusted_schema=OFF")
        version = live.execute("PRAGMA data_version").fetchone()[0]
        root = Path(parent)
        backup = root / "baseline.sqlite"
        online_backup(live, backup)
        sha = digest(backup)
        rollback = BlobStore(target_path.parent / "legacy-rollback")
        rollback.put(backup, sha, "legacy-baseline")
        checkpoint("backup")
        staged = root / "next.sqlite"
        with closing(readonly(backup)) as source, closing(initialize(staged)) as db:
            source_counts = _inspect(source, db)
            missing_models = set()
            missing_files = {}
            for asset in source.execute("SELECT * FROM dt_asset"):
                key = asset["package_id"] + "/" + asset["local_path"]
                file = local_file(source_path.parent / "content", key)
                if not file.is_file() or digest(file) != asset["digest"]:
                    missing_models.add((asset["package_id"], asset["model_key"]))
                    missing_files[key] = asset["digest"]
            immediate(db, lambda conn: _convert(source, conn, operation, missing_models))
            for key, sha256 in missing_files.items():
                _flag(
                    db,
                    "asset",
                    key,
                    "Missing historical bytes. Keep the pinned digest and use a marker.",
                    {"key": key, "sha256": sha256},
                )
            integrity(db)
            checkpoint("converted")
            result = _report(db)
            for name in COPY:
                if result["counts"][name] != source_counts[name]:
                    raise ArchiveError(f"Legacy count mismatch for {name}.")
            files = {}
            for pkg in db.execute("SELECT * FROM dt_package"):
                files.update(package_files(db, pkg))
            # Historical identities stay in the catalogue. Never claim a successful
            # full replay or archive when the pinned file itself is unavailable.
            for key in missing_files:
                files.pop(key, None)
            for key, expected in files.items():
                original = local_file(source_path.parent / "content", key)
                if not original.is_file() or digest(original) != expected:
                    raise ArchiveError(f"Pinned package file missing or changed for {key}.")
                destination = local_file(target_path.parent / "content", key)
                if destination.exists():
                    if digest(destination) != expected:
                        raise ArchiveError(f"Conflicting historical package for {key}.")
                else:
                    BlobStore.copy(original, destination, expected, key)
            db.execute(
                """INSERT INTO core_recovery(operation_id,action,scope_versions_json,stage,outcome,updated_at)
                 VALUES(?,'migrate',?,'complete',?,?)""",
                (
                    operation,
                    json.dumps(active(db)),
                    json.dumps({"rollback_sha256": sha, "source_counts": source_counts, "files": files}),
                    now(),
                ),
            )
            result = _report(db)
            online_backup(db, root / "trial.sqlite")
        with closing(initialize(root / "trial.sqlite")) as trial, closing(initialize(staged)) as reopened:
            for db in (trial, reopened):
                if _report(db) != result:
                    raise ArchiveError("Reopened migration or restore did not reconcile with staging.")
        checkpoint("verified")
        if live.execute("PRAGMA data_version").fetchone()[0] != version:
            raise ArchiveError("The source has changed. Stop all programs and restart migration.")
        os.link(staged, target_path)  # Atomic no-clobber publication on the same local filesystem.
        return result | {
            "data_origin": "synthetic",
            "source_counts": source_counts,
            "rollback_sha256": sha,
            "files": files,
            "missing_files": missing_files,
            "operation_id": operation,
        }
