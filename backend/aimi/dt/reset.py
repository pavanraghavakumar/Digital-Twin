"""Verified reset reuses archive capture and the restart journal without granting archive browsing."""

import io
import json
import sqlite3
import zipfile
from contextlib import closing
from uuid import NAMESPACE_URL, uuid5

from fastapi import APIRouter, Request
from pydantic import Field

from aimi.core.archives.files import ArchiveError, InsufficientStorage
from aimi.core.archives.service import ArchiveStore, active, journal
from aimi.core.db import audit, connect, immediate
from aimi.core.http import Problem, Strict, Synthetic, principal
from aimi.core.http.operations import match_version
from aimi.core.recovery import discard_operation
from aimi.core.recovery.activation import _release_leases

from .access import bind, emit, generation_header, invalid
from .feed import signature
from .packages import file_bytes, new_generation, unpack

router = APIRouter(tags=["recovery"])


class Confirm(Strict):
    confirm: str = Field(min_length=1, max_length=160)


class Target(Strict):
    id: str
    name: str
    generation: str
    version: int


class ConfirmAll(Strict):
    confirm: list[Target] = Field(min_length=1)


class ResetResult(Synthetic):
    operation_id: str
    generations: dict[str, str]
    previous: dict[str, str]
    rollback_id: str
    reload: bool


class ResetCapture(ArchiveStore):
    """An internal capture whose only use is the reset authorized below."""

    def check(self, db):
        self.reauthorize(db)

    def event(self, db, operation, action, archive, *, scope=None, generation=None, previous=None):
        audit(
            db,
            action=action,
            object_type="archive",
            object_id=archive,
            correlation_id=self.correlation,
            operation_id=operation,
            actor=self.actor,
            role=self.reset_role,
            scope_id=scope,
            generation=generation,
            previous=previous,
        )


def targets(db, xid):
    return [
        dict(r)
        for r in db.execute(
            """SELECT s.id,e.id AS generation,e.name,e.version FROM dt_exercise_scope s
                 JOIN dt_exercise e ON e.scope_id=s.id AND s.active_id=e.id WHERE ? IS NULL OR s.id=? ORDER BY s.id""",
            (xid, xid),
        )
    ]


def original(db, store, xid, global_reset):
    row = db.execute(
        """SELECT p.id,p.manifest_json FROM dt_exercise e JOIN dt_package p ON p.id=e.package_id
        JOIN dt_exercise_scope s ON s.id=e.scope_id WHERE s.id=? AND (? OR e.id=s.active_id)
        ORDER BY e.generation_no LIMIT 1""",
        (xid, global_reset),
    ).fetchone()
    manifest = json.loads(row["manifest_json"])
    if not isinstance(manifest.get("files"), dict) or "exercise.json" not in manifest["files"]:
        raise Problem(409, "PACKAGE_UNAVAILABLE", "Reimport a verified starting package before reset.")
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        for name, meta in manifest["files"].items():
            archive.writestr(name, file_bytes(store.content / row["id"], name, meta))
    return row["id"], unpack(output.getvalue()).content


def reset(request, xid, body):
    key = request.headers.get("Idempotency-Key", "")
    if not key.strip() or len(key) > 128:
        invalid("Supply an operation key.", "Idempotency-Key")
    cid = request.state.correlation_id
    path = request.app.state.db_path

    def identity(db):
        if xid is None:
            admin = principal(db, request, "core.demo.reset")
            return admin.user_id, admin.role
        scope = bind(db, request, xid, "dt.exercise.reset", check_generation=False)
        return scope.actor, scope.role

    with closing(connect(path)) as db:
        actor, role = immediate(db, identity)
        operation = str(uuid5(NAMESPACE_URL, json.dumps([actor, xid, key])))
        request.state.operation_id = operation
        fingerprint = signature(
            [body.model_dump(), request.headers.get("X-Generation"), request.headers.get("If-Match")]
        )

        def check(conn):
            if identity(conn) != (actor, role):
                raise Problem(403, "PERMISSION_DENIED", "Authorization changed.")

        store = ResetCapture(path, actor, correlation_id=cid, reauthorize=check)
        store.reset_role = role

        def reserve(conn):
            check(conn)
            prior = conn.execute("SELECT * FROM core_recovery WHERE operation_id=?", (operation,)).fetchone()
            if prior:
                if prior["stage"] in ("committed", "collecting", "complete") and prior["action"] == "reset":
                    result = json.loads(prior["outcome"])
                    if result["fingerprint"] == fingerprint:
                        return result, None
                    raise Problem(409, "IDEMPOTENCY_MISMATCH", "Use the original confirmation.")
                if prior["stage"] != "discarded":
                    raise Problem(409, "DEMO_RESETTING", "A reset is already in progress.")
                conn.execute("DELETE FROM core_recovery WHERE operation_id=?", (operation,))
            rows = targets(conn, xid)
            if xid is None:
                if rows != sorted([r.model_dump() for r in body.confirm], key=lambda r: r["id"]):
                    raise Problem(
                        409, "VERSION_CONFLICT", "Confirm every current exercise by name and version."
                    )
            else:
                if rows[0]["generation"] != generation_header(request):
                    raise Problem(409, "STALE_GENERATION", "Reload this exercise.")
                match_version(request.headers.get("If-Match"), rows[0]["version"])
                if rows[0]["name"] != body.confirm:
                    invalid("Enter the exact exercise name.", "confirm")
            expected = store.reserve(conn, operation, xid)
            conn.execute("UPDATE core_recovery SET action='reset' WHERE operation_id=?", (operation,))
            return None, (rows, expected)

        result, work = immediate(db, reserve, correlation_id=cid)
        if result:
            return {k: v for k, v in result.items() if k in ResetResult.model_fields}
        rows, expected = work
        try:
            archive = store.snapshot(db, xid, expected, operation)
            packages = {scope: original(db, store, scope, xid is None) for scope in expected}
            immediate(db, lambda c: journal(c, operation, "restoring"))

            def activate(conn):
                check(conn)
                if targets(conn, xid) != rows or active(conn, xid) != expected:
                    raise Problem(409, "STALE_GENERATION", "Confirm the active exercises again.")
                now = request.app.state.now()
                current = {}
                for scope, old in expected.items():
                    pid, content = packages[scope]
                    was_open = (
                        conn.execute("SELECT status FROM dt_exercise WHERE id=?", (old,)).fetchone()[0]
                        == "open"
                    )
                    _release_leases(conn, old, now)
                    new = new_generation(
                        conn, scope, pid, content, actor, now, operation, opened=was_open or xid is None
                    )
                    current[scope] = new
                    audit(
                        conn,
                        action="dt.exercise.reset",
                        object_type="exercise",
                        object_id=scope,
                        actor=actor,
                        role=role,
                        operation_id=operation,
                        correlation_id=cid,
                        scope_id=scope,
                        generation=new,
                        now=now,
                        previous={"generation": old},
                        new={"generation": new},
                    )
                    for g in (old, new):
                        emit(conn, g, "generation.reload", scope, now)
                if xid is None:
                    conn.execute("UPDATE core_session SET revoked_at=? WHERE revoked_at IS NULL", (now,))
                result = {
                    "previous": expected,
                    "generations": current,
                    "rollback_id": archive["id"],
                    "operation_id": operation,
                    "reload": True,
                    "actor": actor,
                    "fingerprint": fingerprint,
                    "data_origin": "synthetic",
                }
                journal(
                    conn,
                    operation,
                    "committed",
                    result,
                    versions={k: {"previous": expected[k], "candidate": v} for k, v in current.items()},
                )
                return result

            result = immediate(db, activate, correlation_id=cid)
        except Exception:
            discard_operation(db, path, operation)
            raise
        store.finish(db, operation, xid, result)
        return {k: v for k, v in result.items() if k in ResetResult.model_fields}


def guarded(request, xid, body):
    try:
        return reset(request, xid, body)
    except InsufficientStorage as exc:
        raise Problem(
            exc.status, exc.code, str(exc), errors=[{"field": "Storage", "message": str(exc)}]
        ) from None
    except ArchiveError as exc:
        raise Problem(
            exc.status, exc.code, "Could not verify the rollback archive. Check storage and retry."
        ) from None
    except OSError, sqlite3.IntegrityError, zipfile.BadZipFile:
        raise Problem(
            503, "ARCHIVE_UNAVAILABLE", "Check local files and the last verified archive."
        ) from None


@router.post("/dt/exercises/{xid}/feed/reset", operation_id="resetExercise", response_model=ResetResult)
def reset_exercise(request: Request, xid: str, body: Confirm):
    return guarded(request, xid, body)


@router.post("/admin/demo/reset", operation_id="resetDemo", response_model=ResetResult)
def reset_all(request: Request, body: ConfirmAll):
    return guarded(request, None, body)
