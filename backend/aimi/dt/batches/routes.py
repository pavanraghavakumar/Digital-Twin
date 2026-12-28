"""Scope first. Compute a joint, materialised workload outside the write transaction."""

import json
import time
from uuid import uuid4

from fastapi import APIRouter, Request

from aimi.core.db import Conflict
from aimi.core.http import Strict
from aimi.core.http.operations import match_version

from ..access import read
from ..batches.studies import StudySummary, studies
from ..picture.common import checksum
from ..simulation.http import Paging, page, view, write
from ..simulation.inputs import freeze, require, templates
from ..simulation.jobs import submit
from ..simulation.models import Page, Run
from ..simulation.routes import _run, projection
from . import models as m
from .analysis import summary
from .cases import case_set, freeze_set, materialize, persist

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Case analysis"])


@router.get("/case-sets", operation_id="listCaseSets")
def list_sets(request: Request, xid: str, paging: Paging) -> Page[m.CaseSet]:
    def lookup(db, g):
        rows = db.execute(
            """SELECT id FROM dt_case_set WHERE exercise_id=? AND sample_count IS NOT NULL
                      AND json_type(ranges_json,'$.input_sha256')='text' ORDER BY rowid""",
            (g,),
        )
        return page(request, g, rows, paging, lambda r: case_set(db, g, r["id"]))

    return view(request, xid, lookup)


@router.get("/case-sets/{id}", operation_id="getCaseSet")
def get_set(request: Request, xid: str, id: str) -> m.SetDetail:
    return view(request, xid, lambda db, g: case_set(db, g, id))


def create_set(request, xid, body, action):
    payload = body.model_dump(exclude_none=True)
    prepared = read(
        request, xid, lambda db, s: materialize(payload, templates(db, s.generation)), "dt.option.edit"
    )

    def save(db, s, now):
        if s.generation != prepared["generation"]:
            raise Conflict("STALE_GENERATION", s.correlation_id)
        stored = {k: v for k, v in prepared.items() if k not in ("generation", "data_origin")}
        return persist(db, s.generation, s.actor, now, stored)

    return write(request, xid, action, payload, save)


@router.post("/case-sets", operation_id="createCaseSet")
def create_fixed(request: Request, xid: str, body: m.FixedSet) -> m.SetDetail:
    return create_set(request, xid, body, "dt.case_set.created")


@router.post("/case-sets/sample", operation_id="sampleCaseSet")
def create_sample(request: Request, xid: str, body: m.SampleInput) -> m.SetDetail:
    return create_set(request, xid, body, "dt.case_set.sampled")


def common_inputs(db, g, body):
    versions = body["option_version_ids"]
    require(len(set(versions)) == len(versions), "option_version_ids", "Select each version once.")
    dataset = case_set(db, g, body["case_set_id"])
    require(
        len(versions) * dataset["count"] <= 4000, "option_version_ids", "Use at most 4,000 logical cells."
    )
    plans = [freeze(db, g, dict(body, option_version_id=vid)) for vid in versions]
    return dict(dataset=dataset, plans=plans)


def realised(data, dataset, case):
    c = data["conditions"]
    changes = [dict(x, at_xt=c["baseline_xt"]) for x in case["changes"]]
    changes.sort(key=lambda e: (e.get("code", ""), checksum(e)))
    identity = dict(
        case_no=case["case_no"],
        seed=dataset["seed"],
        generator_version=dataset["generator_version"],
        method=dataset["method"],
    )
    conditions = dict(c, case_id=case["id"], case_set_id=dataset["id"], changes=changes, sample_id=identity)
    # The sealed baseline already owns all evidence rows. Store the pinned header,
    # digest, required availability and selected assumptions once per logical cell.
    return dict(
        data, conditions=conditions, baseline={k: v for k, v in data["baseline"].items() if k != "records"}
    )


def queue_batch(db, g, actor, now, body, dataset, plans, submitted):
    """Freeze one workload and queue one leased simulation per option and case."""
    freeze_set(db, g, dataset, now)
    key = str(uuid4())
    db.execute(
        """INSERT INTO dt_batch(id,exercise_id,baseline_id,objective_id,case_set_id,horizon_xt,
                 created_by,created_at) VALUES(?,?,?,?,?,?,?,?)""",
        (
            key,
            g,
            body.baseline_id,
            body.objective_id,
            body.case_set_id,
            plans[0]["conditions"]["horizon_xt"],
            actor,
            now,
        ),
    )
    db.executemany("INSERT INTO dt_batch_option VALUES(?,?)", [(key, v) for v in body.option_version_ids])
    for case in dataset["cases"]:
        for plan in plans:
            submit(db, g, actor, now, realised(plan, dataset, case), submitted, batch_id=key)
    return summary(db, g, key)


@router.post("/batches", operation_id="createBatch", status_code=202)
def create_batch(request: Request, xid: str, body: m.BatchInput) -> m.Batch:
    submitted = time.monotonic_ns()
    payload = body.model_dump()
    workload = read(request, xid, lambda db, s: common_inputs(db, s.generation, payload), "dt.run.execute")
    dataset = workload["dataset"]
    plans = workload["plans"]

    def save(db, s, now):
        g = s.generation
        if g != workload["generation"]:
            raise Conflict("STALE_GENERATION", s.correlation_id)
        return queue_batch(db, g, s.actor, now, body, dataset, plans, submitted)

    return write(request, xid, "dt.batch.created", payload, save, queue=True)


@router.get("/batches/{id}", operation_id="getBatch")
def get_batch(request: Request, xid: str, id: str) -> m.Batch:
    return view(request, xid, lambda db, g: summary(db, g, id))


@router.get("/batches/{id}/analysis", operation_id="getBatchAnalysis")
def analysis(request: Request, xid: str, id: str) -> m.Analysis:
    return view(request, xid, lambda db, g: summary(db, g, id, detail=True))


@router.post("/batches/{id}/cancel", operation_id="cancelBatch")
def cancel(request: Request, xid: str, id: str, body: m.Cancel) -> m.Batch:
    def save(db, s):
        g = s.generation
        batch = summary(db, g, id)
        match_version(request.headers.get("If-Match"), batch["version"])
        if batch["finished"]:
            raise Conflict("BATCH_FINAL", s.correlation_id)
        now = request.app.state.now()
        db.execute("INSERT INTO dt_batch_cancellation VALUES(?,?,?,?,?)", (id, g, s.actor, now, body.reason))
        # Automatic model tasks share this batch. Invalidate an active lease as
        # well as unclaimed work, without altering any published advice.
        db.execute(
            """UPDATE core_task SET status='failed',error='BATCH_CANCELLED',lease_token=NULL,
                   lease_until_at=NULL,finished_at=?,version=version+1 WHERE exercise_id=? AND kind='dt.advice'
                   AND status IN ('queued','running') AND json_extract(payload_json,'$.batch_id')=?""",
            (now, g, id),
        )
        db.execute(
            """UPDATE core_task SET status='failed',error='BATCH_CANCELLED',lease_token=NULL,
                   lease_until_at=NULL,finished_at=?,version=version+1 WHERE exercise_id=? AND kind='dt.run'
                   AND status IN ('queued','running') AND dedupe_key IN (
                   SELECT 'run:'||id FROM dt_run WHERE exercise_id=? AND batch_id=? AND status IN ('queued','running'))""",
            (now, g, g, id),
        )
        db.execute(
            """UPDATE dt_run SET status='failed',error_code='BATCH_CANCELLED',finished_at=?,
                     version=version+1 WHERE exercise_id=? AND batch_id=? AND status IN ('queued','running')""",
            (now, g, id),
        )
        return summary(db, g, id)

    from ..access import change

    return change(request, xid, "dt.run.execute", "dt.batch.cancelled", body.model_dump(), save)


@router.post("/runs/{id}/retry", operation_id="retryRun", status_code=202)
def retry(request: Request, xid: str, id: str, body: Strict | None = None) -> Run:
    submitted = time.monotonic_ns()

    def save(db, s, now):
        g = s.generation
        row = _run(db, g, id)
        match_version(request.headers.get("If-Match"), row["version"])
        if (
            row["status"] != "failed"
            or row["error_code"] == "BATCH_CANCELLED"
            or db.execute("SELECT 1 FROM dt_run WHERE retry_of_run_id=?", (id,)).fetchone()
            or db.execute(
                "SELECT 1 FROM dt_batch_cancellation WHERE batch_id=?", (row["batch_id"],)
            ).fetchone()
        ):
            raise Conflict("RETRY_UNAVAILABLE", s.correlation_id)
        data = json.loads(row["inputs_json"])
        if checksum(data) != row["input_sha256"]:
            raise Conflict("INPUT_INTEGRITY", s.correlation_id)
        key = submit(
            db, g, s.actor, now, data, submitted, restored=row, batch_id=row["batch_id"], retry_of=id
        )
        for field in ("original_run_id", "event_run_id", "revised_run_id"):
            db.execute(
                f"UPDATE dt_rehearsal SET {field}=?,version=version+1 WHERE exercise_id=? AND {field}=?",
                (key, g, id),
            )
        return projection(db, g, _run(db, g, key))

    return write(request, xid, "dt.run.retried", {}, save, queue=True)


@router.get("/batches", operation_id="listBatches")
def list_batches(request: Request, xid: str, paging: Paging) -> Page[StudySummary]:
    return studies(request, xid, paging, "batches")
