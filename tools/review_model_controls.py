"""Reproduce internal model controls on synthetic inputs, without any private files or server."""

import json
from collections import Counter
from itertools import batched, product
from statistics import fmean
from types import SimpleNamespace

import evaluate_offline_models as review

SEEDS = (11810901, 11810902, 11810903)


def schedule_controls():
    """Keep one preselected allocation per group so the two alternatives are never counted twice."""
    learned = review.learned
    fitted = review.advice.model()
    weights = [fitted["coefficients"][key] for key in learned.FEATURES]
    development = list(learned._scenarios())
    if learned.SEED in SEEDS or len(set(SEEDS)) != len(SEEDS):
        raise ValueError("Disjoint seeds required")
    rate = fmean(y for group, _, _, y in development if group % 5)
    prior = {tuple(features) for _, _, features, _ in development}
    rows = []
    duplicates = overlap = 0
    seen = set()
    for seed in SEEDS:
        for group, pair in enumerate(batched(learned._scenarios(seed), 2, strict=True)):
            if any(item[0] != group for item in pair):
                raise ValueError("Unexpected scenario group")
            _, domain, features, outcome = pair[group % 2]
            key = tuple(features)
            duplicates += key in seen
            overlap += key in prior
            seen.add(key)
            rows.append((domain, "met" if outcome else "missed", learned._predict(weights, features), None))
    if len(rows) != learned.GROUPS * len(SEEDS):
        raise ValueError("Incomplete synthetic cohort")

    def describe(domain=None):
        # Reuse the private evaluator's statistics only. No threshold or review decision is exported.
        sample = [row[1:] for row in rows if domain is None or row[0] == domain]
        controls = SimpleNamespace(model="schedule", minimum_per_outcome=1, minimum_improvement=0)
        stats = review.metrics(controls, sample, rate)
        return {
            field: stats[field]
            for field in (
                "n",
                "counts",
                "score",
                "score_95",
                "constant",
                "improvement",
                "improvement_95",
                "outliers",
                "accuracy",
                "calibration",
            )
        }

    return dict(
        model_sha256=review.checksum(fitted),
        model_version=fitted["version"],
        development_sha256=fitted["data_sha256"],
        seeds=SEEDS,
        training_rate=rate,
        repeat_features=duplicates,
        development_feature_overlap=overlap,
        overall=describe(),
        domains={domain: describe(domain) for domain in learned.DOMAINS},
    )


def queue_controls(version, pair_threshold):
    """Exercise all four actions and expiry in a bounded grid. These are invariants, not truth labels."""
    tree = review.tree
    package = tree.load(version)
    actions = Counter()
    checks = 0
    for waiting, slots, arrivals in product((0, 1, 2, 1000), range(4), (0, 1, 100)):
        observations = [
            dict(
                exercise_ref=f"desk-{index}",
                availability="known_available",
                observed_xt=0,
                received_xt=0,
                expires_xt=tree.MINUTE,
                receipt_seq=index + 1,
                conflicting=index >= slots,
                basis="recorded",
            )
            for index in range(3)
        ]
        data = dict(
            data_origin="synthetic",
            baseline_xt=0,
            baseline_sha256=review.checksum(observations),
            package_sha256=review.checksum("synthetic grid"),
            model=package.metadata(),
            config=dict(waiting=waiting, arrivals_per_minute=arrivals, duration_min=3),
            observations=observations,
        )
        result = tree.simulate(data)
        if result != tree.simulate(data) or len(result["trace"]) != 3:
            raise ValueError("Replay changed or incomplete")
        checks += 1
        for offset, step in enumerate(result["trace"]):
            active = slots if offset < 2 else 0
            limit = 2 if active >= pair_threshold else min(active, 1)
            served = min(limit, waiting)
            action = ("wait" if waiting else "idle", "submit_one", "submit_pair")[served]
            if (step["waiting"], step["available"], step["action"], step["remaining"]) != (
                waiting,
                active,
                action,
                waiting - served,
            ):
                raise ValueError("Unexpected branch or queue state")
            actions[action] += 1
            waiting += arrivals - served
    if set(actions) != set(review.ACTIONS):
        raise ValueError("Action coverage incomplete")
    return dict(model_sha256=package.model_sha256, repeatable_traces=checks, actions=actions)


if __name__ == "__main__":
    result = dict(
        origin="synthetic_qa",
        release="hold",
        validation_status="Unvalidated",
        source_sha256=review.source_pin(),
        schedule=schedule_controls(),
        queue={v: queue_controls(v, n) for v, n in (("1.0.0", 2), ("1.1.0", 3))},
    )
    print(json.dumps(result, indent=2, sort_keys=True, allow_nan=False))
