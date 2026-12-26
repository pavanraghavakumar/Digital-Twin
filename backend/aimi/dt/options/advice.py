"""Fit and score locally before publishing immutable, scoped decision support."""

import json
import math
import re
from statistics import fmean
from uuid import uuid4

from fastapi import APIRouter, Request
from pydantic import ValidationError

from aimi.core.db import Conflict
from aimi.core.http import Problem

from ..access import change, read
from ..batches.cases import freeze_set
from ..batches.models import BatchInput
from ..batches.routes import common_inputs
from ..batches.studies import StudySummary, studies
from ..picture.common import checksum, encoded, instant, iso
from ..simulation.engine import MINUTE, simulate
from ..simulation.http import Paging, view
from ..simulation.inputs import one, require
from ..simulation.models import Page
from . import learned
from .advice_models import ModelEvidence, Recommendation

router = APIRouter(tags=["Model-assisted advice"])
LIMIT = (
    "Synthetic-only evaluation. Unvalidated for real use pending independent validation and authorization."
)


def _consistent(fitted: ModelEvidence) -> bool:
    """Validate the local recipe and reconcile each held-out slice before scoring."""
    stats = fitted.validation
    training = [i for i in range(learned.GROUPS) if i % 5]
    held = [i for i in range(learned.GROUPS) if not i % 5]
    if (
        fitted.seed != learned.SEED
        or not re.fullmatch("[0-9a-f]{64}", fitted.data_sha256)
        or fitted.training_groups != training
        or fitted.held_out_groups != held
        or stats.metric != learned.METRIC
        or stats.criterion != learned.CRITERION
        or stats.training_count != 2 * len(training)
        or stats.held_out_count != 2 * len(held)
        or stats.exclusions != 0
        or not 0 <= stats.outliers <= stats.held_out_count
        or not 0 <= stats.lower_95 <= stats.brier <= stats.upper_95 <= 1
        or set(stats.domains) != set(learned.DOMAINS)
    ):
        return False
    for domain, values in stats.domains.items():
        expected = sum(2 for group in held if learned.DOMAINS[group % len(learned.DOMAINS)] == domain)
        if (
            set(values) != {"n", "brier", "baseline_brier"}
            or values["n"] != expected
            or not 0 <= values["brier"] <= 1
            or not 0 <= values["baseline_brier"] <= 1
        ):
            return False
    return all(
        math.isclose(
            sum(row["n"] * row[key] for row in stats.domains.values()) / stats.held_out_count,
            getattr(stats, key),
            abs_tol=1e-12,
        )
        for key in ("brier", "baseline_brier")
    )


def model():
    try:
        fitted = ModelEvidence.model_validate(learned.fitted())
        stats = fitted.validation
        if (
            fitted.version != learned.VERSION
            or set(fitted.coefficients) != set(learned.FEATURES)
            or not all(math.isfinite(v) for v in fitted.coefficients.values())
            or not _consistent(fitted)
            or not 0 <= stats.brier < stats.baseline_brier <= 1
        ):
            raise ValueError("Invalid model")
        return fitted.model_dump()
    except (TypeError, ValueError, ValidationError, ArithmeticError, RuntimeError, OSError) as exc:
        raise Problem(
            503, "MODEL_UNAVAILABLE", "A verified local model is required for learned recommendations."
        ) from exc


def score(plan, cases, coefficients):
    c = plan["conditions"]
    nominal = simulate(plan)
    activities = {v["code"]: v for v in plan["plan"]}
    timeline = [
        dict(
            activity_code=a["activity_code"],
            status=a["status"],
            staff=a["staff"],
            staff_min=a["staff_min"],
            delay_cause=a["delay_cause"],
            start_xt=iso(a["start_xt"]),
            end_xt=iso(a["end_xt"]),
            required_refs=activities[a["activity_code"]]["required_refs"],
        )
        for a in nominal["activities"]
    ]
    rows = [learned.features(plan["plan"], c, plan["availability"], case["changes"]) for case in cases]
    weights = [coefficients[name] for name in learned.FEATURES]
    scores = [learned.sigmoid(math.sumprod(row, weights)) for row in rows]
    means = dict(zip(learned.FEATURES, map(fmean, zip(*rows, strict=True)), strict=True))
    contributions = {k: coefficients[k] * value for k, value in means.items()}
    limitations = []
    if not 3 <= len(activities) <= 6:
        limitations.append("The training examples contain three to six activities.")
    if any(not 2 <= a["duration_min"] <= 23 or a["staff"] > 5 for a in activities.values()):
        limitations.append("Nominal duration or staff count lies outside synthetic training support.")
    if c["max_concurrent_staff"] is None or not 3 <= c["max_concurrent_staff"] <= 12:
        limitations.append("Concurrent staff must be known and within the training range of 3 to 12 people.")
    if not 15 <= (c["deadline_xt"] - c["baseline_xt"]) / MINUTE <= 75:
        limitations.append("The deadline is outside the 15 to 75 minute training window.")
    if c["max_staff_min"] is None or not 70 <= c["max_staff_min"] <= 270:
        limitations.append("The effort budget is outside the training range of 70 to 270 staff-minutes.")
    reasons = nominal["failure_reasons"].copy()
    if nominal["completion_xt"] is None and "incomplete_activity" not in reasons:
        reasons.append("incomplete_activity")
    targets = [v["end_xt"] for v in nominal["activities"] if v["activity_code"] in c["completion"]]
    return dict(
        name=plan["option_name"],
        score=fmean(scores),
        score_min=min(scores),
        score_max=max(scores),
        feasible=not reasons,
        reasons=reasons,
        limitations=limitations,
        support="insufficient_support" if limitations else "synthetic_only",
        features=means,
        contributions=contributions,
        timeline=timeline,
        completion_xt=iso(nominal["completion_xt"]),
        staff_min=nominal["staff_min"],
        deadline_margin_min=(c["deadline_xt"] - max(targets)) / MINUTE if None not in targets else None,
        staff_margin_min=c["max_staff_min"] - nominal["staff_min"]
        if c["max_staff_min"] is not None
        else None,
    )


def rank(plans, dataset, fitted):
    candidates = [score(plan, dataset["cases"], fitted["coefficients"]) for plan in plans]
    eligible = [i for i, r in enumerate(candidates) if r["feasible"] and not r["limitations"]]
    winner = max(
        eligible, key=lambda i: (candidates[i]["score"], -candidates[i]["staff_min"], -i), default=None
    )
    message = (
        "Highest mean learned score among nominally feasible candidates with training support. "
        "Ties use less effort, then submission order."
        if winner is not None
        else "No candidate is both nominally feasible and within model support."
    )
    c = plans[0]["conditions"]
    return dict(
        horizon_xt=iso(c["horizon_xt"]),
        deadline_xt=iso(c["deadline_xt"]),
        max_staff_min=c["max_staff_min"],
        max_concurrent_staff=c["max_concurrent_staff"],
        candidates=candidates,
        winner=winner,
        assumptions=plans[0]["assumptions"],
        approval_required=True,
        explanation=message
        + " Scores summarize paired synthetic scenarios. The timeline and hard checks use unmodified inputs. Review a comparison before independent approval.",
        validation_state=LIMIT,
        case_count=dataset["count"],
        case_set_sha256=dataset["input_sha256"],
        baseline_sha256=c["baseline_sha256"],
    )


def saved(db, g, key):
    item = one(db, "SELECT * FROM dt_recommendation WHERE exercise_id=? AND id=?", g, key)
    ids = [
        r[0]
        for r in db.execute(
            """SELECT v.id FROM dt_recommendation_option ro
        JOIN dt_option_version v ON v.id=ro.option_version_id JOIN dt_option o ON o.id=v.option_id
        WHERE ro.recommendation_id=? AND o.exercise_id=? ORDER BY ro.ordinal""",
            (key, g),
        )
    ]
    result = json.loads(item["result_json"])
    fitted = json.loads(item["model_json"])
    if (
        checksum(result) != item["result_sha256"]
        or checksum(fitted) != item["model_sha256"]
        or checksum(json.loads(item["inputs_json"])) != item["input_sha256"]
        or len(result["candidates"]) != len(ids)
    ):
        raise Problem(409, "ADVICE_INTEGRITY", "The recommendation no longer matches its saved evidence.")
    ordinal = result.pop("winner")
    for version, candidate in zip(ids, result["candidates"], strict=True):
        candidate["option_version_id"] = version
    return dict(
        result,
        id=key,
        model=fitted,
        created_at=iso(item["created_at"]),
        recommended_option_version_id=ids[ordinal] if ordinal is not None else None,
        **{
            k: item[k]
            for k in (
                "baseline_id",
                "objective_id",
                "case_set_id",
                "model_sha256",
                "input_sha256",
                "result_sha256",
            )
        },
    )


def current(db, g, body):
    workload = common_inputs(db, g, body)
    plan = workload["plans"][0]
    at = plan["conditions"]["baseline_xt"]
    clock = one(db, "SELECT clock_xt FROM dt_exercise WHERE id=?", g)[0]
    require(
        at <= clock
        and all(
            not f[k] or instant(f[k]) <= at
            for r in plan["baseline"]["records"]
            for f in r["fields"]
            for k in ("received_xt", "observed_xt")
        ),
        "baseline_id",
        "Do not use future observations or a baseline ahead of the exercise clock.",
    )
    return workload


@router.post("/recommendations", operation_id="createRecommendation")
def recommend(request: Request, xid: str, body: BatchInput) -> Recommendation:
    payload = body.model_dump()
    require(
        len(body.option_version_ids) >= 2, "option_version_ids", "Compare at least two saved alternatives."
    )
    data = read(request, xid, lambda db, s: current(db, s.generation, payload), "dt.run.execute")
    fitted = model()
    dataset = data["dataset"]
    result = rank(data["plans"], dataset, fitted)
    inputs = dict(plans=data["plans"], case_set_sha256=dataset["input_sha256"])

    def publish(db, s):
        g = s.generation
        if g != data["generation"]:
            raise Conflict("STALE_GENERATION", s.correlation_id)
        if one(db, "SELECT status FROM dt_exercise WHERE id=?", g)[0] != "open":
            raise Problem(409, "EXERCISE_CLOSED", "Open this exercise before saving recommendations.")
        if checksum(current(db, g, payload)["plans"]) != checksum(inputs["plans"]):
            raise Conflict("ADVICE_INPUTS_CHANGED", s.correlation_id)
        now = request.app.state.now()
        freeze_set(db, g, dataset, now)
        key = str(uuid4())
        db.execute(
            """INSERT INTO dt_recommendation(id,exercise_id,baseline_id,objective_id,case_set_id,
               inputs_json,result_json,model_json,model_sha256,input_sha256,result_sha256,created_by,created_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                key,
                g,
                body.baseline_id,
                body.objective_id,
                body.case_set_id,
                encoded(inputs),
                encoded(result),
                encoded(fitted),
                checksum(fitted),
                checksum(inputs),
                checksum(result),
                s.actor,
                now,
            ),
        )
        db.executemany(
            "INSERT INTO dt_recommendation_option VALUES(?,?,?)",
            [(key, v, i) for i, v in enumerate(body.option_version_ids)],
        )
        return saved(db, g, key)

    return change(request, xid, "dt.run.execute", "dt.recommendation.created", payload, publish)


@router.get("/recommendations/{id}", operation_id="getRecommendation")
def get_advice(request: Request, xid: str, id: str) -> Recommendation:
    return view(request, xid, lambda db, g: saved(db, g, id))


@router.get("/recommendations", operation_id="listRecommendations")
def list_recommendations(request: Request, xid: str, paging: Paging) -> Page[StudySummary]:
    return studies(request, xid, paging, "recommendations")
