"""Offline, read-only evaluation of saved exercise queue or service schedule predictions.

Private protocol and reference observations remain with the evaluator. Never writes
to the application, acceptance register, protocol, model, or observations.
"""

import argparse
import getpass
import hashlib
import json
import sys
from collections import Counter
from datetime import UTC, datetime
from math import sqrt
from pathlib import Path
from random import Random
from statistics import NormalDist, fmean
from typing import Annotated, Literal

import httpx
from pydantic import Field, TypeAdapter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from aimi.core.http import Strict  # noqa: E402
from aimi.dt.adversary import model as tree  # noqa: E402
from aimi.dt.adversary.models import AdversaryResult  # noqa: E402
from aimi.dt.adversary.review import MAX_SUMMARY, QueueDisclosure, external_path, source_pin  # noqa: E402
from aimi.dt.collection import CODES as COLLECTION_CODES  # noqa: E402
from aimi.dt.options import advice, learned  # noqa: E402
from aimi.dt.options.advice_models import Recommendation  # noqa: E402
from aimi.dt.picture.common import checksum, instant, iso  # noqa: E402
from aimi.dt.picture.models import Assumption, BaselineDetail, EvidenceItem, PictureConflict  # noqa: E402
from aimi.dt.simulation.engine import ENGINE  # noqa: E402

Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Key = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$")]
Time = Annotated[str, Field(max_length=32)]
ACTIONS = ("idle", "wait", "submit_one", "submit_pair")
SAMPLES = 1000
SEED = 118109
Z95 = NormalDist().inv_cdf(0.975)
DEMOS = {"EX-NORTH-01", "EX-YARD-01", "EX-AIR-01", "EX-PORT-01", "EX-LANTERN-01", *COLLECTION_CODES}


class Hold(ValueError):
    """Only fixed, non-sensitive reason codes may be returned to the terminal."""


def require(condition, code):
    if not condition:
        raise Hold(code)


class Authority(Strict):
    # Digests refer to private records, never to copies shipped with the appliance.
    rights_sha256: Digest
    provenance_sha256: Digest
    separation_review_sha256: Digest
    deidentification_sha256: Digest
    authorised: bool
    expires_utc: Time


class Binding(Strict):
    exercise: Key
    generation: Key
    result_id: Key
    option_version_id: Key | None = None
    option_ordinal: int | None = Field(default=None, ge=0, le=7)
    input_sha256: Digest
    result_sha256: Digest
    baseline_sha256: Digest
    package_sha256: Digest | None = None


class Fingerprints(Strict):
    site_period_sha256: Digest
    episode_sha256: Digest
    related_cluster_sha256: Digest


class Member(Fingerprints):
    key: Key


class PriorUse(Fingerprints):
    source: Literal["training", "development", "previous_evaluation"]


class Exclusion(Strict):
    key: Key
    reason: Literal["out_of_scope", "insufficient_evidence", "unresolved_label", "duplicate", "prior_use"]


class Inventory(Strict):
    # Fingerprints only. No outcomes or free text go into the blinded protocol.
    population: list[Member] = Field(min_length=2, max_length=20000)
    exclusions: list[Exclusion] = Field(max_length=20000)
    prior_use: list[PriorUse] = Field(max_length=20000)


class Episode(Member):
    split: Literal["analysis", "held_out"]
    domain: Literal["queue", "readiness", "allocation", "service"]
    decision_xt: Time
    binding: Binding | None = None
    stratum: int | None = Field(default=None, ge=1, le=20)


class Reference(Strict):
    observed_xt: Time
    outcome: Literal["met", "missed", "idle", "wait", "submit_one", "submit_pair"]


class Protocol(Strict):
    schema_version: Literal["offline-model-evaluation-1", "offline-model-evaluation-2"]
    origin: Literal["synthetic_qa", "authorised_deidentified"]
    authority: Authority | None = None
    reviewer: Key
    model_author: Key
    custodian: Key
    revision: Annotated[str, Field(pattern=r"^[a-f0-9]{40}$")]
    source_sha256: Digest
    population_sha256: Digest
    exclusions_sha256: Digest
    prior_use_sha256: Digest | None = None
    inventory: Inventory | None = None
    excluded_count: int = Field(ge=0)
    reference_sha256: Digest
    model: Literal["queue", "schedule"]
    model_version: Key
    model_sha256: Digest
    engine: Key
    seed: int | None
    training_sha256: Digest | None
    metric: Literal["macro_f1", "brier"]
    comparator: Literal["better_of_majority_and_single", "constant_training_rate"]
    minimum_per_outcome: int = Field(ge=1)
    minimum_improvement: float = Field(ge=0, le=1)
    minimum_macro_f1: float | None = Field(default=None, ge=0, le=1)
    minimum_recall: float | None = Field(default=None, ge=0, le=1)
    episodes: list[Episode] = Field(min_length=2, max_length=5000)


def check_authority(p):
    """Permission to handle references can expire during replay or scoring."""
    if p.origin == "authorised_deidentified":
        require(p.authority and p.authority.authorised, "NO_AUTHORITY")
        require(instant(p.authority.expires_utc) > datetime.now(UTC).timestamp() * 1000, "EXPIRED_AUTHORITY")
    else:
        require(p.authority is None, "QA_HAS_NO_AUTHORITY")


def check_inventory(p):
    if p.schema_version == "offline-model-evaluation-1":
        require(
            p.origin == "synthetic_qa" and not p.inventory and not p.prior_use_sha256, "INVENTORY_REQUIRED"
        )
        return
    require(p.inventory is not None and p.prior_use_sha256 is not None, "INVENTORY_REQUIRED")
    inventory = p.inventory
    for name in ("population", "exclusions", "prior_use"):
        require(
            checksum([row.model_dump() for row in getattr(inventory, name)]) == getattr(p, name + "_sha256"),
            "INVENTORY_DIGEST",
        )
    roster = {row.key: row for row in inventory.population}
    removed = {row.key for row in inventory.exclusions}
    included = {row.key for row in p.episodes}
    require(
        len(roster) == len(inventory.population)
        and len(removed) == len(inventory.exclusions) == p.excluded_count
        and not included & removed
        and set(roster) == included | removed,
        "POPULATION_ACCOUNTING",
    )
    for name in Fingerprints.model_fields:
        prior = {getattr(row, name) for row in inventory.prior_use}
        for episode in p.episodes:
            fingerprint = getattr(episode, name)
            require(fingerprint == getattr(roster[episode.key], name), "POPULATION_IDENTITY")
            require(fingerprint not in prior, "PRIOR_USE_OVERLAP")


def validate_protocol(p):
    require(p.source_sha256 == source_pin(), "SOURCE_DIGEST")
    require(len({x.casefold() for x in (p.reviewer, p.model_author, p.custodian)}) == 3, "ROLE_CONFLICT")
    check_authority(p)
    if p.model == "queue":
        require(
            p.metric == "macro_f1"
            and p.comparator == "better_of_majority_and_single"
            and p.minimum_per_outcome >= 30
            and p.minimum_improvement >= 0.10
            and (p.minimum_macro_f1 or 0) >= 0.75
            and (p.minimum_recall or 0) >= 0.60
            and p.seed is None
            and p.training_sha256 is None
            and p.engine == tree.ENGINE
            and tree.PINS.get(p.model_version) == p.model_sha256,
            "QUEUE_PROTOCOL",
        )
    else:
        require(
            p.metric == "brier"
            and p.comparator == "constant_training_rate"
            and p.minimum_macro_f1 is None
            and p.minimum_recall is None
            and p.model_version == learned.VERSION
            and p.seed == learned.SEED
            and p.engine == ENGINE
            and p.training_sha256,
            "SCHEDULE_PROTOCOL",
        )
    # One independent episode per site-period and related cluster. Never count
    # candidate variants from the same comparison as independent observations.
    for field in ("key", "site_period_sha256", "episode_sha256", "related_cluster_sha256"):
        require(len({getattr(e, field) for e in p.episodes}) == len(p.episodes), "RELATED_EPISODES")
    held = [e for e in p.episodes if e.split == "held_out"]
    analysis = [e for e in p.episodes if e.split == "analysis"]
    require(held and analysis, "EMPTY_SPLIT")
    check_inventory(p)
    if p.origin == "authorised_deidentified" or any(e.stratum is not None for e in held):
        require(all(e.stratum is not None for e in held), "STRATUM_COVERAGE")
    cutoff = min(instant(e.decision_xt) for e in held)
    require(max(instant(e.decision_xt) for e in analysis) < cutoff, "SPLIT_ORDER")
    for e in p.episodes:
        require((e.domain == "queue") == (p.model == "queue"), "WRONG_DOMAIN")
        b = e.binding
        require((b is not None) == (e.split == "held_out"), "UNBOUND_EPISODE")
        if b:
            require((b.option_version_id is None) == (p.model == "queue"), "OPTION_BINDING")
            if p.model == "queue" or p.origin == "authorised_deidentified":
                require((b.option_ordinal is None) == (p.model == "queue"), "OPTION_ORDINAL")
            require((b.package_sha256 is not None) == (p.model == "queue"), "PACKAGE_BINDING")
    for field in ("input_sha256", "baseline_sha256"):
        require(len({getattr(e.binding, field) for e in held}) == len(held), "REUSED_INPUT")
    results = {(e.binding.exercise, e.binding.generation, e.binding.result_id) for e in held}
    require(len(results) == len(held), "REUSED_RESULT")
    return analysis, held, cutoff


def references(p, raw, cutoff):
    require(hashlib.sha256(raw).hexdigest() == p.reference_sha256, "REFERENCE_DIGEST")
    labels = TypeAdapter(dict[Key, Reference]).validate_python(decode(raw))
    require(set(labels) == {e.key for e in p.episodes}, "LABEL_COVERAGE")
    for e in p.episodes:
        r = labels[e.key]
        require((r.outcome in ACTIONS) == (p.model == "queue"), "WRONG_TARGET")
        observed = instant(r.observed_xt)
        require(instant(e.decision_xt) < observed, "LABEL_TIME")
        require(e.split != "analysis" or observed < cutoff, "FUTURE_ANALYSIS_LABEL")
    return labels


def read(client, path, generation=None):
    headers = {"X-Generation": generation} if generation else {}
    response = client.get("/api/v1/" + path, headers=headers, follow_redirects=False)
    require(response.status_code == 200, "API_ACCESS_OR_EVIDENCE_UNAVAILABLE")
    data = decode(response.content)
    if generation:
        require(data["generation"] == generation and data["data_origin"] == "synthetic", "SCOPE_MISMATCH")
    return data


def check_reviewer(client, p, held):
    identity = read(client, "auth/me")
    require(
        identity["username"] == p.reviewer
        and not identity["must_change_password"]
        and identity["user_id"].casefold() not in {p.model_author.casefold(), p.custodian.casefold()},
        "REVIEWER",
    )
    require(all(g["scope_id"] is not None for g in identity["grants"]), "READ_ONLY_REVIEWER_REQUIRED")
    for scope, generation in {(e.binding.exercise, e.binding.generation) for e in held}:
        roles = [g for g in identity["grants"] if g["scope_id"] == scope]
        require(
            roles
            and all(
                g["role_code"] == "DT_VIEWER"
                and g["generation"] == generation
                and set(g["permissions"]) == {"dt.exercise.read"}
                for g in roles
            ),
            "READ_ONLY_REVIEWER_REQUIRED",
        )
    return identity["user_id"]


def queue_prediction(p, b, data, at):
    row = AdversaryResult.model_validate(data)
    require(
        row.status == "succeeded"
        and row.model_version == row.model.model_version == p.model_version
        and row.model_sha256 == row.model.model_sha256 == p.model_sha256
        and row.engine_version == row.model.engine_version == p.engine
        and instant(row.baseline_xt) == at,
        "QUEUE_PIN",
    )
    frozen = dict(
        data_origin="synthetic",
        baseline_xt=at,
        baseline_sha256=b.baseline_sha256,
        package_sha256=b.package_sha256,
        model=row.model.model_dump(),
        config=row.config.model_dump(),
        observations=[
            {
                k: instant(v) if k.endswith("_xt") and v is not None else v
                for k, v in item.model_dump().items()
            }
            for item in row.observations
        ],
    )
    require(checksum(frozen) == b.input_sha256, "QUEUE_INPUT_DIGEST")
    rerun = tree.simulate(frozen)
    require(rerun["trace"] == data["trace"] and rerun["result_sha256"] == b.result_sha256, "QUEUE_REPLAY")
    first = row.trace[0]
    simple = "idle" if not first.waiting else "wait" if not first.available else "submit_one"
    return first.action, simple


def training_rate(p):
    # Recreate the frozen recipe's training prevalence; never fit the constant
    # on evaluation outcomes. Model evidence also pins the preprocessing text.
    fitted = advice.model()
    rows = list(learned._scenarios())
    require(
        checksum(fitted) == p.model_sha256
        and checksum(rows) == p.training_sha256 == fitted["data_sha256"]
        and fitted["seed"] == p.seed
        and fitted["training_groups"] == sorted({g for g, *_ in rows if g % 5})
        and fitted["held_out_groups"] == sorted({g for g, *_ in rows if not g % 5}),
        "SCHEDULE_TRAINING_PIN",
    )
    return fmean(y for g, _, _, y in rows if g % 5)


def schedule_prediction(p, b, data, at):
    item = Recommendation.model_validate(data)
    require(
        checksum(data["model"]) == p.model_sha256
        and item.model.version == p.model_version
        and item.model.seed == p.seed
        and item.model.data_sha256 == p.training_sha256
        and item.validation_state == advice.LIMIT
        and item.approval_required
        and item.explanation.strip()
        and at < instant(item.deadline_xt) <= instant(item.horizon_xt),
        "SCHEDULE_PIN",
    )
    # The wire representation resolves the saved winner ordinal to an option
    # ID and decorates each candidate. Undo only those transport enrichments.
    payload = {
        k: data[k]
        for k in (
            "horizon_xt",
            "deadline_xt",
            "max_staff_min",
            "max_concurrent_staff",
            "assumptions",
            "approval_required",
            "explanation",
            "validation_state",
            "case_count",
            "case_set_sha256",
            "baseline_sha256",
        )
    }
    ids = [row.option_version_id for row in item.candidates]
    require(2 <= len(ids) == len(set(ids)) <= 8 and b.option_version_id in ids, "OPTION_IDENTITY")
    # Restores can remap local version IDs. The result digest seals the order,
    # so pin the selected row as well as its current exercise-scoped ID.
    selected = ids.index(b.option_version_id)
    require(b.option_ordinal is None or b.option_ordinal == selected, "OPTION_ORDINAL")
    # Manual and pre-outlook studies did not store an outlook key. The response
    # schema supplies null for them. Every populated paired outlook is sealed
    # evidence, including its sample identity, counts and interval. Preserve all
    # other nulls exactly as recorded (for example an unfinished schedule).
    payload["candidates"] = [
        {k: v for k, v in row.items() if k != "option_version_id" and not (k == "outlook" and v is None)}
        for row in data["candidates"]
    ]
    eligible = [
        i
        for i, row in enumerate(item.candidates)
        if row.feasible and not row.limitations and row.support == "synthetic_only"
    ]
    winner = max(
        eligible, key=lambda i: (item.candidates[i].score, -item.candidates[i].staff_min, -i), default=None
    )
    require(
        item.recommended_option_version_id == (ids[winner] if winner is not None else None),
        "INELIGIBLE_WINNER",
    )
    payload["winner"] = winner
    require(checksum(payload) == b.result_sha256, "SCHEDULE_RESULT_DIGEST")
    for row in item.candidates:
        require(
            0 <= row.score_min <= row.score <= row.score_max <= 1
            and row.timeline
            and row.feasible == (not row.reasons)
            and row.support == ("insufficient_support" if row.limitations else "synthetic_only")
            and set(row.features) == set(learned.FEATURES)
            and row.contributions == {k: item.model.coefficients[k] * v for k, v in row.features.items()},
            "SCHEDULE_EXPLANATION",
        )
    selection = item.candidates[selected]
    require(selection.support == "synthetic_only" and not selection.limitations, "OUT_OF_SUPPORT")
    return selection.score, None


class BusinessAvailability(Strict):
    """The baseline preserves only the reviewed status and its journal receipt."""

    availability: Literal["known_available", "known_limited", "known_unavailable"]
    fingerprint: Digest
    confidence: int = Field(ge=1, le=100)
    quality: int = Field(ge=1, le=100)
    observed_at: Time
    received_at: Time
    mapping_seq: int = Field(gt=0)
    receipt_seq: int = Field(gt=0)
    receipt_sha256: Digest


class CapturedEvidence(Strict):
    reports: list[EvidenceItem]
    assumptions: list[Assumption]
    conflict: PictureConflict | None
    winner_id: str | None
    placement: dict
    committed_seq: int
    business_availability: BusinessAvailability | None = None


def check_baseline(baseline, at, *, synthetic_qa=False):
    """Check the sealed inputs, including non-winning evidence, before opening labels."""
    error = "FUTURE_OR_UNBOUND_EVIDENCE"
    business_refs = set()

    def timely(item):
        if item.observed_xt is None or item.received_xt is None:
            return item.observed_xt is None and item.received_xt is None
        return instant(item.observed_xt) <= instant(item.received_xt) <= at

    require(len({r.entity_id for r in baseline.records}) == len(baseline.records), error)
    for record in baseline.records:
        require(
            record.baseline_id == baseline.id
            and timely(record)
            and (record.position is None or timely(record.position))
            and record.fields
            and len({f.field_code for f in record.fields}) == len(record.fields),
            error,
        )
        for field in record.fields:
            require(
                field.baseline_id == baseline.id and field.entity_id == record.entity_id and timely(field),
                error,
            )
            evidence = CapturedEvidence.model_validate(field.evidence)
            reports = {r.report_id: r for r in evidence.reports}
            require(len(reports) == len(evidence.reports), error)
            for report in evidence.reports:
                require(
                    report.entity_id == record.entity_id
                    and report.field_code == field.field_code
                    and timely(report)
                    and report.winner == (report.report_id == evidence.winner_id),
                    error,
                )
            winner = reports.get(evidence.winner_id)
            if evidence.winner_id is not None:
                require(
                    winner
                    and winner.withdrawn_by is None
                    and (winner.observed_xt, winner.received_xt, winner.value)
                    == (field.observed_xt, field.received_xt, field.reported_value),
                    error,
                )
            else:
                require(field.observed_xt is None and field.reported_value is None, error)
            for assumption in evidence.assumptions:
                require(
                    assumption.entity_id == record.entity_id
                    and assumption.field_code == field.field_code
                    and instant(assumption.adopted_xt) <= at,
                    error,
                )
            if "business_availability" in evidence.model_fields_set:
                # Journal timestamps use server time. They do not establish
                # availability at a historical exercise instant.
                require(synthetic_qa, "HISTORICAL_BUSINESS_INPUT")
                stamp = evidence.business_availability
                require(
                    stamp is not None
                    and field.field_code == "availability"
                    and field.adopted_id is None
                    and record.assumption_id is None
                    and record.exercise_ref not in business_refs
                    and stamp.confidence <= stamp.quality
                    and instant(stamp.observed_at)
                    <= instant(stamp.received_at)
                    <= instant(baseline.created_at)
                    and stamp.availability == field.effective_value == record.decision_availability
                    and record.reported_availability == (field.reported_value or "unknown"),
                    error,
                )
                business_refs.add(record.exercise_ref)
            elif field.adopted_id is not None:
                require(
                    any(
                        a.id == field.adopted_id and a.current and a.value == field.effective_value
                        for a in evidence.assumptions
                    ),
                    error,
                )
            else:
                require(field.effective_value == field.reported_value, error)
            if conflict := evidence.conflict:
                require(
                    conflict.entity_id == record.entity_id
                    and conflict.field_code == field.field_code
                    and instant(conflict.opened_xt) <= at
                    and conflict.closed_xt is None
                    and all(reports.get(r.report_id) == r for r in conflict.evidence),
                    error,
                )
    return bool(business_refs)


def check_queue_evidence(baseline, row):
    """A planning override cannot become a recorded observation in a queue prediction."""
    observed = {
        record.exercise_ref: (
            field.reported_value or "unknown",
            field.observed_xt,
            field.received_xt,
            field.evidence["conflict"] is not None,
        )
        for record in baseline.records
        for field in record.fields
        if field.field_code == "availability"
    }
    require(
        len(observed) == len(row["observations"])
        and observed
        == {
            item["exercise_ref"]: (
                item["availability"],
                item["observed_xt"],
                item["received_xt"],
                item["conflicting"],
            )
            for item in row["observations"]
        },
        "QUEUE_OBSERVATIONS",
    )


def prediction(client, p, episode):
    b = episode.binding
    base = f"dt/exercises/{b.exercise}/"

    def get(path):
        return read(client, base + path, b.generation)

    scope = get("status")
    at = instant(episode.decision_xt)
    # The authenticated generation determines the source. Never rely on a
    # custodian's origin declaration to make a bundled exercise historical.
    code = TypeAdapter(Key).validate_python(scope["code"]).upper()
    require(
        scope["id"] == b.exercise
        and code != "EX-LANTERN-01"
        and (p.origin == "synthetic_qa" or (code not in DEMOS and not code.startswith("EX-AI-")))
        and scope["connectivity"] == "Isolated"
        and instant(scope["clock_xt"]) >= at,
        "EXERCISE_SOURCE",
    )
    is_queue = p.model == "queue"
    path = f"adversary/runs/{b.result_id}/" if is_queue else f"recommendations/{b.result_id}"
    row = get(path + "result" if is_queue else path)
    require(
        row["id"] == b.result_id
        and row["input_sha256"] == b.input_sha256
        and row["result_sha256"] == b.result_sha256
        and row["model_sha256"] == p.model_sha256
        and row["baseline_sha256"] == b.baseline_sha256,
        "EVIDENCE_DIGEST",
    )
    baseline_id = TypeAdapter(Key).validate_python(row["baseline_id"])
    baseline = BaselineDetail.model_validate(get(f"baselines/{baseline_id}"))
    require(
        baseline.id == baseline_id
        and baseline.content_sha256 == b.baseline_sha256
        and instant(baseline.baseline_xt) == at
        and baseline.records,
        "BASELINE_PIN",
    )
    has_business = check_baseline(baseline, at, synthetic_qa=p.origin == "synthetic_qa")
    if is_queue:
        check_queue_evidence(baseline, row)
    replay = get(path + "replay" if is_queue else path)
    # Only the transport sequence may advance between two independent reads.
    require(
        type(replay.get("seq")) is int
        and replay["seq"] >= row["seq"]
        and row == {**replay, "seq": row["seq"]},
        "REPLAY_CHANGED",
    )
    result = (queue_prediction if is_queue else schedule_prediction)(p, b, row, at)
    if is_queue:
        return result, None
    winner = row["recommended_option_version_id"]
    choice = (
        "no_recommendation"
        if winner is None
        else ("recommended" if winner == b.option_version_id else "other_option")
    )
    return result, (instant(row["deadline_xt"]), choice, has_business)


def queue_scores(rows, majority):
    def measure(pairs):
        counts = Counter(pairs)
        table = {}
        for action in ACTIONS:
            tp = counts[action, action]
            n = sum(counts[action, cls] for cls in ACTIONS)
            calls = sum(counts[cls, action] for cls in ACTIONS)
            table[action] = dict(
                n=n,
                predicted=calls,
                true_positives=tp,
                precision=tp / calls if calls else None,
                recall=tp / n if n else None,
                # Preserve the locked four-class macro average even in draws
                # where a class has neither an observation nor a prediction.
                f1=2 * tp / max(n + calls, 1),
            )
        return fmean(row["f1"] for row in table.values()), table, counts

    score, classes, matrix = measure((truth, guess) for truth, guess, _ in rows)
    single = measure((truth, simple) for truth, _, simple in rows)[0]
    constant = measure((truth, majority) for truth, _, _ in rows)[0]
    return dict(
        score=score,
        majority=constant,
        single=single,
        improvement=score - max(single, constant),
        classes=classes,
        failures=sum(t != g for t, g, _ in rows),
        confusion={t: {g: matrix[t, g] for g in ACTIONS} for t in ACTIONS},
    )


def schedule_scores(rows, rate):
    errors = [(score - (truth == "met")) ** 2 for truth, score, _ in rows]
    loss = fmean(errors)
    constant = fmean((rate - (truth == "met")) ** 2 for truth, _, _ in rows)
    return dict(
        score=loss,
        training_rate=rate,
        constant=constant,
        improvement=constant - loss,
        outliers=sum(v >= 0.75**2 for v in errors),
    )


def wilson_95(successes, n):
    """Pointwise interval on a proportion of independent episodes, including 0/n and n/n."""
    if not n:
        return None
    centre = successes + Z95**2 / 2
    half = Z95 * sqrt(successes * (n - successes) / n + Z95**2 / 4)
    denominator = n + Z95**2
    return [
        (centre - half) / denominator if successes else 0.0,
        (centre + half) / denominator if successes != n else 1.0,
    ]


def choice_outcomes(observations):
    """Only score what was observed. No imputed outcomes for unexecuted alternatives."""
    result = {}
    for group in ("recommended", "other_option", "no_recommendation"):
        outcomes = [outcome for category, outcome in observations if category == group]
        n = len(outcomes)
        met = outcomes.count("met")
        result[group] = dict(
            n=n, met=met, missed=n - met, met_rate=met / n if n else None, met_rate_95=wilson_95(met, n)
        )
    require(sum(group["n"] for group in result.values()) == len(observations), "CHOICE_COVERAGE")
    return result


def descriptive_accuracy(rows, comparator, queue):
    """Classify only for reporting. Never feed an accuracy cutoff into ranking or acceptance."""
    n = len(rows)

    def summary(correct):
        return dict(correct=correct, n=n, fraction=correct / n, wilson_95=wilson_95(correct, n))

    if queue:
        hits = sum(truth == guess for truth, guess, _ in rows)
        baselines = dict(
            majority=summary(sum(truth == comparator for truth, _, _ in rows)),
            single=summary(sum(truth == simple for truth, _, simple in rows)),
        )
    else:
        hits = sum((truth == "met") == (guess >= 0.5) for truth, guess, _ in rows)
        baselines = dict(
            constant=summary(sum((truth == "met") == (comparator >= 0.5) for truth, _, _ in rows))
        )
    return dict(
        rule="exact_first_action" if queue else "met_if_score_at_least_0.5",
        **summary(hits),
        comparators=baselines,
    )


def paired_intervals(score, rows, comparator, fields):
    # Draw a complete episode once, then compute the forecast and both
    # comparators on exactly those indices. Retain only scalar statistics.
    if len(rows) < 2:
        return {field + "_95": None for field in fields}
    rng = Random(SEED)
    draws = {field: [] for field in fields}
    for _ in range(SAMPLES):
        sampled = score(rng.choices(rows, k=len(rows)), comparator)
        for field, values in draws.items():
            values.append(sampled[field])
    for values in draws.values():
        values.sort()
    return {field + "_95": [values[24], values[974]] for field, values in draws.items()}


def metrics(p, rows, comparator):
    require(rows, "EMPTY_EVALUATION")
    queue = p.model == "queue"
    actions = ACTIONS if queue else ("met", "missed")
    require(all(truth in actions for truth, _, _ in rows), "WRONG_TARGET")
    if queue:
        require(
            comparator in ACTIONS
            and all(guess in ACTIONS and simple in ACTIONS for _, guess, simple in rows),
            "QUEUE_PREDICTION",
        )
    else:

        def probability(value):
            return type(value) in (int, float) and 0 <= value <= 1

        require(
            probability(comparator)
            and all(probability(guess) and simple is None for _, guess, simple in rows),
            "SCHEDULE_PREDICTION",
        )
    score = queue_scores if queue else schedule_scores
    stats = score(rows, comparator)
    counts = Counter(row[0] for row in rows)
    underpowered = [key for key in actions if counts[key] < p.minimum_per_outcome]
    fields = ("score", "improvement", "majority", "single") if queue else ("score", "improvement", "constant")
    stats.update(paired_intervals(score, rows, comparator, fields))
    meets = (
        not underpowered
        and stats["improvement"] >= p.minimum_improvement
        and stats["improvement_95"] is not None
        and stats["improvement_95"][0] > 0
    )
    if queue:
        for item in stats["classes"].values():
            item["precision_95"] = wilson_95(item["true_positives"], item["predicted"])
            item["recall_95"] = wilson_95(item["true_positives"], item["n"])
        meets = (
            meets
            and stats["score"] >= p.minimum_macro_f1
            and all(
                v["recall"] is not None and v["recall"] >= p.minimum_recall for v in stats["classes"].values()
            )
        )
    else:
        stats["calibration"] = []
        for i in range(5):
            batch = [(v, t == "met") for t, v, _ in rows if min(int(v * 5), 4) == i]
            if batch:
                met = sum(x[1] for x in batch)
                stats["calibration"].append(
                    dict(
                        lower=i / 5,
                        upper=(i + 1) / 5,
                        n=len(batch),
                        mean_score=fmean(x[0] for x in batch),
                        met=met,
                        observed_rate=met / len(batch),
                        observed_rate_95=wilson_95(met, len(batch)),
                    )
                )
    return dict(
        n=len(rows),
        counts={key: counts[key] for key in actions},
        accuracy=descriptive_accuracy(rows, comparator, queue),
        outcomes_below_minimum=underpowered,
        sufficient_support=not underpowered,
        bootstrap_replicates=SAMPLES if len(rows) >= 2 else 0,
        statistical_thresholds_met=meets,
        **stats,
    )


def evaluate(client, protocol_raw, protocol_sha256, read_references):
    require(hashlib.sha256(protocol_raw).hexdigest() == protocol_sha256, "PROTOCOL_DIGEST")
    p = Protocol.model_validate(decode(protocol_raw))
    analysis, held, cutoff = validate_protocol(p)
    user = check_reviewer(client, p, held)
    comparator = training_rate(p) if p.model == "schedule" else None
    predictions = [prediction(client, p, e) for e in held]
    require(user == check_reviewer(client, p, held), "REVIEWER_CHANGED")
    # No labels are loaded until all pinned forecasts have been verified.
    require(p.source_sha256 == source_pin(), "SOURCE_DIGEST")
    check_authority(p)
    raw_labels = read_references()
    check_authority(p)
    labels = references(p, raw_labels, cutoff)
    if p.model == "queue":
        counts = Counter(labels[e.key].outcome for e in analysis)
        comparator = max(ACTIONS, key=counts.__getitem__)
    rows = []
    observations = []
    with_business = 0
    for e, (forecast, selection) in zip(held, predictions, strict=True):
        label = labels[e.key]
        if p.model == "schedule":
            deadline, choice, has_business = selection
            with_business += has_business
            if label.outcome == "missed":
                require(instant(label.observed_xt) >= deadline, "PREMATURE_MISS")
            observations.append((choice, label.outcome))
        rows.append((label.outcome, *forecast))
    domains = sorted({e.domain for e in held})
    strata = sorted({e.stratum for e in held if e.stratum is not None})
    overall = metrics(p, rows, comparator)
    inventory = p.inventory
    provenance = dict(
        inventory_checked=inventory is not None,
        population_sha256=p.population_sha256,
        exclusions_sha256=p.exclusions_sha256,
        prior_use_sha256=p.prior_use_sha256,
        reference_sha256=p.reference_sha256,
        split_sha256=checksum([e.model_dump() for e in p.episodes]),
        population_count=len(inventory.population) if inventory else None,
        excluded_by_reason=dict(Counter(x.reason for x in inventory.exclusions)) if inventory else None,
        prior_use_by_source=dict(Counter(x.source for x in inventory.prior_use)) if inventory else None,
        held_out_count=len(held),
        scored_count=len(rows),
    )
    report = dict(
        schema_version=p.schema_version,
        origin=p.origin,
        validation_status="Unvalidated",
        release="hold",
        provenance=provenance,
        thresholds=dict(
            minimum_per_outcome=p.minimum_per_outcome,
            minimum_improvement=p.minimum_improvement,
            minimum_macro_f1=p.minimum_macro_f1,
            minimum_recall=p.minimum_recall,
            positive_lower_improvement_bound_required=True,
        ),
        revision=p.revision,
        source_sha256=p.source_sha256,
        protocol_sha256=protocol_sha256,
        model=p.model,
        model_version=p.model_version,
        model_sha256=p.model_sha256,
        engine=p.engine,
        seed=p.seed,
        training_sha256=p.training_sha256,
        comparator=p.comparator,
        metric=p.metric,
        analysis_count=len(analysis),
        excluded_count=p.excluded_count,
        bootstrap=dict(seed=SEED, replicates=SAMPLES, unit="independent episode", method="paired percentile"),
        overall=overall,
        slices={
            d: overall
            if len(domains) == 1
            else metrics(p, [r for e, r in zip(held, rows, strict=True) if e.domain == d], comparator)
            for d in domains
        },
        strata={
            str(s): overall
            if len(strata) == 1
            else metrics(p, [r for e, r in zip(held, rows, strict=True) if e.stratum == s], comparator)
            for s in strata
        },
    )
    if p.model == "schedule":
        report["observed_options"] = choice_outcomes(observations)
        provenance["held_out_with_business_inputs"] = with_business
    # Keep separate slice results visible. A good overall score cannot establish
    # support for a domain with no observations or an underpowered subgroup.
    report["missing_domains"] = sorted(
        set(("queue",) if p.model == "queue" else learned.DOMAINS) - set(domains)
    )
    report["all_reported_slices_supported"] = all(
        item.get("sufficient_support") is True
        for item in [overall, *report["slices"].values(), *report["strata"].values()]
    )
    check_authority(p)
    require(user == check_reviewer(client, p, held), "REVIEWER_CHANGED")
    require(p.source_sha256 == source_pin(), "SOURCE_DIGEST")
    check_authority(p)
    return report


def write_queue_candidate(path, p, report):
    """Derive an unsigned disclosure from this run, never from an imported score file."""
    check_authority(p)
    require(
        p.schema_version == "offline-model-evaluation-2"
        and p.origin == "authorised_deidentified"
        and p.model == "queue"
        and p.model_version == tree.ACTIVE_VERSION,
        "AUTHORISED_ACTIVE_QUEUE_REQUIRED",
    )
    provenance, stats = report["provenance"], report["overall"]
    require(
        provenance["inventory_checked"]
        and provenance["held_out_count"] == provenance["scored_count"] == stats["n"]
        and not report["missing_domains"]
        and report["all_reported_slices_supported"]
        and stats["sufficient_support"]
        and set(stats["classes"]) == set(ACTIONS)
        and sum(c["n"] for c in stats["classes"].values()) == stats["n"],
        "INCOMPLETE_QUEUE_EVIDENCE",
    )
    disclosure = QueueDisclosure(
        schema_version="queue-disclosure-1",
        model=p.model,
        origin=p.origin,
        source_sha256=p.source_sha256,
        minimum_per_outcome=p.minimum_per_outcome,
        least_supported_count=min(c["n"] for c in stats["classes"].values()),
        minimum_recall=p.minimum_recall,
        minimum_macro_f1=p.minimum_macro_f1,
        minimum_improvement=p.minimum_improvement,
        summary=dict(
            model_version=p.model_version,
            model_sha256=p.model_sha256,
            engine_version=p.engine,
            reviewed_at=iso(int(datetime.now(UTC).timestamp() * 1000)),
            expires_at=iso(instant(p.authority.expires_utc)),
            episodes=stats["n"],
            macro_f1=stats["score"],
            macro_f1_low=stats["score_95"][0],
            macro_f1_high=stats["score_95"][1],
            min_recall=min(c["recall"] for c in stats["classes"].values()),
            better_baseline=max(stats["majority"], stats["single"]),
            improvement=stats["improvement"],
            improvement_low=stats["improvement_95"][0],
            improvement_high=stats["improvement_95"][1],
            statistical_thresholds_met=stats["statistical_thresholds_met"],
        ),
    )
    disclosure.checked(tree.load().metadata())
    data = disclosure.model_dump_json().encode("utf-8")
    require(len(data) <= MAX_SUMMARY, "DISCLOSURE_SIZE")
    destination = external_path(path)
    check_authority(p)
    with destination.open("xb") as stream:
        stream.write(data)


def decode(raw):
    def unique(pairs):
        values = dict(pairs)
        require(len(values) == len(pairs), "DUPLICATE_JSON_KEY")
        return values

    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique)


def private(path):
    try:
        value = external_path(path)
    except ValueError as exc:
        raise Hold("PRIVATE_FILE_REQUIRED") from exc
    limit = 16 * 1024 * 1024
    require(value.is_file(), "PRIVATE_FILE_REQUIRED")
    require(value.stat().st_size <= limit, "FILE_LIMIT")
    with value.open("rb") as stream:
        raw = stream.read(limit + 1)
    require(len(raw) <= limit, "FILE_LIMIT")
    return raw


def model_pins():
    """Read the installed recipes without a session, reference file or validation claim."""
    fitted = advice.model()
    queue = tree.load()
    return dict(
        source_sha256=source_pin(),
        schedule=dict(
            model="schedule",
            model_version=fitted["version"],
            model_sha256=checksum(fitted),
            seed=fitted["seed"],
            training_sha256=fitted["data_sha256"],
            engine=ENGINE,
        ),
        queue=dict(
            model="queue",
            model_version=queue.model_version,
            model_sha256=queue.model_sha256,
            seed=None,
            training_sha256=None,
            engine=tree.ENGINE,
        ),
    )


def main():
    if sys.argv[1:] == ["--source-sha256"]:
        print(source_pin())
        return 0
    if sys.argv[1:] == ["--model-pins"]:
        print(json.dumps(model_pins(), indent=2))
        return 0
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--protocol", type=Path, required=True)
    cli.add_argument("--protocol-sha256", required=True)
    cli.add_argument("--references", type=Path, required=True)
    cli.add_argument("--port", type=int, default=8765)
    cli.add_argument(
        "--queue-summary",
        type=Path,
        help="Create a new unsigned aggregate outside the checkout for independent review (authorised queue only).",
    )
    args = cli.parse_args()
    try:
        require(1024 <= args.port <= 65535, "PORT")
        raw = private(args.protocol)
        require(hashlib.sha256(raw).hexdigest() == args.protocol_sha256, "PROTOCOL_DIGEST")
        p = Protocol.model_validate(decode(raw))
        validate_protocol(p)
        require(sys.stdin.isatty(), "INTERACTIVE_LOGIN_REQUIRED")
        with httpx.Client(
            base_url=f"http://127.0.0.1:{args.port}", trust_env=False, follow_redirects=False, timeout=30
        ) as client:
            csrf = read(client, "auth/bootstrap")["csrf_token"]
            login = client.post(
                "/api/v1/auth/login",
                json={"username": p.reviewer, "password": getpass.getpass("Local reviewer password: ")},
                headers={"X-CSRF-Token": csrf},
            )
            require(login.status_code == 200, "LOGIN")
            try:
                report = evaluate(client, raw, args.protocol_sha256, lambda: private(args.references))
            finally:
                logout = client.post(
                    "/api/v1/auth/logout", headers={"X-CSRF-Token": login.json()["csrf_token"]}
                )
                require(logout.status_code == 204, "LOGOUT")
        output = json.dumps(report, sort_keys=True, indent=2, allow_nan=False)
        check_authority(p)
        # Preserve the original private report even when the requested disclosure
        # is not permitted. A held-out set must not be replayed to recover it.
        print(output, flush=True)
        if args.queue_summary is not None:
            try:
                write_queue_candidate(args.queue_summary, p, report)
            except Exception:
                print(
                    json.dumps(
                        dict(validation_status="Unvalidated", release="hold", error="DISCLOSURE_WITHHELD")
                    ),
                    file=sys.stderr,
                )
                return 3
        return 0
    except Hold as exc:
        message = str(exc)
    except Exception:
        # API bodies, Pydantic input fragments, protected paths and user identifiers
        # are all private. Never expose a traceback or pass them through to stdout.
        message = "INVALID_OR_UNAVAILABLE_EVIDENCE"
    print(json.dumps(dict(validation_status="Unvalidated", release="hold", error=message)), file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
