"""Planner objectives, worker submissions and read-only historical playback."""

import json
import time
from uuid import uuid4

from fastapi import APIRouter, Request

from aimi.core.db import Conflict
from aimi.core.http import Problem, Strict

from ..picture.common import checksum, encoded, iso
from . import models as m
from .engine import ENGINE
from .http import Paging, page, view, write
from .inputs import (
    OBJECTIVES,
    freeze,
    objective_row,
    one,
    require,
    templates,
    time_value,
    validate_completion,
)
from .jobs import submit

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Simulation"])


@router.get("/objectives", operation_id="listObjectives")
def list_objectives(request: Request, xid: str, paging: Paging) -> m.ObjectivePage:
    def lookup(db, g):
        rows = db.execute(OBJECTIVES + " ORDER BY o.rowid DESC", (g,))
        return dict(
            page(request, g, rows, paging, objective_row), activity_templates=list(templates(db, g).values())
        )

    return view(request, xid, lookup)


@router.post("/objectives", operation_id="createObjective")
def create_objective(request: Request, xid: str, body: m.ObjectiveInput) -> m.ObjectiveDetail:
    def save(db, s, now):
        g = s.generation
        validate_completion(body.completion, templates(db, g))
        deadline = time_value(body.deadline_xt, "deadline_xt")
        require(
            deadline >= one(db, "SELECT start_xt FROM dt_exercise WHERE id=?", g)[0],
            "deadline_xt",
            "Choose a deadline in the exercise.",
        )
        if body.supersedes_id:
            prior = one(db, OBJECTIVES + " AND o.id=?", g, body.supersedes_id)
            if not prior["current"]:
                raise Conflict("OBJECTIVE_CHANGED", s.correlation_id)
        key = str(uuid4())
        db.execute(
            "INSERT INTO dt_objective VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                key,
                g,
                body.name,
                encoded(sorted(body.completion)),
                deadline,
                body.max_staff_min,
                body.max_concurrent_staff,
                s.actor,
                now,
                body.supersedes_id,
            ),
        )
        return objective_row(one(db, OBJECTIVES + " AND o.id=?", g, key))

    return write(request, xid, "dt.objective.created", body.model_dump(), save)


def _run(db, g, key, historical=False):
    return one(
        db,
        """SELECT r.* FROM dt_run r JOIN dt_exercise e ON e.id=r.exercise_id
      JOIN dt_exercise a ON a.scope_id=e.scope_id AND a.id=?
      WHERE r.id=? AND (r.exercise_id=a.id OR ?)""",
        g,
        key,
        historical,
    )


def _wire(value):
    if isinstance(value, dict):
        return {k: iso(v) if k.endswith("_xt") and type(v) is int else _wire(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_wire(v) for v in value]
    return value


def _playback_metadata(db, g, row, data):
    from ..scenes import bytes_for, pinned

    # A restored or archived run may share its activity codes with today's
    # exercise. Use the package pinned to that run, never the live templates.
    package = pinned(db, g, row["id"])
    artwork = False
    try:
        bytes_for(db, package, "scene.json" if row["scene_id"] else "areas.json")
        artwork = bool(row["scene_id"] or data["bindings"])
    except Problem:
        pass
    names = {}
    if row["status"] == "succeeded" and data["conditions"].get("package_sha256") == package["sha256"]:
        try:
            raw, _ = bytes_for(db, package, "activities.json")
            names = {task["code"]: task["name"] for task in json.loads(raw)}
        except Problem, ValueError, TypeError, KeyError:
            # A missing or damaged catalogue cannot invalidate saved timings.
            pass
    return artwork, names


def _historical_inputs(db, row):
    """Older imports may have saved only relational milestones and identities."""
    history = one(
        db,
        """
        SELECT b.name AS baseline_name,b.baseline_xt,j.name AS objective_name,j.deadline_xt,
               o.name AS option_name,v.version_no,p.package_version,s.scene_code,s.revision
        FROM dt_baseline b JOIN dt_objective j ON j.exercise_id=b.exercise_id
        JOIN dt_option o ON o.exercise_id=b.exercise_id JOIN dt_option_version v ON v.option_id=o.id
        JOIN dt_package p ON p.id=b.package_id LEFT JOIN dt_scene s ON s.package_id=p.id AND s.id=?
        WHERE b.exercise_id=? AND b.id=? AND j.id=? AND v.id=?""",
        row["scene_id"],
        row["exercise_id"],
        row["baseline_id"],
        row["objective_id"],
        row["option_version_id"],
    )
    return dict(
        conditions=dict(
            baseline_xt=history["baseline_xt"],
            deadline_xt=history["deadline_xt"],
            scene_revision=history["revision"],
        ),
        baseline={"name": history["baseline_name"]},
        objective={"name": history["objective_name"]},
        option_name=history["option_name"],
        version_no=history["version_no"],
        package_version=history["package_version"],
        scene_code=history["scene_code"],
        bindings={},
        assumptions=[],
    )


def _unmarked_control(db, row, data):
    """Before controls carried provenance, a repeat would lose the only study link.

    A retry replaces the rehearsal's current pointer. Follow successors to
    protect earlier failed controls too, without reclassifying unrelated
    ordinary projections which happen to have the same input digest.
    """
    if row["case_id"] or row["injection_id"] or data.get("study_only"):
        return False
    return (
        db.execute(
            """WITH RECURSIVE attempts(id) AS (
             SELECT ? UNION
             SELECT r.id FROM dt_run r JOIN attempts a ON r.retry_of_run_id=a.id
              WHERE r.exercise_id=?
           ) SELECT 1 FROM dt_rehearsal h JOIN attempts a ON h.original_run_id=a.id
              WHERE h.exercise_id=? LIMIT 1""",
            (row["id"], row["exercise_id"], row["exercise_id"]),
        ).fetchone()
        is not None
    )


def projection(db, g, row, *, playback=False):
    data = json.loads(row["inputs_json"])
    legacy = not isinstance(data, dict) or "conditions" not in data
    if legacy:
        data = _historical_inputs(db, row)
    c = dict(data["conditions"])
    for field in ("baseline_id", "objective_id", "case_id", "injection_id"):
        c[field] = row[field]
    if c["case_id"] is not None:
        c["case_set_id"] = one(db, "SELECT case_set_id FROM dt_case WHERE id=?", c["case_id"])[0]
    option = one(db, "SELECT option_id FROM dt_option_version WHERE id=?", row["option_version_id"])[0]
    status = row["status"]
    artwork = bool(row["scene_id"] or data["bindings"])
    names = {}
    if playback:
        artwork, names = _playback_metadata(db, g, row, data)
    activities = []
    if status == "succeeded":
        for r in db.execute(
            "SELECT * FROM dt_run_activity WHERE run_id=? ORDER BY activity_code", (row["id"],)
        ):
            item = dict(r)
            item.pop("run_id")
            code = item["activity_code"]
            activities.append(
                dict(_wire(item), binding=data["bindings"].get(code), activity_name=names.get(code))
            )
    progress = {
        "queued": "Waiting for a worker",
        "running": "Simulating activities",
        "succeeded": "Projection complete",
        "failed": "Projection failed. Check the engine and repeat.",
    }[status]
    result = {
        key: row[key]
        for key in (
            "id",
            "version",
            "status",
            "option_version_id",
            "objective_id",
            "case_id",
            "engine_version",
            "input_sha256",
            "conditions_sha256",
            "package_id",
            "baseline_id",
            "result_sha256",
            "represented_ms",
            "elapsed_us",
            "speed_ratio",
            "staff_min",
            "error_code",
        )
    }
    if (
        status == "running"
        and db.execute(
            "SELECT 1 FROM core_task WHERE exercise_id=? AND dedupe_key=? AND status='queued'",
            (row["exercise_id"], "run:" + row["id"]),
        ).fetchone()
    ):
        result["status"] = "queued"
        progress = "Waiting for the next worker attempt"
    if row["error_code"] == "BATCH_CANCELLED":
        progress = "Batch cancelled. This attempt was not evaluated."
    if legacy:
        progress += ". Historical milestones only. The original frozen input is unavailable."
        result["represented_ms"] = row["horizon_xt"] - c["baseline_xt"]
    unmarked_control = not legacy and _unmarked_control(db, row, data)
    if unmarked_control:
        progress += ". Historical control. Use its rehearsal to compare or create a new study."
    return dict(
        result,
        basis="projected",
        progress=progress,
        run_generation=row["exercise_id"],
        can_repeat=not legacy
        and not unmarked_control
        and status in ("succeeded", "failed")
        and row["engine_version"] == ENGINE
        and row["exercise_id"] == g,
        option_id=option,
        version_no=data["version_no"],
        option_name=data["option_name"],
        baseline_name=data["baseline"]["name"],
        baseline_xt=iso(c["baseline_xt"]),
        objective_name=data["objective"]["name"],
        conditions=_wire(c),
        package_version=data["package_version"],
        scene_id=data["scene_code"],
        scene_revision=c["scene_revision"],
        bindings=data["bindings"],
        assumptions=data["assumptions"],
        artwork_available=artwork,
        horizon_xt=iso(row["horizon_xt"]),
        deadline_xt=iso(c["deadline_xt"]),
        resources={"max_concurrent_staff": None, "max_staff_min": None, **json.loads(row["resources_json"])},
        objective_met=None if row["objective_met"] is None else bool(row["objective_met"]),
        completion_xt=iso(row["completion_xt"]),
        failure_reasons=json.loads(row["failure_reasons_json"] or "[]"),
        activities=activities,
        created_at=iso(row["created_at"]),
        finished_at=iso(row["finished_at"]),
    )


@router.get("/runs", operation_id="listRuns")
def list_runs(request: Request, xid: str, paging: Paging) -> m.Page[m.Projection]:
    def lookup(db, g):
        # A frozen input can contain thousands of records. Fetch it only for
        # the selected page, never for every row in the exercise.
        # Automatic cases remain addressable via the saved analysis and individual
        # run links. Never replace a planner's latest run with an incidental sample.
        rows = db.execute(
            """WITH automatic AS (
                   SELECT min(b.rowid) AS first_batch
                   FROM dt_batch b JOIN dt_case_set s ON b.case_set_id=s.id AND s.exercise_id=b.exercise_id
                   WHERE b.exercise_id=? AND json_type(s.ranges_json, '$.automatic_study')='text'
                   GROUP BY b.case_set_id
               )
               SELECT id FROM dt_run WHERE exercise_id=? AND
               (batch_id IS NULL OR batch_id NOT IN (
                   SELECT b.id FROM dt_batch b JOIN automatic a ON b.rowid=a.first_batch
               )) ORDER BY rowid DESC""",
            (g, g),
        )
        return page(request, g, rows, paging, lambda r: projection(db, g, _run(db, g, r["id"])))

    return view(request, xid, lookup)


@router.get("/runs/{id}", operation_id="getRun")
def get_run(request: Request, xid: str, id: str) -> m.Run:
    return view(request, xid, lambda db, g: projection(db, g, _run(db, g, id)))


@router.get("/runs/{id}/playback", operation_id="getRunPlayback")
def playback(request: Request, xid: str, id: str) -> m.Run:
    return view(request, xid, lambda db, g: projection(db, g, _run(db, g, id, True), playback=True))


@router.post("/runs", operation_id="createRun", status_code=202)
def create_run(request: Request, xid: str, body: m.RunInput) -> m.Run:
    submitted = time.monotonic_ns()
    data = body.model_dump()

    def save(db, s, now):
        g = s.generation
        frozen = freeze(db, g, data)
        if data.get("case_id"):
            db.execute(
                """UPDATE dt_case_set SET frozen_at=?,version=version+1
               WHERE id=? AND exercise_id=? AND frozen_at IS NULL""",
                (now, frozen["conditions"]["case_set_id"], g),
            )
        key = submit(db, g, s.actor, now, frozen, submitted, automatic_study=body.automatic_study)
        return projection(db, g, _run(db, g, key))

    return write(request, xid, "dt.run.queued", data, save, queue=True)


@router.post("/runs/{id}/repeat", operation_id="repeatRun", status_code=202)
def repeat(request: Request, xid: str, id: str, body: Strict | None = None) -> m.Run:
    submitted = time.monotonic_ns()

    def save(db, s, now):
        g = s.generation
        original = _run(db, g, id)
        if original["status"] not in ("succeeded", "failed"):
            raise Conflict("RUN_NOT_FINAL", s.correlation_id)
        if original["engine_version"] != ENGINE:
            raise Problem(409, "ENGINE_UNAVAILABLE", "Restore the original engine version before repeating.")
        frozen = json.loads(original["inputs_json"])
        if checksum(frozen) != original["input_sha256"]:
            raise Conflict("INPUT_INTEGRITY", s.correlation_id)
        if _unmarked_control(db, original, frozen):
            raise Problem(
                409,
                "REHEARSAL_CONTROL_UNBOUND",
                "This historical control cannot retain its study provenance on repeat. Create a new rehearsal.",
            )
        key = submit(db, g, s.actor, now, frozen, submitted, restored=original)
        return projection(db, g, _run(db, g, key))

    return write(request, xid, "dt.run.repeated", {}, save, queue=True)
