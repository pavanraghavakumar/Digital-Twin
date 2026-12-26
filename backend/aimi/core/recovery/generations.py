"""Stage a generation from immutable evidence without mutating existing history.

Independent scope, account, role, audit, package and scene identities are retained.
Operational IDs and declared FK columns are changed together. SQL identifiers
come only from the application schema after its live fingerprint is verified.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import time
from collections import defaultdict
from dataclasses import dataclass
from uuid import uuid4

from aimi.core.archives.files import ArchiveError

# Parent selectors for child tables without their own exercise_id.
CHILDREN = {
    "core_feed_part": ("batch_id", "core_feed_batch"),
    "core_feed_receipt": ("batch_id", "core_feed_batch"),
    "dt_location": ("area_id", "dt_area"),
    "dt_report_value": ("report_id", "dt_report"),
    "dt_entity_field": ("entity_id", "dt_entity"),
    "dt_conflict": ("entity_id", "dt_entity"),
    "dt_conflict_report": ("conflict_id", "dt_conflict"),
    "dt_assumption": ("entity_id", "dt_entity"),
    "dt_baseline_record": ("baseline_id", "dt_baseline"),
    "dt_baseline_field": ("baseline_id", "dt_baseline"),
    "dt_option_version": ("option_id", "dt_option"),
    "dt_recommendation_option": ("recommendation_id", "dt_recommendation"),
    "dt_case": ("case_set_id", "dt_case_set"),
    "dt_injection": ("event_template_id", "dt_event_template"),
    "dt_batch_option": ("batch_id", "dt_batch"),
    "dt_run_activity": ("run_id", "dt_run"),
    "dt_comparison_run": ("comparison_id", "dt_comparison"),
    "dt_decision_run": ("decision_id", "dt_decision"),
    "dt_story_binding": ("run_id", "dt_run"),
}
ORDER = """dt_exercise core_feed core_feed_batch core_feed_part core_feed_receipt
dt_package_update dt_area dt_location dt_record_type dt_source dt_entity dt_report
dt_report_value dt_entity_field dt_entity_state dt_state_change dt_conflict
dt_conflict_report dt_assumption dt_objective dt_activity_template dt_baseline
dt_baseline_record dt_baseline_field dt_generation dt_option dt_option_version
dt_case_set dt_case dt_event_template dt_injection dt_injection_context dt_batch dt_batch_option dt_run
dt_run_activity dt_rehearsal dt_comparison dt_comparison_run dt_decision_run
dt_decision dt_execution dt_outcome dt_review_note dt_receipt_order dt_position
dt_story_binding dt_adversary_run dt_batch_cancellation dt_recommendation dt_recommendation_option core_task""".split()


def _rows(db, generation):
    tables = {}
    legacy = db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == "v24_initial"
    # Read decisions before their children, but insert the links before the seal.
    for name in [x for x in ORDER if x != "dt_decision_run"] + ["dt_decision_run"]:
        if legacy and name in (
            "dt_injection_context",
            "dt_adversary_run",
            "dt_batch_cancellation",
            "dt_recommendation",
            "dt_recommendation_option",
        ):
            tables[name] = []
            continue
        if name in CHILDREN:
            key, parent = CHILDREN[name]
            ids = [r["id"] for r in tables[parent]]
            sql = f"SELECT * FROM {name} WHERE {key} IN (SELECT value FROM json_each(?)) ORDER BY rowid"
            parameter = json.dumps(ids)
        else:
            key = "id" if name == "dt_exercise" else "exercise_id"
            sql = f"SELECT * FROM {name} WHERE {key}=? ORDER BY rowid"
            parameter = generation
        tables[name] = [dict(row) for row in db.execute(sql, (parameter,))]
    if not tables["dt_exercise"]:
        raise ArchiveError("Generation missing from snapshot.")
    return tables


def _foreign_keys(db: sqlite3.Connection, tables: dict):
    # Composite keys can repeat a field, but the mapped identity has one owner.
    keys = {}
    for name, rows in tables.items():
        if rows:
            keys[name] = {
                r["from"]: r["table"]
                for r in db.execute(f"PRAGMA foreign_key_list({name})")
                if r["table"] in ORDER and r["to"] == "id"
            }
            # Composite FKs often point to a parent tuple rather than directly to id.
            for column, table in {
                "exercise_id": "dt_exercise",
                "run_id": "dt_run",
                "entity_id": "dt_entity",
                "baseline_id": "dt_baseline",
            }.items():
                if column in rows[0]:
                    keys[name][column] = table
    return keys


# Each receipt is polymorphic. Resolve by kind even when two legacy tables use the same text key.
RECEIPT_TABLE = {
    "report": "dt_report",
    "assumption": "dt_assumption",
    "baseline": "dt_baseline",
    "comparison": "dt_comparison",
    "decision": "dt_decision",
    "execution": "dt_execution",
    "note": "dt_review_note",
}


def _digest(value):
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def _verify_projections(tables):
    """Check the immutable portable evidence before allocating new operational IDs.

    Older imported projections may omit the frozen format and are checked by the
    archive checksum, relational evidence and replay instead.
    """
    runs = {row["id"]: row for row in tables["dt_run"]}
    activities = defaultdict(list)
    for item in sorted(tables["dt_run_activity"], key=lambda r: r["activity_code"]):
        activities[item["run_id"]].append(
            {k: v for k, v in item.items() if k not in ("run_id", "delay_event_id")}
        )
    waiting = {}
    for task in tables["core_task"]:
        if task["kind"] != "dt.run" or task["status"] not in ("queued", "running"):
            continue
        payload = json.loads(task["payload_json"])
        key = payload.get("run_id") if isinstance(payload, dict) else None
        if (
            not isinstance(key, str)
            or key not in runs
            or key in waiting
            or runs[key]["status"] not in ("queued", "running")
        ):
            raise ArchiveError("Queued projection does not identify one active archived run.")
        waiting[key] = payload
    for key, row in runs.items():
        data = json.loads(row["inputs_json"])
        if not isinstance(data, dict) or "conditions" not in data:
            if key in waiting or row["engine_version"] == "readiness-1":
                raise ArchiveError("Projection is missing its frozen inputs.")
            continue
        c = json.loads(row["conditions_json"])
        if (
            not isinstance(c, dict)
            or _digest(data) != row["input_sha256"]
            or c != data["conditions"]
            or _digest(c) != row["conditions_sha256"]
            or c.get("engine_version") != row["engine_version"]
            or c.get("package_id") != row["package_id"]
            or c.get("scene_id") != row["scene_id"]
            or c.get("horizon_xt") != row["horizon_xt"]
        ):
            raise ArchiveError("Archived projection inputs or conditions changed.")
        if row["status"] in ("queued", "running"):
            job = waiting.get(key)
            if (
                not job
                or job.get("input_sha256") != row["input_sha256"]
                or job.get("data") != {k: data.get(k) for k in ("conditions", "plan", "availability")}
            ):
                raise ArchiveError("Archived task does not match its frozen projection.")
        if row["status"] == "succeeded":
            result = dict(
                activities=activities[key],
                staff_min=row["staff_min"],
                completion_xt=row["completion_xt"],
                objective_met=bool(row["objective_met"]),
                failure_reasons=json.loads(row["failure_reasons_json"] or "[]"),
            )
            if _digest(result) != row["result_sha256"]:
                raise ArchiveError("Archived projection result or milestones changed.")


def _validate_links(tables: dict, links: dict, db):
    keys = {name: {row["id"] for row in rows if "id" in row} for name, rows in tables.items()}
    for name, rows in tables.items():
        for row in rows:
            for field, parent in links[name].items():
                if row[field] is not None and row[field] not in keys[parent]:
                    raise ArchiveError(f"Cross-generation link in {name}.{field}.")
    _verify_projections(tables)
    for r in tables["dt_receipt_order"]:
        owner = RECEIPT_TABLE.get(r["kind"])
        if owner is not None and r["object_id"] not in keys[owner]:
            # A migrated receipt may refer to an ambiguous approval held in
            # quarantine. Never bind it to an unrelated active decision.
            source = f"{r['kind']}/{r['object_id']}"
            if not db.execute("SELECT 1 FROM dt_migration_issue WHERE source_key=?", (source,)).fetchone():
                raise ArchiveError("Receipt points outside the archived exercise.")
    for table in ("dt_baseline", "dt_run"):
        for row in tables[table]:
            if row["package_id"] != tables["dt_exercise"][0]["package_id"]:
                raise ArchiveError(f"{table} package does not belong to the archived generation.")


def replay(db: sqlite3.Connection, scopes: dict[str, str]) -> dict:
    """Verify original receipt order, evidence and an offline decision/activity playback."""
    result = {}
    for scope, generation in scopes.items():
        tables = _rows(db, generation)
        _validate_links(tables, _foreign_keys(db, tables), db)
        runs = {r["id"]: r for r in tables["dt_run"]}
        evidence = {(r["decision_id"], r["run_id"]) for r in tables["dt_decision_run"]}
        comparisons = {r["id"]: r["reference_run_id"] for r in tables["dt_comparison"]}
        members = {(r["comparison_id"], r["run_id"]) for r in tables["dt_comparison_run"]}
        for decision in tables["dt_decision"]:
            primary = decision["primary_run_id"]
            comparison = decision["comparison_id"]
            if (decision["id"], primary) not in evidence or runs[primary]["option_version_id"] != decision[
                "option_version_id"
            ]:
                raise ArchiveError("Decision is missing its original primary projection.")
            for decision_id, run in evidence:
                if decision_id == decision["id"] and (
                    runs[run]["status"] != "succeeded"
                    or (run != comparisons[comparison] and (comparison, run) not in members)
                ):
                    raise ArchiveError("Decision has inconsistent comparison evidence.")
        ordered = sorted(tables["dt_receipt_order"], key=lambda r: r["seq"])
        if ordered and ordered[-1]["seq"] > tables["dt_exercise"][0]["committed_seq"]:
            raise ArchiveError("Receipt order exceeds the archived sequence.")
        # Reconstruct the effective outcome at each receipt. Superseding rows are immutable.
        latest = {}
        reports = {r["id"]: r["receipt_seq"] for r in tables["dt_report"]}
        for event in sorted(tables["dt_outcome"], key=lambda r: r["receipt_seq"]):
            key = (event["execution_id"], event["activity_code"])
            if (
                latest.get(key) != event["supersedes_id"]
                or reports[event["source_report_id"]] != event["receipt_seq"]
            ):
                raise ArchiveError("Outcome revision chain or source receipt is inconsistent.")
            latest[key] = event["id"]
        frames = sorted(
            tables["dt_run_activity"], key=lambda r: (r["run_id"], r["start_xt"] or 0, r["activity_code"])
        )
        state = [
            ordered,
            frames,
            tables["dt_decision"],
            tables["dt_report"],
            list(latest.values()),
            tables["dt_review_note"],
        ]
        result[scope] = {
            "counts": {k: len(v) for k, v in tables.items()},
            "replay_sha256": hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest(),
        }
    return result


@dataclass
class Candidate:
    scope: str
    generation: str
    tables: dict
    running_elapsed_ms: int | None = None

    @classmethod
    def stage(cls, source, scope, generation):
        tables = _rows(source, generation)
        links = _foreign_keys(source, tables)
        _validate_links(tables, links, source)
        exercise = tables["dt_exercise"][0]
        if exercise["scope_id"] != scope:
            raise ArchiveError("Generation does not belong to the selected exercise.")
        elapsed = None
        if exercise["clock_state"] == "running":
            # The copy contains the durable reservation at capture, before any
            # staging or verification updates to the live journal. Keep the
            # elapsed portion of the running interval, excluding archive age.
            capture = source.execute(
                """SELECT updated_at FROM core_recovery r, json_each(r.scope_versions_json) s
                   WHERE r.stage='capturing' AND s.key=?
                   AND json_extract(s.value,'$.previous')=?""",
                (scope, generation),
            ).fetchone()
            if capture is None:
                raise ArchiveError("The running clock has no verified capture time.")
            elapsed = max(0, capture[0] - exercise["clock_anchor_at"])
        keys = {
            name: {row["id"]: str(uuid4()) for row in rows if "id" in row} for name, rows in tables.items()
        }
        references = {}
        for mapping in keys.values():
            for old, new in mapping.items():
                references[old] = new if old not in references else None

        def rebind(value):
            if isinstance(value, str):
                return references.get(value) or value
            if isinstance(value, list):
                return [rebind(v) for v in value]
            if isinstance(value, dict):
                return {k: rebind(v) for k, v in value.items()}
            return value

        for name, rows in tables.items():
            for r in rows:
                if "id" in r:
                    r["id"] = keys[name][r["id"]]
                for column, parent in links[name].items():
                    if r[column] is not None:
                        r[column] = keys[parent][r[column]]
                if name == "dt_baseline":
                    r["evidence_gaps_json"] = json.dumps(rebind(json.loads(r["evidence_gaps_json"])))
                if name == "dt_baseline_field":
                    for field in ("evidence_json", "excluded_ids_json"):
                        r[field] = json.dumps(rebind(json.loads(r[field])), separators=(",", ":"))
                if name == "dt_receipt_order":
                    owner = RECEIPT_TABLE.get(r["kind"])
                    r["object_id"] = (
                        keys[owner].get(r["object_id"], r["object_id"]) if owner else rebind(r["object_id"])
                    )
                if name in ("dt_generation", "dt_option_version"):
                    field = "inputs_json" if name == "dt_generation" else "rationale_json"
                    if r[field]:
                        meta = json.loads(r[field])
                        if isinstance(meta, dict) and meta.get("reference_version_id"):
                            old = meta["reference_version_id"]
                            if old not in keys["dt_option_version"]:
                                raise ArchiveError(
                                    "Saved reference version is outside the archived exercise."
                                )
                            meta["reference_version_id"] = keys["dt_option_version"][old]
                        if name == "dt_generation" and isinstance(meta, dict) and "conditions" in meta:
                            for link in ("baseline_id", "objective_id"):
                                meta["conditions"][link] = r[link]
                        r[field] = json.dumps(meta, separators=(",", ":"))
                if name == "dt_run" and r["status"] == "running":
                    r["status"] = "queued"
                if name == "core_task" and r["status"] in ("queued", "running"):
                    payload = json.loads(r["payload_json"])
                    if r["kind"] == "dt.run":
                        # Keep the hashed inputs byte-for-byte. The local job and row links
                        # change together. A monotonic epoch cannot survive a host restart.
                        payload["run_id"] = keys["dt_run"][payload["run_id"]]
                        payload["submitted_ns"] = time.monotonic_ns()
                        r["dedupe_key"] = "run:" + payload["run_id"]
                    elif r["kind"] == "dt.adversary":
                        payload["run_id"] = keys["dt_adversary_run"][payload["run_id"]]
                        r["dedupe_key"] = "adversary:" + payload["run_id"]
                    else:
                        payload = rebind(payload)
                    r.update(
                        status="queued",
                        lease_token=None,
                        lease_until_at=None,
                        payload_json=json.dumps(payload, separators=(",", ":")),
                    )
                if name == "core_feed_batch" and r["state"] == "pending":
                    r["state"] = "cancelled"
                if name == "core_feed" and r["state"] in ("pausing", "awaiting_confirmation"):
                    r["state"] = "paused"
                    if exercise["clock_state"] == "feed":
                        exercise["clock_state"] = "paused"
        return cls(scope, keys["dt_exercise"][generation], tables, elapsed)

    def insert(self, db):
        """Load the staged graph. Deferred constraints are checked on the outer commit."""
        if self.running_elapsed_ms is not None:
            self.tables["dt_exercise"][0]["clock_anchor_at"] = (
                time.time_ns() // 1_000_000 - self.running_elapsed_ms
            )
        self.tables["dt_exercise"][0]["generation_no"] = db.execute(
            "SELECT MAX(generation_no)+1 FROM dt_exercise WHERE scope_id=?", (self.scope,)
        ).fetchone()[0]
        freezes = []
        by_run = defaultdict(list)
        for activity in self.tables["dt_run_activity"]:
            by_run[activity["run_id"]].append(activity)
        for name in ORDER:
            if name == "dt_run_activity":
                continue
            rows = self.tables[name]
            if not rows:
                continue
            columns = list(rows[0])
            statement = f"INSERT INTO {name} ({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})"
            for source in rows:
                row = source.copy()
                if name == "dt_case_set" and row["frozen_at"] is not None:
                    freezes.append((row["frozen_at"], row["id"]))
                    row["frozen_at"] = None
                if name != "dt_run":
                    db.execute(statement, tuple(row.values()))
                    continue
                # A failed attempt and its retry share a partial unique index. Finish
                # the first run before inserting its successor, including activities.
                status = row["status"]
                if status in ("succeeded", "failed"):
                    row["status"] = "queued"
                db.execute(statement, tuple(row.values()))
                activities = by_run[row["id"]]
                if activities:
                    fields = list(activities[0])
                    sql = f"INSERT INTO dt_run_activity ({','.join(fields)}) VALUES ({','.join('?' for _ in fields)})"
                    db.executemany(sql, [tuple(item.values()) for item in activities])
                if status != row["status"]:
                    db.execute("UPDATE dt_run SET status=? WHERE id=?", (status, row["id"]))
        db.executemany("UPDATE dt_case_set SET frozen_at=? WHERE id=?", freezes)
