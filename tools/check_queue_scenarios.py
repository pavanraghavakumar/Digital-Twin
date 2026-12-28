"""Replay paired synthetic service queues offline. Print aggregate QA evidence only."""

import json
import sys
from collections import Counter
from pathlib import Path
from random import Random

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from aimi.dt.adversary import jobs, model  # noqa: E402
from aimi.dt.picture.common import checksum, encoded, instant  # noqa: E402

SEED = 10911804
PAIRS = 1200
MINUTE = 60_000
# Expected thresholds from docs/adversary.md, independent of the loaded selector.
PAIR_AT = {"1.0.0": 2, "1.1.0": 3}
ACTIONS = {"idle", "wait", "submit_one", "submit_pair"}


def scenarios(seed, count):
    """Generate one frozen set of observations per pair, before selecting a package."""
    rng = Random(seed)
    for index in range(count):
        start = instant("2026-01-01T23:59:59.999Z") + index * 86_400_000
        waiting = rng.choice([0, 1, 2, 1000, rng.randint(3, 999)])
        arrivals = rng.choice([0, 1, 2, 100, rng.randint(3, 99)])
        minutes = rng.choice([1, 2, 60, rng.randint(3, 59)])
        size = rng.randint(1, 20)
        # Anchor cases guarantee exact limits and a threshold disagreement at two slots.
        if index < 4:
            waiting, arrivals, minutes, size = (
                (1000, 100, 60, 1),
                (0, 0, 1, 1),
                (2, 0, 3, 2),
                (0, 2, 4, 3),
            )[index]
        records = []
        for slot in range(size):
            state = rng.choice(["known_available"] * 4 + ["known_limited", "known_unavailable", "unknown"])
            conflict = rng.randrange(5) == 0
            # Whole-minute reporting intervals staggered by one millisecond around the cutoff.
            age = rng.choice([0, 1, MINUTE - 1, MINUTE, MINUTE + 1, rng.randint(0, 3 * MINUTE)])
            interval = rng.choice([1, 2, minutes, rng.randint(1, 60)])
            if index < 4:
                state, conflict, age, interval = "known_available", False, MINUTE, index or 1
            observed = start - age
            missing = state == "unknown" and slot > 0 and rng.choice([True, False])
            records.append(
                dict(
                    exercise_ref=f"desk-{slot}",
                    availability=state,
                    observed_xt=None if missing else observed,
                    received_xt=None if missing else observed + rng.randint(0, age),
                    expires_xt=None if missing else observed + interval * MINUTE,
                    receipt_seq=None,
                    conflicting=conflict and not missing,
                    basis="recorded",
                )
            )
        received = (row for row in records if row["received_xt"] is not None)
        for sequence, row in enumerate(sorted(received, key=lambda r: r["received_xt"]), start=1):
            row["receipt_seq"] = sequence
        yield dict(
            data_origin="synthetic",
            baseline_xt=start,
            baseline_sha256=checksum([start, records]),
            package_sha256=checksum("synthetic service desk QA"),
            config=dict(waiting=waiting, arrivals_per_minute=arrivals, duration_min=minutes),
            observations=records,
        )


def check_trace(data, result):
    """Use expiry buckets and cumulative demand, without calling the selector or replay verifier."""
    trace = result["trace"]
    if result["input_sha256"] != checksum(data) or result["result_sha256"] != checksum(trace):
        raise ValueError("Queue evidence digest changed")
    start, config, records = data["baseline_xt"], data["config"], data["observations"]
    if len(trace) != config["duration_min"]:
        raise ValueError("Unexpected queue duration")
    expiry = Counter(
        (row["expires_xt"] - start) // MINUTE
        for row in records
        if row["availability"] == "known_available" and not row["conflicting"]
    )
    threshold = PAIR_AT[data["model"]["model_version"]]
    total_served = 0
    for minute, step in enumerate(trace):
        slots = sum(n for last, n in expiry.items() if last >= minute)
        demand = config["waiting"] + minute * config["arrivals_per_minute"]
        backlog = demand - total_served
        quantity = min(backlog, int(slots > 0) + int(slots >= threshold))
        action = ("idle" if backlog == 0 else "wait", "submit_one", "submit_pair")[quantity]
        total_served += quantity
        if (
            instant(step["instant_xt"]) != start + minute * MINUTE
            or step["basis"] != "ai_simulation"
            or not step["reason"].strip()
            or (step["available"], step["excluded"]) != (slots, len(records) - slots)
            or (step["action"], step["served"]) != (action, quantity)
            or (step["waiting"], step["remaining"]) != (backlog, demand - total_served)
        ):
            raise ValueError(f"Queue evidence mismatch at minute {minute}")


def run(seed=SEED, count=PAIRS):
    if count < 4:
        raise ValueError("All four anchor cases are required")
    versions = {v: model.load(v).metadata() for v in PAIR_AT}
    actions = {v: Counter() for v in versions}
    digests = {v: [] for v in versions}
    coverage = Counter()
    differences = 0
    for index, case in enumerate(scenarios(seed, count)):
        for row in case["observations"]:
            coverage[row["availability"]] += 1
            if row["observed_xt"] is None:
                coverage["unreported"] += 1
                continue
            coverage["conflicted"] += int(row["conflicting"])
            coverage["delayed_receipt"] += int(row["received_xt"] > row["observed_xt"])
            coverage["expired_on_receipt"] += int(row["expires_xt"] < row["received_xt"])
            coverage["expires_at_capture"] += int(row["expires_xt"] == case["baseline_xt"])
        outputs = []
        for version, info in versions.items():
            data = dict(case, model=info)
            frozen = encoded(dict(run_id=f"case-{index}", data=data, input_sha256=checksum(data)))
            result = jobs.evaluate(frozen)
            if result != model.simulate(data):
                raise ValueError(f"Worker and replay disagree for {version}, case {index}")
            check_trace(data, result)
            actions[version].update(step["action"] for step in result["trace"])
            digests[version].append([result["input_sha256"], result["result_sha256"]])
            # Different explanatory text alone does not constitute a change of behaviour.
            outputs.append([step["action"] for step in result["trace"]])
        differences += outputs[0] != outputs[1]
    if any(set(c) != ACTIONS for c in actions.values()) or not differences:
        raise ValueError("Incomplete branch or version coverage")
    return dict(
        origin="synthetic_qa",
        validation_status="Unvalidated",
        independent_validation=False,
        release="hold",
        scope="Fictional queue software checks only. No observed labels or historical accuracy.",
        seed=seed,
        paired_cases=count,
        observation_counts=coverage,
        pairs_with_distinct_actions=differences,
        versions={
            v: dict(
                model_sha256=info["model_sha256"],
                engine=info["engine_version"],
                worker_runs=len(digests[v]),
                matching_replays=len(digests[v]),
                input_result_pairs_sha256=checksum(digests[v]),
                steps=actions[v].total(),
                actions=actions[v],
            )
            for v, info in versions.items()
        },
    )


if __name__ == "__main__":
    print(json.dumps(run(), sort_keys=True, indent=2, allow_nan=False))
