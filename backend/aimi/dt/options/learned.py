"""Offline logistic regression for synthetic schedule resilience.

No stored decisions, exercise outcomes or benchmark answer keys enter training.
Both alternative plans from a scenario share the same split and disruption.
"""

import math
from functools import lru_cache
from random import Random
from statistics import fmean, stdev

from ..picture.common import checksum
from ..simulation.engine import MINUTE, _nominal, simulate

VERSION = "schedule-logit-3"
SEED = 693310
METRIC = "Held-out Brier loss, lower is better"
CRITERION = "Accept for synthetic ranking only when held-out Brier loss is below the training-rate baseline."
DOMAINS = ("readiness", "allocation", "service")
GROUPS = 360
FEATURES = (
    "intercept",
    "deadline_slack",
    "effort_slack",
    "capacity_slack",
    "unavailable",
    "horizon_slack",
    "sequential_share",
    "tightest_margin",
    "delay_buffer",
)


def _normal(value):
    return max(-2.0, min(2.0, value))


def _delay_buffer(steps, conditions, available, bounds, peak, limit, blocked, effort):
    """Spare minutes per task on the declared schedule, before any hidden delays."""
    if blocked:
        return -2.0
    if peak > limit:
        # Only the starts and finishes are used. Apply the case once, using the
        # same queue discipline as the planner. Never use a realised outcome.
        projection = simulate(
            dict(
                plan=list(steps.values()),
                conditions=dict(conditions, max_concurrent_staff=limit, changes=[]),
                availability=available,
            )
        )
        bounds = {
            row["activity_code"]: (row["start_xt"], row["end_xt"])
            for row in projection["activities"]
        }
    budget = conditions["max_staff_min"]
    spare = (budget - effort) / sum(a["staff"] for a in steps.values()) if budget is not None else math.inf
    if any(end is None or end > conditions["horizon_xt"] for _, end in bounds.values()):
        return -2.0
    # Count consecutive work slots, including a task waiting for staff to
    # finish other work. Parallel tasks sharing a slot count only once.
    depth_at_end = {}
    for code, (begin, end) in sorted(bounds.items(), key=lambda item: item[1]):
        depth = depth_at_end.get(begin, 0) + 1
        depth_at_end[end] = max(depth_at_end.get(end, 0), depth)
        cutoff = conditions["horizon_xt"]
        if code in conditions["completion"]:
            cutoff = min(cutoff, conditions["deadline_xt"])
        spare = min(spare, (cutoff - end) / (MINUTE * depth))
    return _normal(spare - 1.5)


def features(plan, conditions, available, changes=()):
    """Only input information known before running the plan, including declared scenarios."""
    steps = {v["code"]: v.copy() for v in plan}
    limit = conditions["max_concurrent_staff"] or sum(a["staff"] for a in plan)
    for change in changes:
        if change["kind"] == "duration":
            steps[change["code"]]["duration_min"] += change["minutes"]
        else:
            limit = min(limit, change["people"])
    start = conditions["baseline_xt"]
    bounds = _nominal(steps, start)
    finish = max(b[1] for b in bounds.values())
    needed = max(bounds[k][1] for k in conditions["completion"])
    effort = sum(a["duration_min"] * a["staff"] for a in steps.values())
    budget = conditions["max_staff_min"] or 2 * effort
    events = []
    blocked = 0
    for code, a in steps.items():
        begin, end = bounds[code]
        events.extend([(begin, a["staff"]), (end, -a["staff"])])
        if any(
            available[r] != "known_available"
            and not (available[r] == "known_limited" and a.get("accepts_limited"))
            for r in a.get("required_refs", [])
        ):
            blocked += 1
    peak = now = 0
    for _, delta in sorted(events):
        now += delta
        peak = max(peak, now)
    # A generous time limit cannot compensate for missing staff-minutes.
    # Use both critical-path time and the work that must fit by each cutoff.
    # Count a shared predecessor once even when it feeds several objectives.
    required = set(conditions["completion"])
    pending = list(required)
    while pending:
        for parent in steps[pending.pop()]["predecessors"]:
            if parent not in required:
                required.add(parent)
                pending.append(parent)
    needed_effort = sum(steps[k]["duration_min"] * steps[k]["staff"] for k in required)
    deadline = conditions["deadline_xt"] - start
    horizon = conditions["horizon_xt"] - start
    margin = min(
        deadline / (needed - start),
        horizon / (finish - start),
        budget / effort,
        deadline * limit / (MINUTE * needed_effort),
        horizon * limit / (MINUTE * effort),
    ) - 1.0
    return [
        1.0,
        _normal((conditions["deadline_xt"] - needed) / (needed - start)),
        _normal((budget - effort) / effort),
        _normal((limit - peak) / peak),
        float(bool(blocked)),
        _normal((conditions["horizon_xt"] - finish) / (finish - start)),
        sum(bool(a["predecessors"]) for a in plan) / len(plan),
        _normal(margin),
        _delay_buffer(steps, conditions, available, bounds, peak, limit, blocked, effort),
    ]


def scenario_pairs(seed):
    """Recreate paired synthetic inputs. Keep the hidden delays out of ranking."""
    rng = Random(seed)
    for group in range(GROUPS):
        domain = DOMAINS[group % 3]
        n = rng.randint(3, 6)
        capacity = rng.randint(3, 12)
        durations = [rng.randint(4, 23) for _ in range(n)]
        latent = [rng.choice([0, 0, 1, 2, 4]) for _ in range(n)]
        availability = {"asset": "known_available" if rng.random() < 0.90 else "known_unavailable"}
        deadline = rng.randint(15, 75)
        conditions = dict(
            baseline_xt=0,
            horizon_xt=rng.randint(55, 105) * MINUTE,
            deadline_xt=deadline * MINUTE,
            completion=[str(i) for i in range(n)],
            max_concurrent_staff=capacity,
            max_staff_min=rng.randint(70, 270),
        )
        base_staff = [rng.randint(1, 4) for _ in range(n)]
        alternatives = []
        for allocation in (0, 1):
            plan = []
            for i in range(n):
                previous = []
                if domain == "service" and i:
                    previous = [str(i - 1)]
                elif domain == "readiness" and i == n - 1:
                    previous = [str(j) for j in range(i)]
                plan.append(
                    dict(
                        code=str(i),
                        staff=base_staff[i] + allocation,
                        duration_min=max(2, durations[i] - 3 * allocation),
                        predecessors=previous,
                        required_refs=["asset"] if i == 0 else [],
                    )
                )
            alternatives.append(plan)
        yield group, domain, alternatives, conditions, availability, latent


def _scenarios(seed=SEED):
    for group, domain, alternatives, conditions, availability, latent in scenario_pairs(seed):
        for plan in alternatives:
            # The unobserved disturbance is used only to generate labels.
            realised = [dict(a, duration_min=a["duration_min"] + latent[i]) for i, a in enumerate(plan)]
            simulated = simulate(dict(plan=realised, conditions=conditions, availability=availability))
            yield group, domain, features(plan, conditions, availability), int(simulated["objective_met"])


def sigmoid(logit):
    return 1 / (1 + math.exp(-max(-45, min(45, logit))))


def _predict(weights, x):
    return sigmoid(math.sumprod(weights, x))


def _fit(training):
    # Fixed training recipe, no held-out examples used in optimization or normalization.
    coefficients = [0.0] * len(FEATURES)
    for _ in range(320):
        gradients = [0.0] * len(coefficients)
        for _, _, x, y in training:
            error = y - _predict(coefficients, x)
            for j, value in enumerate(x):
                gradients[j] += value * error
        for j, total in enumerate(gradients):
            coefficients[j] += 0.9 * (total / len(training) - (0.002 * coefficients[j] if j else 0))
    return [round(v, 12) for v in coefficients]


@lru_cache(maxsize=1)
def fitted():
    rows = list(_scenarios())
    training = [r for r in rows if r[0] % 5]
    held = [r for r in rows if not r[0] % 5]
    weights = _fit(training)
    rate = fmean(r[3] for r in training)
    residuals = [(g, d, _predict(weights, x) - y, (rate - y) ** 2) for g, d, x, y in held]

    def domain_stats(r):
        return dict(
            n=len(r), brier=fmean(err**2 for _, _, err, _ in r), baseline_brier=fmean(v[-1] for v in r)
        )

    overall = domain_stats(residuals)
    train_ids = sorted({r[0] for r in training})
    held_ids = sorted({r[0] for r in held})
    groups = [fmean(err**2 for g, _, err, _ in residuals if g == key) for key in held_ids]
    interval = 1.96 * stdev(groups) / math.sqrt(len(groups))
    validation = dict(
        metric=METRIC,
        baseline=f"Constant training success fraction {rate:.6f}",
        criterion=CRITERION,
        training_count=len(training),
        held_out_count=len(held),
        exclusions=0,
        outliers=sum(abs(v[2]) >= 0.75 for v in residuals),
        brier=overall["brier"],
        baseline_brier=overall["baseline_brier"],
        lower_95=max(0.0, overall["brier"] - interval),
        upper_95=min(1.0, overall["brier"] + interval),
        domains={d: domain_stats([r for r in residuals if r[1] == d]) for d in DOMAINS},
        uncertainty="Approximate 95% interval over independent held-out scenario-group mean losses. Outliers have absolute prediction error at least 0.75.",
    )
    return dict(
        name="Local logistic schedule model",
        version=VERSION,
        seed=SEED,
        data_sha256=checksum(rows),
        target="Meeting the objective under unobserved synthetic task delays of 0 to 4 minutes.",
        preprocessing=(
            "Scale each margin by nominal need and clip to ±2. Tightest margin covers the deadline, "
            "horizon, staff capacity, total effort and shared prerequisites. Delay buffer estimates "
            "extra minutes per task after staffing waits. Take the smaller of time left per consecutive "
            "work slot and effort left per assigned worker across tasks, subtract 1.5 minutes and clip "
            "to ±2. Blocked or unfinished work takes the floor. Availability and the share of tasks "
            "with predecessors are separate inputs. Average per-case logits and scores separately."
        ),
        training_groups=train_ids,
        held_out_groups=held_ids,
        coefficients=dict(zip(FEATURES, weights, strict=True)),
        validation=validation,
    )
