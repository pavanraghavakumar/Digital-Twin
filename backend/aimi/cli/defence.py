"""Offline, opt-in replacement of the original bundled training generations.

Stop the application and workers first. Run without --apply to inspect eligibility.
Publication starts fresh generations. The old generations stay in the database and
in a verified pre-change archive. No decision or approval transfers to a new one.
"""

import json
import sqlite3
import warnings
from argparse import ArgumentParser
from contextlib import closing, contextmanager
from datetime import datetime
from getpass import GetPassWarning, getpass
from pathlib import Path
from uuid import uuid4

from aimi.core.admin.provision import MARKER
from aimi.core.archives.files import ArchiveError
from aimi.core.archives.service import ArchiveStore, discard_pending_files, journal
from aimi.core.auth import revoke_sessions, verify_password
from aimi.core.auth.session import IDLE_MS, next_failure
from aimi.core.db import Conflict, StorageError, audit, connect, immediate, verify
from aimi.core.db.connection import _local, _verify_schema
from aimi.core.db.transaction import utc_ms
from aimi.core.http import Problem
from aimi.core.permissions import SERVICE_ID, authorize
from aimi.core.permissions.migration import BINDINGS
from aimi.dt import packages
from aimi.dt.information.connections import path_for

from .collection import INSTALLER, _original_roles
from .defence_hashes import EARLIER, PINS, TARGET

ROLE = "PLATFORM_ADMIN"
DENIED = "Administrator authentication or permission check failed."
OPTIONAL = {"EX-AIR-01", "EX-PORT-01", "EX-LANTERN-01"}
ANCHORS = {"EX-NORTH-01", "EX-YARD-01"}


class Refused(RuntimeError):
    """An actionable refusal with no credentials or private record values."""


@contextmanager
def _reader(path):
    if path.is_symlink() or path.is_junction() or not path.is_file() or path.stat().st_nlink != 1:
        raise Refused("Select an existing local database without links.")
    # Include committed WAL pages. Neither initialize nor migrate the selected database.
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        yield db


def _blockers(db, own=""):
    now = utc_ms()
    checks = (
        (
            "active sessions",
            """SELECT 1 FROM core_session WHERE revoked_at IS NULL
          AND expires_at>? AND last_seen_at>?""",
            (now, now - IDLE_MS),
        ),
        (
            "archive or recovery",
            """SELECT 1 FROM core_recovery WHERE operation_id<>?
          AND stage IN ('capturing','restoring','committed','collecting')""",
            (own,),
        ),
        (
            "running clock",
            """SELECT 1 FROM dt_exercise_scope s JOIN dt_exercise e
          ON s.active_id=e.id WHERE e.clock_state<>'paused'""",
            (),
        ),
        (
            "background work",
            """SELECT 1 FROM core_task WHERE status IN ('queued','running')
          AND (exercise_id IS NULL OR exercise_id IN (SELECT active_id FROM dt_exercise_scope))""",
            (),
        ),
    )
    result = [reason for reason, query, args in checks if db.execute(query, args).fetchone()]
    for reason, table, condition in (
        ("feed", "core_feed", "state<>'paused'"),
        ("feed delivery", "core_feed_batch", "state='pending'"),
        ("execution", "dt_execution", "state='active'"),
        ("simulation", "dt_run", "status IN ('queued','running')"),
        ("model run", "dt_adversary_run", "status IN ('queued','running')"),
    ):
        if db.execute(
            f"SELECT 1 FROM {table} a JOIN dt_exercise_scope s ON s.active_id=a.exercise_id WHERE {condition}"
        ).fetchone():
            result.append(reason)
    return result


def _manifest_hash(manifest):
    return packages.digest(json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode())


def _package_state(code, row):
    stamp = row["package_version"], row["sha256"], _manifest_hash(json.loads(row["manifest_json"]))
    if row["package_id"] != "p-" + row["sha256"]:
        return "custom"
    if stamp == (TARGET, *PINS[code][3:]):
        return "current"
    if stamp in (PINS[code][:3], EARLIER.get(code)):
        return "eligible"
    return "custom"


def _inventory(db, path, codes):
    # Inspect only generation keys. Business records are never copied into training archives.
    journal_path = path_for(path)
    mapped = set()
    if journal_path.exists() or journal_path.is_symlink():
        with _reader(journal_path) as info:
            mapped = {
                r[0]
                for r in info.execute(
                    "SELECT generation FROM info_head UNION SELECT generation FROM info_source"
                )
            }
    inventory = {}
    for r in db.execute(
        """SELECT s.code,s.id,s.active_id,s.version scope_version,e.version,e.name,e.context,
           e.start_xt,e.clock_xt,e.committed_seq,e.status,e.has_external_source,e.starting_snapshot,
           p.code source,p.id package_id,p.package_version,p.sha256,p.manifest_json,
           EXISTS(SELECT 1 FROM dt_package a WHERE a.code=s.code AND a.package_version=?) installed
           FROM dt_exercise_scope s JOIN dt_exercise e ON s.active_id=e.id AND s.id=e.scope_id
           JOIN dt_package p ON e.package_id=p.id ORDER BY s.code""",
        (TARGET,),
    ):
        code = r["code"]
        if code not in codes:
            continue
        state = _package_state(code, r)
        if r["source"] != code or r["starting_snapshot"] != r["package_id"]:
            state = "custom"
        elif state == "eligible" and r["installed"]:
            state = "target version already installed"
        elif state == "eligible" and (r["has_external_source"] or r["active_id"] in mapped):
            state = "protected business records"
        inventory[code] = dict(r) | {"state": state}
    return inventory


def _demo_seats(db, inventory, additions):
    """Require the original installer, provisioned identities and unbroken grant history."""
    if not additions:
        return ()
    for code in additions:
        if db.execute(
            """SELECT 1 FROM dt_exercise_scope WHERE code=? COLLATE NOCASE UNION ALL
               SELECT 1 FROM dt_package WHERE code=? COLLATE NOCASE OR sha256=?""",
            (code, code, PINS[code][3]),
        ).fetchone():
            raise Refused(f"Existing scope or package collides with {code}.")
    markers = db.execute(
        "SELECT seq FROM core_audit_event WHERE action=? AND object_type='provision' AND object_id='demo'",
        (MARKER,),
    ).fetchall()
    if len(markers) != 1 or any(
        inventory.get(c, {}).get("state") not in {"eligible", "current"} for c in ANCHORS
    ):
        raise Refused("Adding exercises requires an original bundled demo with both trusted initial scopes.")
    receipts = db.execute(
        """SELECT s.code,p.id package_id,p.sha256,p.manifest_json,p.package_version
           FROM core_audit_event a JOIN core_user u ON u.id=a.actor_user_id AND u.status='disabled'
           JOIN dt_exercise_scope s ON s.id=a.scope_id
           JOIN dt_exercise e ON e.scope_id=s.id AND e.id=a.exercise_id
           JOIN dt_package p ON p.id=e.package_id AND p.id=a.object_id AND p.code=s.code
           WHERE a.action='dt.package.imported' AND a.seq<? AND u.id=? AND s.code IN ('EX-NORTH-01','EX-YARD-01')""",
        (markers[0][0], INSTALLER),
    ).fetchall()
    if {r["code"] for r in receipts if _package_state(r["code"], r) != "custom"} != ANCHORS:
        raise Refused("Missing or unrecognised initial installer receipts. No exercises added.")

    # The same receipt checks as the bundled collection installer exclude regrants,
    # limited original provisioning, renamed/disabled accounts and global identities.
    seats = []
    for user, role in sorted(_original_roles(db)):
        account = db.execute(
            """SELECT u.version FROM core_user u JOIN core_role r ON r.code=? AND r.scope_kind='exercise'
               WHERE u.id=? AND COALESCE(u.locked_until_at,0)<=? AND NOT EXISTS (
                 SELECT 1 FROM core_role_assignment a WHERE a.user_id=u.id AND a.role_code<>?
                 AND a.revoked_at IS NULL)""",
            (role, user, utc_ms(), role),
        ).fetchone()
        if not account:
            continue
        permissions = {
            r[0]
            for r in db.execute("SELECT permission_code FROM core_role_permission WHERE role_code=?", (role,))
        }
        if permissions != {p for r, p in BINDINGS if r == role}:
            raise Refused("Unexpected role configuration. No exercises added.")
        seats.append((user, role, account[0]))
    if not any(user != SERVICE_ID for user, _, _ in seats):
        raise Refused("No unrestricted original human demo seats. Existing scope limits are preserved.")
    return tuple(seats)


def _grant_seats(conn, seats, result, actor, now, op, cid):
    for user, role, version in seats:
        grant = str(uuid4())
        conn.execute(
            """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_by,granted_at)
               VALUES(?,?,?,?,?,?)""",
            (grant, user, role, result["id"], actor, now),
        )
        audit(
            conn,
            action="role.granted",
            object_type="role_assignment",
            object_id=grant,
            actor=actor,
            role=ROLE,
            scope_id=result["id"],
            generation=result["generation"],
            correlation_id=cid,
            operation_id=op,
            now=now,
            reason="Extend original demo access to a newly installed bundled exercise",
            new={"role_code": role, "user_id": user, "scope_id": result["id"], "version": version + 1},
        )
        conn.execute(
            """INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id)
                       VALUES(?,'role.granted',?,?)""",
            (now, grant, result["generation"]),
        )


def _check_original(path, row):
    content = path.parent / "content"
    if content.is_symlink() or content.is_junction():
        raise Refused("Linked package content is unavailable.")
    for name, meta in json.loads(row["manifest_json"])["files"].items():
        raw = packages.file_bytes(content / row["package_id"], name, meta)
        if name == "exercise.json":
            ex = json.loads(raw)
            if (
                ex["name"],
                ex.get("context", "corps_division"),
                int(datetime.fromisoformat(ex["clock_xt"]).timestamp() * 1000),
            ) != (row["name"], row["context"], row["start_xt"]):
                raise Refused(f"Exercise details changed for {row['code']}. Select another exercise.")


def _replacement(code):
    package = packages.unpack(packages.build_package(packages.ROOT / code))
    if (package.code, package.version, package.checksum, _manifest_hash(package.manifest)) != (
        code,
        TARGET,
        *PINS[code][3:],
    ):
        raise Refused(f"Unrecognised replacement bytes for {code}. Check the installation.")
    return package


def _authenticate(db, actor, cid, *, granting):
    def credentials(conn):
        return conn.execute(
            """SELECT password_hash,version FROM core_user WHERE id=? AND id<>?
            AND status='active' AND must_change_password=0 AND COALESCE(locked_until_at,0)<=?""",
            (actor, SERVICE_ID, utc_ms()),
        ).fetchone()

    prior = credentials(db)
    with warnings.catch_warnings():
        warnings.simplefilter("error", GetPassWarning)
        valid = verify_password(prior[0] if prior else None, getpass("Administrator password: "))

    def recheck(conn):
        if not prior or prior != credentials(conn):
            raise Refused(DENIED)
        for permission in ("dt.exercise.manage", "core.archive.manage"):
            authorize(conn, actor, permission, role=ROLE)
        if granting:
            authorize(conn, actor, "core.role.manage", role=ROLE)

    def attempt(conn):
        now = utc_ms()
        accepted = False
        if prior and credentials(conn) == prior:
            if not valid:
                counters = conn.execute(
                    "SELECT failed_login_count,COALESCE(locked_until_at,0) FROM core_user WHERE id=?",
                    (actor,),
                ).fetchone()
                count, until = next_failure(*counters, now)
                conn.execute(
                    "UPDATE core_user SET failed_login_count=?,locked_until_at=? WHERE id=?",
                    (count, until or None, actor),
                )
            else:
                try:
                    recheck(conn)
                except Problem:
                    pass
                else:
                    accepted = True
                    conn.execute(
                        "UPDATE core_user SET failed_login_count=0,locked_until_at=NULL WHERE id=?", (actor,)
                    )
        audit(
            conn,
            action="dt.upgrade.authenticated" if accepted else "auth.failed",
            actor=actor if prior else None,
            role=ROLE if accepted else None,
            object_type="maintenance",
            object_id="defence",
            operation_id=str(uuid4()),
            correlation_id=cid,
            now=now,
        )
        return accepted

    if not immediate(db, attempt):
        raise Refused(DENIED)
    return recheck


def upgrade(database, *, apply=False, actor=None, codes=(), include_missing=False):
    if apply and not actor:
        raise Refused("Supply the existing administrator user ID with --actor.")
    if Path(database).is_symlink() or Path(database).is_junction():
        raise Refused("Use the original local database path.")
    path = _local(database)
    selected = set(codes or PINS)
    if not selected <= PINS.keys():
        raise Refused("Select only known bundled exercise codes.")
    inspected = selected | ANCHORS if include_missing else selected
    with _reader(path) as db:
        _verify_schema(db)
        inventory = _inventory(db, path, inspected)
        additions = sorted((selected & OPTIONAL) - inventory.keys()) if include_missing else []
        seats = _demo_seats(db, inventory, additions)
        blockers = _blockers(db)
    statuses = {c: inventory[c]["state"] if c in inventory else "not installed" for c in sorted(selected)}
    eligible = [c for c, state in statuses.items() if state == "eligible"]
    statuses.update(dict.fromkeys(additions, "eligible for installation"))
    report = {
        "mode": "apply" if apply else "dry-run",
        "target": TARGET,
        "exercises": statuses,
        "blockers": blockers,
        "updated": [],
        "effect": "Fresh training generations. Scope access stays unchanged. Prior approvals and evidence remain historical.",
    }
    if additions:
        report.update(
            new_scopes=additions,
            new_grants=len(seats) * len(additions),
            roles_per_new_scope=sorted(role for _, role, _ in seats),
            effect="Retain old scope access. Add eligible original demo seats only to new scopes. "
            "Pre-change archives restore former generations, not newly added scopes or grants.",
        )
    for code in eligible + additions:
        if code in eligible:
            _check_original(path, inventory[code])
        if not apply:
            _replacement(code)
    if not apply or not (eligible or additions):
        return report
    if blockers:
        raise Refused("Stop or finish active work first. Detected " + ", ".join(blockers) + ".")
    cid, operation = str(uuid4()), str(uuid4())

    def guard(conn, own=""):
        if (
            _blockers(conn, own)
            or _inventory(conn, path, inspected) != inventory
            or _demo_seats(conn, inventory, additions) != seats
        ):
            raise Refused("Work resumed or the upgrade plan changed. Preview again.")
        if (
            own
            and not conn.execute(
                "SELECT 1 FROM core_recovery WHERE operation_id=? AND stage='capturing'", (own,)
            ).fetchone()
        ):
            raise Refused("The backup reservation changed. Preview again.")

    with packages.PUBLISH_LOCK, closing(connect(path)) as db:
        verify(db)
        recheck = _authenticate(db, actor, cid, granting=bool(additions))
        store = ArchiveStore(path, actor, correlation_id=cid, reauthorize=recheck)
        replacements = [_replacement(c) for c in eligible + additions]

        def reserve(conn):
            guard(conn)
            return store.reserve(conn, operation, None)

        generations = immediate(db, reserve)
        backup = None
        try:
            backup = store.snapshot(db, None, generations, operation)
            for package in replacements:
                packages.staged(path, package)
                if package.code in inventory:
                    _check_original(path, inventory[package.code])
            store.inspect(db, backup["id"])

            def publish(conn):
                store.check(conn)
                guard(conn, operation)
                updated = []
                for package in replacements:
                    old = inventory.get(package.code)
                    op, now = str(uuid4()), utc_ms()
                    result = packages.publish(
                        conn, package, actor, ROLE, now, op, cid, opened=not old or old["status"] == "open"
                    )
                    if (
                        result["duplicate"]
                        or result["package_version"] != TARGET
                        or (old and (result["id"] != old["id"] or result["status"] != old["status"]))
                        or (not old and (result["id"] in generations or result["status"] != "open"))
                    ):
                        raise Refused("Unexpected publication result. All activations cancelled.")
                    if not old:
                        _grant_seats(conn, seats, result, actor, now, op, cid)
                    audit(
                        conn,
                        action="dt.package.upgraded" if old else "dt.package.added",
                        actor=actor,
                        role=ROLE,
                        now=now,
                        operation_id=op,
                        correlation_id=cid,
                        object_type="package",
                        object_id=package.identifier,
                        scope_id=result["id"],
                        generation=result["generation"],
                        previous={"generation": old["active_id"], "package": old["package_id"]}
                        if old
                        else None,
                        new={"version": TARGET, "rollback_archive": backup["id"]},
                    )
                    updated.append(package.code)
                for user, _, version in seats:
                    changed = conn.execute(
                        "UPDATE core_user SET version=version+1 WHERE id=? AND version=?", (user, version)
                    )
                    if changed.rowcount != 1:
                        raise Refused("A demo identity changed. Preview again.")
                    revoke_sessions(conn, user, utc_ms())
                # The standard finish() may retire earlier backups. This operation retains every archive.
                journal(conn, operation, "complete", backup)
                return updated

            report["updated"] = immediate(db, publish)
        except BaseException:
            if backup is None:
                discard_pending_files(db, path, operation)
            immediate(db, lambda c: journal(c, operation, "complete" if backup else "discarded", backup))
            raise
    report["archive_id"] = backup["id"]
    statuses.update(dict.fromkeys(eligible, "upgraded"))
    statuses.update(dict.fromkeys(additions, "installed"))
    return report


def main(argv=None):
    parser = ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--database", "--db", required=True, type=Path)
    parser.add_argument(
        "--code", action="append", choices=sorted(PINS), help="Repeat to limit eligible scopes."
    )
    parser.add_argument(
        "--apply", action="store_true", help="Authenticate and apply. The default is read-only."
    )
    parser.add_argument("--actor", help="Existing platform administrator user ID, required for --apply.")
    parser.add_argument(
        "--include-missing",
        action="store_true",
        help="Add absent Air, Port and Lantern packages with eligible original demo roles only.",
    )
    args = parser.parse_args(argv)
    try:
        result = upgrade(
            args.database,
            apply=args.apply,
            actor=args.actor,
            codes=args.code,
            include_missing=args.include_missing,
        )
    except Refused as exc:
        parser.error(str(exc))
    except EOFError, GetPassWarning:
        parser.error("A private interactive terminal is required.")
    except Problem, Conflict, StorageError, ArchiveError, OSError, sqlite3.Error, ValueError:
        parser.error(
            "Upgrade refused. Check permissions, current schema, package integrity and backup storage."
        )
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
