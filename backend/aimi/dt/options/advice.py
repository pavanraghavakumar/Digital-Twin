"""Fit and score locally before publishing immutable, scoped decision support."""

import json
import math
import re
from functools import lru_cache
from statistics import fmean
from uuid import uuid4

from fastapi import APIRouter, Request
from pydantic import ValidationError

from aimi.core.db import Conflict
from aimi.core.http import Problem

from ..access import change, read
from ..batches.cases import case_set, freeze_set
from ..batches.models import BatchInput
from ..batches.routes import common_inputs
from ..batches.studies import StudySummary, studies
from ..picture.common import checksum, encoded, instant, iso
from ..simulation.engine import MINUTE, simulate
from ..simulation.http import Paging, view
from ..simulation.inputs import OBJECTIVES, objective_row, one, plan_steps, require, templates
from ..simulation.models import Page
from . import learned
from .advice_models import ModelEvidence, Recommendation

router = APIRouter(tags=["Model-assisted advice"])
LIMIT = (
    "Synthetic-only evaluation. Unvalidated for real use pending independent validation and authorization."
)
# Pin the complete locally fitted package measured for this release, including
# its coefficients and evaluation. See docs/measurements/schedule-v3-mvp.json.
# This identifies the synthetic package. It grants no operational approval.
MODEL_SHA256 = "656cf211d3455dda222cbe90feb80075bcd935e9ceac0abb55ca9b298b260649"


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
        evidence = fitted.model_dump()
        stats = fitted.validation
        if (
            fitted.version != learned.VERSION
            or set(fitted.coefficients) != set(learned.FEATURES)
            or not all(math.isfinite(v) for v in fitted.coefficients.values())
            or not _consistent(fitted)
            or not 0 <= stats.brier < stats.baseline_brier <= 1
            or checksum(evidence) != MODEL_SHA256
        ):
            raise ValueError("Invalid model")
        return evidence
    except (TypeError, ValueError, ValidationError, ArithmeticError, RuntimeError, OSError) as exc:
        raise Problem(
            503, "MODEL_UNAVAILABLE", "A verified local model is required for learned recommendations."
        ) from exc


@lru_cache(maxsize=1)
def _feature_bounds():
    """Use only training groups to detect extrapolation in a declared case."""
    rows = [x for group, _, x, _ in learned._scenarios() if group % 5]
    return tuple((min(column), max(column)) for column in zip(*rows, strict=True))


def _case_limitations(rows, cases):
    bounds = _feature_bounds()
    outside = 0
    features = set()
    for row, case in zip(rows, cases, strict=True):
        unsupported = {
            name.replace("_", " ")
            for name, value, (low, high) in zip(learned.FEATURES, row, bounds, strict=True)
            if not low <= value <= high
        }
        if any(change["kind"] == "headcount" and change["people"] < 3 for change in case["changes"]):
            unsupported.add("concurrent staff")
        if unsupported:
            outside += 1
            features.update(unsupported)
    if not outside:
        return []
    return [
        f"{outside} of {len(rows)} shared cases exceed the synthetic training range for "
        f"{', '.join(sorted(features))}. Scores include these cases for inspection only."
    ]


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
    if any(not 2 <= a["duration_min"] <= 23 for a in activities.values()) or not (
        55 <= (c["horizon_xt"] - c["baseline_xt"]) / MINUTE <= 105
    ):
        limitations.append(
            "Training covers 2 to 23 minutes per nominal activity and a 55 to 105 minute horizon."
        )
    if (
        c["max_concurrent_staff"] is None
        or not 3 <= c["max_concurrent_staff"] <= 12
        or any(a["staff"] > 5 for a in activities.values())
    ):
        limitations.append("Training covers 3 to 12 concurrent staff and up to 5 people per activity.")
    if not 15 <= (c["deadline_xt"] - c["baseline_xt"]) / MINUTE <= 75:
        limitations.append("The deadline is outside the 15 to 75 minute training window.")
    if c["max_staff_min"] is None or not 70 <= c["max_staff_min"] <= 270:
        limitations.append("The effort budget is outside the training range of 70 to 270 staff-minutes.")
    if not limitations:
        limitations.extend(_case_limitations(rows, cases))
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


def _eligible(candidates):
    return sorted(
        (
            i
            for i, row in enumerate(candidates)
            if row["feasible"] and not row["limitations"] and row["support"] == "synthetic_only"
        ),
        key=lambda i: (-candidates[i]["score"], candidates[i]["staff_min"], i),
    )


def _explain(candidates, eligible):
    if not eligible:
        return "No candidate is both nominally feasible and within model support."
    best = candidates[eligible[0]]
    message = (
        f"{best['name']} ranked first among {len(eligible)} eligible alternatives out of {len(candidates)}. "
        f"The nominal schedule uses {best['staff_min']} staff-minutes, leaving "
        f"{best['staff_margin_min']} staff-minutes of budget and {best['deadline_margin_min']:g} minutes "
        "before the objective deadline."
    )
    if len(eligible) > 1:
        other = candidates[eligible[1]]
        if best["score"] == other["score"]:
            reason = "lower effort" if best["staff_min"] < other["staff_min"] else "submission order"
            message += f" Mean scores tied with {other['name']}. The tie was resolved by {reason}."
        else:
            message += (
                f" Its mean model score was {best['score']:.4f} compared with "
                f"{other['score']:.4f} for {other['name']}."
            )
            differences = {k: best["contributions"][k] - other["contributions"][k] for k in learned.FEATURES}
            key = max(differences, key=lambda k: abs(differences[k]))
            if abs(differences[key]) >= 0.001:
                message += (
                    f" The largest difference in mean log-odds contributions was "
                    f"{key.replace('_', ' ')} ({differences[key]:+.3f})."
                )
    return message


def rank(plans, dataset, fitted):
    candidates = [score(plan, dataset["cases"], fitted["coefficients"]) for plan in plans]
    eligible = _eligible(candidates)
    c = plans[0]["conditions"]
    return dict(
        horizon_xt=iso(c["horizon_xt"]),
        deadline_xt=iso(c["deadline_xt"]),
        max_staff_min=c["max_staff_min"],
        max_concurrent_staff=c["max_concurrent_staff"],
        candidates=candidates,
        winner=eligible[0] if eligible else None,
        assumptions=plans[0]["assumptions"],
        approval_required=True,
        explanation=_explain(candidates, eligible)
        + " Scores are averaged across the same synthetic cases. The range shows the lowest and highest "
        "case scores. The model evaluation describes uncertainty. Feasibility uses unmodified inputs. "
        "Independent approval requires a separate saved comparison.",
        validation_state=LIMIT,
        case_count=dataset["count"],
        case_set_sha256=dataset["input_sha256"],
        baseline_sha256=c["baseline_sha256"],
    )


def _linked_versions(db, g, item, inputs, result):
    # Restore assigns new local IDs to the same immutable evidence. Match
    # content and ordinal rather than equating the old IDs to the current ones.
    baseline = one(
        db, "SELECT content_sha256 FROM dt_baseline WHERE exercise_id=? AND id=?", g, item["baseline_id"]
    )
    objective = objective_row(one(db, OBJECTIVES + " AND o.id=?", g, item["objective_id"]))
    dataset = case_set(db, g, item["case_set_id"])
    candidates = result["candidates"]
    eligible = _eligible(candidates)
    winner = result["winner"]
    if (
        not 2 <= len(candidates) <= 8
        or result["approval_required"] is not True
        or (winner is not None and type(winner) is not int)
        or winner != (eligible[0] if eligible else None)
        or result["baseline_sha256"] != baseline[0]
        or result["case_set_sha256"] != inputs["case_set_sha256"]
        or result["case_set_sha256"] != dataset["input_sha256"]
        or result["case_count"] != dataset["count"]
        or not dataset["frozen_at"]
    ):
        raise ValueError("Inconsistent saved study")
    versions = db.execute(
        """SELECT ro.ordinal,v.id,v.version_no,v.plan_json,v.content_sha256,o.name,o.exercise_id
           FROM dt_recommendation_option ro
           JOIN dt_option_version v ON v.id=ro.option_version_id JOIN dt_option o ON o.id=v.option_id
           WHERE ro.recommendation_id=? ORDER BY ro.ordinal""",
        (item["id"],),
    )
    library = templates(db, g)
    ids = []
    for index, (version, plan, candidate) in enumerate(
        zip(versions, inputs["plans"], candidates, strict=True)
    ):
        data = json.loads(version["plan_json"])
        if (
            version["exercise_id"] != g
            or version["ordinal"] != index
            or version["version_no"] != plan["version_no"]
            or version["name"] != plan["option_name"]
            or version["name"] != candidate["name"]
            or checksum(data) != version["content_sha256"]
            or plan_steps(data, library, plan["availability"]) != plan["plan"]
            or plan["conditions"]["baseline_sha256"] != baseline[0]
            or any(
                plan["objective"][k] != objective[k]
                for k in ("name", "completion", "deadline_xt", "max_staff_min", "max_concurrent_staff")
            )
        ):
            raise ValueError("Inconsistent recommendation link")
        ids.append(version["id"])
    return ids


def saved(db, g, key):
    item = one(db, "SELECT * FROM dt_recommendation WHERE exercise_id=? AND id=?", g, key)
    try:
        result = json.loads(item["result_json"])
        fitted = json.loads(item["model_json"])
        inputs = json.loads(item["inputs_json"])
        if (
            checksum(result) != item["result_sha256"]
            or checksum(fitted) != item["model_sha256"]
            or checksum(inputs) != item["input_sha256"]
        ):
            raise ValueError("Invalid recommendation digest")
        ids = _linked_versions(db, g, item, inputs, result)
    except (Problem, TypeError, ValueError, KeyError, IndexError) as exc:
        raise Problem(
            409, "ADVICE_INTEGRITY", "The recommendation no longer matches its saved evidence."
        ) from exc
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


def store_advice(db, g, actor, now, body, dataset, inputs, result, fitted):
    """One immutable recommendation format for interactive and leased studies."""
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
            actor,
            now,
        ),
    )
    db.executemany(
        "INSERT INTO dt_recommendation_option VALUES(?,?,?)",
        [(key, v, i) for i, v in enumerate(body.option_version_ids)],
    )
    return saved(db, g, key)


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
        return store_advice(db, g, s.actor, now, body, dataset, inputs, result, fitted)

    return change(request, xid, "dt.run.execute", "dt.recommendation.created", payload, publish)


@router.get("/recommendations/{id}", operation_id="getRecommendation")
def get_advice(request: Request, xid: str, id: str) -> Recommendation:
    return view(request, xid, lambda db, g: saved(db, g, id))


@router.get("/recommendations", operation_id="listRecommendations")
def list_recommendations(request: Request, xid: str, paging: Paging) -> Page[StudySummary]:
    return studies(request, xid, paging, "recommendations")
