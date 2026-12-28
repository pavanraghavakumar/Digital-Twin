"""Generation-scoped paired studies, linked to immutable saved inputs and independent of approvals."""

import json
import logging
import time
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Query, Request
from pydantic import Field

from aimi.core.db import Conflict, audit
from aimi.core.http import Problem, Strict
from aimi.core.permissions import authorize
from aimi.worker.queue import enqueue

from ..access import emit
from ..batches.analysis import frequency, stats, summary
from ..batches.cases import VERSION, materialize, persist, sample
from ..batches.models import BatchInput
from ..batches.routes import queue_batch
from ..creator.brief import saved_brief
from ..picture.common import checksum, iso
from ..simulation.engine import ENGINE, simulate
from ..simulation.http import view, write
from ..simulation.inputs import one, require, templates
from ..simulation.models import Meta, Name
from ..simulation.routes import _run, _unmarked_control
from . import advice

router = APIRouter(tags=["Automatic analysis"])
LOG = logging.getLogger(__name__)
POLICY = "shared-delay-2"
BRIEF_POLICY = "exercise-delay-1"
DRAWS = 24
OUTLOOK_DRAWS = 2000
MAX_ALTERNATIVES = 8


class AutomaticStudy(Meta):
    run_id: str
    option_id: str
    option_version_id: str
    option_version_ids: list[str]
    baseline_id: str
    objective_id: str
    run_ids: list[str]
    state: Literal["unsupported", "waiting", "ready", "running", "complete", "partial", "cancelled"]
    message: str
    study_key: str | None = None
    batch_id: str | None = None
    batch_version: int | None = None
    case_set_id: str | None = None
    recommendation_id: str | None = None
    advice_status: Literal["idle", "queued", "running", "succeeded", "failed", "cancelled"] = "idle"
    total: int = 0
    pending: int = 0
    failed: int = 0
    cancelled: int = 0
    evaluated: int = 0


class AutomaticRequest(Strict):
    run_ids: list[Name] = Field(default_factory=list, max_length=MAX_ALTERNATIVES)
    action: Literal["start", "retry_advice"] = "start"
    study_key: str = Field(pattern=r"^[0-9a-f]{64}$")


def _authorize(db, g, actor):
    current = one(db, "SELECT scope_id,status FROM dt_exercise WHERE id=?", g)
    if current["status"] != "open":
        raise Problem(409, "EXERCISE_CLOSED", "Open the exercise before starting an analysis.")
    for permission in ("dt.run.execute", "dt.option.edit"):
        authorize(db, actor, permission, scope_id=current["scope_id"])
    return current["scope_id"]


def _record(db, g, actor, stamp, action, key, scope):
    op = str(uuid4())
    audit(
        db,
        action=action,
        object_type=action.split(".")[1],
        object_id=key,
        operation_id=op,
        correlation_id=op,
        scope_id=scope,
        generation=g,
        actor=actor,
        role="DT_PLANNER",
        now=stamp,
    )
    emit(db, g, action, key, stamp)


def _source(db, g, ref, members):
    """An empty selection discovers matching base projections. An explicit selection may never expand."""
    anchor = _run(db, g, ref)
    status = dict(
        run_id=ref,
        option_id=one(db, "SELECT option_id FROM dt_option_version WHERE id=?", anchor["option_version_id"])[
            0
        ],
        option_version_id=anchor["option_version_id"],
        option_version_ids=[],
        run_ids=[],
        baseline_id=anchor["baseline_id"],
        objective_id=anchor["objective_id"],
        state="unsupported",
        message="Use completed base projections without an injected event, rehearsal or sampled case.",
    )
    if anchor["status"] in ("queued", "running"):
        status.update(state="waiting", message="Waiting for this projection to finish.")
        return status, []
    if (
        anchor["status"] != "succeeded"
        or anchor["engine_version"] != ENGINE
        or anchor["case_id"]
        or anchor["batch_id"]
        or anchor["injection_id"]
    ):
        return status, []
    require(
        not members or (ref in members and len(set(members)) == len(members) <= MAX_ALTERNATIVES),
        "run_ids",
        "Select the reference and up to seven other distinct completed runs.",
    )
    args = (g, anchor["baseline_id"], anchor["objective_id"], anchor["conditions_sha256"], ENGINE)
    where = """r.exercise_id=? AND r.baseline_id=? AND r.objective_id=? AND r.conditions_sha256=?
        AND r.engine_version=? AND r.batch_id IS NULL AND r.case_id IS NULL AND r.injection_id IS NULL
        AND r.status='succeeded' AND json_extract(r.inputs_json,'$.study_only') IS NOT TRUE
        AND json_array_length(r.conditions_json,'$.changes')=0"""
    if members:
        where += " AND r.id IN (" + ",".join("?" for _ in members) + ")"
        args += tuple(members)
    # A fresh study, repeat or selective retry cannot change an existing study's
    # trial population. Select a distinct version, never a sampled outcome.
    rows = db.execute(
        """SELECT r.id,r.exercise_id,r.option_version_id,r.input_sha256,r.case_id,r.injection_id
           FROM dt_run r JOIN dt_option_version v ON v.id=r.option_version_id
           WHERE """
        + where
        + " ORDER BY v.rowid, r.id=? DESC, r.rowid DESC",
        (*args, ref),
    )
    matched = {}
    for row in rows:
        version = row["option_version_id"]
        if version not in matched and not _unmarked_control(db, row, {}):
            matched[version] = row
        if len(matched) > MAX_ALTERNATIVES:
            break
    selected = list(matched.values())
    ids = [r["id"] for r in selected]
    if len(ids) > MAX_ALTERNATIVES:
        status["message"] = "More than eight plans match. Save a smaller comparison or configure a study."
        return status, []
    if members and set(ids) != set(members):
        status["message"] = (
            "Compare distinct versions under one baseline, objective, horizon and resource limit."
        )
        return status, []
    if ref not in ids:
        return status, []
    status["run_ids"] = ids
    status["option_version_ids"] = list(matched)
    if len(ids) < 2:
        status.update(
            state="waiting", message="Run a second plan under the same conditions to compare alternatives."
        )
        return status, []
    return status, selected


def _delay(code, minutes):
    return dict(kind="duration", code=code, unit="min", distribution="uniform", low=0, high=minutes)


def _study(db, g, ref, members):
    """Resolve the policy once so the study key and the sample use the same verified inputs."""
    status, selected = _source(db, g, ref, members)
    if not selected:
        return status, None
    saved = saved_brief(db, g)
    if saved.get("brief_unavailable"):
        status["message"] = (
            "The saved exercise brief could not be verified. Automatic analysis is unavailable."
        )
        return status, None
    brief = saved.get("brief")
    # The creator applies its delay to the second activity. The separate 128-case
    # study also varies headcount. Here each plan retains its saved staffing limits.
    delay = _delay("ACTION-2", brief.delay_minutes) if brief else None
    # Keep the original identity for ordinary exercises. Prior automatic results
    # from generated exercises remain separate from the brief-based study.
    policy = [BRIEF_POLICY, delay] if delay else POLICY
    key = checksum([policy, VERSION, DRAWS, OUTLOOK_DRAWS, [r["input_sha256"] for r in selected]])
    status.update(state="ready", study_key=key, message="These saved plans can be analysed together.")
    result = _progress(db, g, status)
    if brief:
        result["message"] += (
            f" The study applies the exercise brief’s {brief.delay_minutes}-minute delay limit"
            f" to {brief.activities[1]} ({delay['code']})."
        )
    return result, delay


def _batch(db, g, key):
    return db.execute(
        """SELECT b.id,b.case_set_id FROM dt_case_set s JOIN dt_batch b ON b.case_set_id=s.id
            WHERE s.exercise_id=? AND b.exercise_id=? AND s.name=?
            AND json_extract(s.ranges_json,'$.automatic_study')=? ORDER BY b.rowid LIMIT 1""",
        (g, g, _name(key), key),
    ).fetchone()


def _name(key):
    return f"Automatic · {DRAWS} shared delays · {key[:16]}"


def _task_key(key):
    return f"advice:{key}:{advice.MODEL_SHA256}"


def _saved(db, g, dataset, versions, key):
    # A manually run recommendation may use the same automatic draw set and
    # a different selection. Never substitute its choice in a saved comparison.
    for row in db.execute(
        """SELECT id FROM dt_recommendation WHERE exercise_id=? AND case_set_id=? AND model_sha256=?
            AND json_extract(inputs_json,'$.automatic_study')=? ORDER BY rowid""",
        (g, dataset, advice.MODEL_SHA256, key),
    ):
        saved = [
            r[0]
            for r in db.execute(
                "SELECT option_version_id FROM dt_recommendation_option WHERE recommendation_id=? ORDER BY ordinal",
                (row[0],),
            )
        ]
        if saved == versions:
            return row[0]
    return None


def _progress(db, g, result):
    key = result["study_key"]
    batch = _batch(db, g, key)
    if not batch:
        return result
    report = summary(db, g, batch["id"])
    versions = result["option_version_ids"]
    require(
        report["option_version_ids"] == versions
        and report["baseline_id"] == result["baseline_id"]
        and report["objective_id"] == result["objective_id"],
        "run_ids",
        "The saved study no longer matches these alternatives.",
    )
    saved = _saved(db, g, batch["case_set_id"], versions, key)
    latest = db.execute(
        "SELECT status FROM core_task WHERE exercise_id=? AND kind='dt.advice' AND dedupe_key=? ORDER BY rowid DESC LIMIT 1",
        (g, _task_key(key)),
    ).fetchone()
    ai = "succeeded" if saved else latest[0] if latest and latest[0] in ("running", "queued") else "failed"
    if report["cancelled_at"]:
        state, message = (
            "cancelled",
            "Study cancelled. Completed cases are retained. Configure a new study to rerun.",
        )
        if not saved:
            ai = "cancelled"
    elif report["pending"] or ai in ("running", "queued"):
        state, message = "running", "The local worker is analysing the same sampled delays for every plan."
    elif report["failed"] or not saved:
        state, message = (
            "partial",
            "Some analysis is unavailable. Completed results and manual comparison remain available.",
        )
    else:
        state, message = "complete", "Paired cases and local model estimates are ready for review."
    return dict(
        result,
        state=state,
        message=message,
        batch_id=batch["id"],
        batch_version=report["version"],
        case_set_id=batch["case_set_id"],
        recommendation_id=saved,
        advice_status=ai,
        **{k: report[k] for k in ("total", "pending", "failed", "cancelled", "evaluated")},
    )


def _inputs(anchor, versions, dataset):
    c = json.loads(anchor["conditions_json"])
    return BatchInput(
        baseline_id=anchor["baseline_id"],
        objective_id=anchor["objective_id"],
        horizon_xt=iso(c["horizon_xt"]),
        deadline_xt=iso(c["deadline_xt"]),
        max_staff_min=c["max_staff_min"],
        max_concurrent_staff=c["max_concurrent_staff"],
        option_version_ids=versions,
        case_set_id=dataset,
    )


def _sample(db, g, key, actor, stamp, anchor, delay):
    if delay is None:
        # Ordinary exercises stress the longest activity of the canonical reference.
        plan = json.loads(anchor["inputs_json"])["plan"]
        target = max(plan, key=lambda step: (step["duration_min"], step["code"]))
        delay = _delay(target["code"], min(1440, max(1, round(target["duration_min"] / 2))))
    spec = dict(
        name=_name(key),
        count=DRAWS,
        seed=int(key[:12], 16),
        generator_version=VERSION,
        ranges=[delay],
    )
    require(
        not db.execute(
            "SELECT 1 FROM dt_case_set WHERE exercise_id=? AND name=?", (g, spec["name"])
        ).fetchone(),
        "run_ids",
        "A case set with this automatic title already exists. Configure a manual study.",
    )
    return persist(db, g, actor, stamp, materialize(spec, templates(db, g)), automatic_study=key)


def _features(workload):
    # Only the fields the model consumes enter the worker. Evidence identifiers
    # and immutable baseline rows are checked by the parent during publication.
    dataset = workload["dataset"]
    fields = (
        "baseline_xt",
        "horizon_xt",
        "deadline_xt",
        "completion",
        "max_staff_min",
        "max_concurrent_staff",
        "baseline_sha256",
    )
    plans = [
        dict(
            option_name=p["option_name"],
            plan=p["plan"],
            conditions={k: p["conditions"][k] for k in fields},
            availability=p["availability"],
            assumptions=p["assumptions"],
        )
        for p in workload["plans"]
    ]
    return dict(
        plans=plans,
        dataset=dict(
            count=dataset["count"],
            seed=dataset["seed"],
            ranges=dataset["ranges"],
            generator_version=dataset["generator_version"],
            input_sha256=dataset["input_sha256"],
            cases=[dict(changes=c["changes"]) for c in dataset["cases"]],
        ),
    )


def _schedule(db, g, actor, stamp, ref, members, action="start", expected=None):
    status, delay = _study(db, g, ref, members)
    if expected is not None and status.get("study_key") != expected:
        raise Conflict("STUDY_CHANGED", ref)
    if action == "retry_advice":
        if status.get("advice_status") != "failed":
            return status
    elif status["state"] != "ready":
        return status
    scope = _authorize(db, g, actor)
    key = status["study_key"]
    rows = [_run(db, g, uid) for uid in status["run_ids"]]
    versions = [r["option_version_id"] for r in rows]
    submitted = time.monotonic_ns()
    if action == "start":
        dataset = _sample(db, g, key, actor, stamp, rows[0], delay)
        dataset_id = dataset["id"]
        _record(db, g, actor, stamp, "dt.case_set.sampled", dataset_id, scope)
    else:
        dataset_id = status["case_set_id"]
    body = _inputs(rows[0], versions, dataset_id)
    workload = advice.current(db, g, body.model_dump())
    # A selected exercise or a modified plan can never be substituted for the
    # pinned inputs. Archive restoration may have remapped the local row IDs.
    for row, plan in zip(rows, workload["plans"], strict=True):
        source = json.loads(row["inputs_json"])
        if (
            checksum(source) != row["input_sha256"]
            or checksum(source["conditions"]) != row["conditions_sha256"]
            or source["conditions"] != json.loads(row["conditions_json"])
            or any(
                plan[k] != source[k]
                for k in ("plan", "availability", "assumptions", "version_no", "option_name")
            )
            or any(
                v != source["conditions"].get(k)
                for k, v in plan["conditions"].items()
                if k not in ("baseline_id", "objective_id", "scene_id", "package_id")
            )
        ):
            raise Conflict("STUDY_INPUTS_CHANGED", ref)
    if action == "start":
        report = queue_batch(db, g, actor, stamp, body, workload["dataset"], workload["plans"], submitted)
        batch_id = report["id"]
        _record(db, g, actor, stamp, "dt.batch.created", batch_id, scope)
    else:
        batch_id = status["batch_id"]
    enqueue(
        db,
        kind="dt.advice",
        generation=g,
        key=_task_key(key),
        now=stamp,
        payload=dict(
            actor=actor,
            study_key=key,
            body=body.model_dump(),
            batch_id=batch_id,
            features=_features(workload),
            model_sha256=advice.MODEL_SHA256,
        ),
    )
    return _study(db, g, ref, members)[0]


def after_run(db, row, stamp):
    """A failed optional study must never roll back the approved run's result."""
    db.execute("SAVEPOINT automatic_study")
    try:
        _schedule(db, row["exercise_id"], row["requested_by"], stamp, row["id"], [])
    except Exception:
        db.execute("ROLLBACK TO automatic_study")
        LOG.warning("Automatic study could not be queued. The projection remains available.")
    finally:
        db.execute("RELEASE automatic_study")


def paired_outlooks(features):
    """Extend the exact replayable prefix without creating thousands of SQLite tasks.

    Repeated rounded values are legitimate draws. Solve each distinct input
    once per option, retaining its multiplicity in every statistic.
    """
    dataset = features["dataset"]
    plans = features["plans"]
    if dataset["generator_version"] != VERSION or dataset["count"] != DRAWS:
        raise ValueError("Unsupported sampling policy")
    library = {step["code"]: step for step in plans[0]["plan"]}
    draws, _, _ = sample(dict(dataset, count=OUTLOOK_DRAWS), library)
    changes = [row["changes"] for row in draws]
    if changes[:DRAWS] != [row["changes"] for row in dataset["cases"]]:
        raise ValueError("Saved cases do not match the paired sample")
    digest = checksum(changes)
    keys = [tuple(tuple(sorted(item.items())) for item in change) for change in changes]
    unique = dict(zip(keys, changes, strict=True))
    for plan in plans:
        resolved = {
            key: simulate(dict(plan, conditions=dict(plan["conditions"], changes=change)))
            for key, change in unique.items()
        }
        results = [resolved[key] for key in keys]
        yield dict(
            attainment=frequency(sum(row["objective_met"] for row in results), len(results), True),
            distinct_inputs=len(unique),
            finished=sum(row["completion_xt"] is not None for row in results),
            median_effort=stats([row["staff_min"] for row in results])["median"],
            seed=dataset["seed"],
            generator_version=VERSION,
            sample_sha256=digest,
        )


def evaluate(payload_json):
    payload = json.loads(payload_json)
    if payload["model_sha256"] != advice.MODEL_SHA256:
        raise ValueError("MODEL_CHANGED")
    try:
        model = advice.model()
        features = payload["features"]
        result = advice.rank(features["plans"], features["dataset"], model)
        for candidate, outlook in zip(result["candidates"], paired_outlooks(features), strict=True):
            candidate["outlook"] = outlook
    except Problem as exc:
        # HTTP exceptions require constructor arguments not carried by pickle.
        # A rejected model must fail this lease without breaking sibling workers.
        raise ValueError(exc.code) from None
    return dict(result=result, model=model, source=checksum(features), digest=checksum(result))


def publish_advice(db, job, output, stamp):
    """Only the active lease can publish. Recheck the actor and frozen inputs."""
    payload = json.loads(job.payload_json)
    g = job.generation
    db.execute("SAVEPOINT advice_publication")
    try:
        actor = payload["actor"]
        scope = _authorize(db, g, actor)
        body = BatchInput.model_validate(payload["body"])
        key = payload["study_key"]
        linked = _batch(db, g, key)
        report = summary(db, g, payload["batch_id"])
        if (
            report["cancelled_at"]
            or not linked
            or linked["id"] != report["id"]
            or report["baseline_id"] != body.baseline_id
            or report["objective_id"] != body.objective_id
            or report["horizon_xt"] != body.horizon_xt
            or report["case_set_id"] != body.case_set_id
            or report["option_version_ids"] != body.option_version_ids
        ):
            raise ValueError("Study unavailable")
        workload = advice.current(db, g, body.model_dump())
        features = _features(workload)
        result = output["result"]
        if (
            payload["model_sha256"] != advice.MODEL_SHA256
            or checksum(output["model"]) != advice.MODEL_SHA256
            or payload["features"] != features
            or checksum(features) != output["source"]
            or checksum(result) != output["digest"]
        ):
            raise ValueError("Advice integrity mismatch")
        if not _saved(db, g, body.case_set_id, body.option_version_ids, key):
            inputs = dict(
                plans=workload["plans"],
                case_set_sha256=workload["dataset"]["input_sha256"],
                automatic_study=key,
            )
            item = advice.store_advice(
                db, g, actor, stamp, body, workload["dataset"], inputs, result, output["model"]
            )
            _record(db, g, actor, stamp, "dt.recommendation.created", item["id"], scope)
    except Problem, Conflict, KeyError, TypeError, ValueError:
        db.execute("ROLLBACK TO advice_publication")
        return "ADVICE_NOT_PUBLISHED"
    finally:
        db.execute("RELEASE advice_publication")
    return None


@router.get("/runs/{id}/automatic-study", operation_id="getAutomaticStudy")
def status(request: Request, xid: str, id: str, members: str = Query("", max_length=1300)) -> AutomaticStudy:
    return view(request, xid, lambda db, g: _study(db, g, id, members.split(",") if members else [])[0])


@router.post("/runs/{id}/automatic-study", operation_id="startAutomaticStudy", status_code=202)
def start(request: Request, xid: str, id: str, body: AutomaticRequest) -> AutomaticStudy:
    return write(
        request,
        xid,
        "dt.study.requested",
        body.model_dump(),
        lambda db, s, now: _schedule(
            db, s.generation, s.actor, now, id, body.run_ids, body.action, body.study_key
        ),
        queue=True,
    )
