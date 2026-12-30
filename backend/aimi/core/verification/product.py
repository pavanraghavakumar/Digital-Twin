"""Additional product gates. Validate reviewer captures without granting approvals."""

import math
import re

# Release-candidate pins. The acceptance tests check these against the installed
# packages without making the shared verifier depend on product code.
MODEL_PINS = {
    "AI-01.independent": ("1.1.0", "582e43b4baca73988d03813d3731950b8f45a6b350bee1e4efa31b2562f5ef19"),
    "advice.independent": (
        "schedule-logit-3",
        "656cf211d3455dda222cbe90feb80075bcd935e9ceac0abb55ca9b298b260649",
    ),
}
SCHEDULE_TRAINING_RATE = 120 / 576
MODELS = set(MODEL_PINS)
INDEPENDENT = MODELS | {"security.independent", "recovery.independent", "capacity.independent"}
EXPANDED = {
    "business-fusion",
    "business-sync",
    "learned-advice",
    "monte-carlo",
    "offline-install",
    "entities",
    "throughput",
    "sync-latency",
    "day-speed",
    *(f"AI-01.T{i}" for i in range(1, 6)),
}
PHASES = {
    3: {"#65", "DT-F04.A1", "DT-F04.A2", "DT-F05.A1", "DT-F05.A2", "DT-F06.A1", "DT-F06.A2"},
    4: {
        "#76",
        "#80",
        "R2",
        "R3",
        "R4",
        "DR-05.T1",
        "DR-05.T2",
        *(f"DR-14.T{i}" for i in range(1, 5)),
        "DT-F07.A1",
        "DT-F07.A2",
        "DT-F08.A1",
        "DT-F08.A2",
    },
    5: EXPANDED
    | {
        "#101",
        "#102",
        "DT-F09.A1",
        "DT-F09.A2",
        "DT-F10.A1",
        "DT-F11.A1",
        "DR-16.T1",
        "DR-17.T1",
        "DR-18.T1",
        "DR-19.T1",
        "DR-20.T1",
        "DR-21.T1",
        "AI-01.independent",
    },
    6: EXPANDED | INDEPENDENT | {"#103", "#104", "#105", "#106", "#117", "#118"},
}


def _model_review(criterion, observed, require):
    """Reconcile a redacted aggregate. Never ingest labels or grant approval."""

    def rate(value):
        require(type(value) in (int, float) and 0 <= value <= 1)
        return value

    def matches(value, expected):
        return math.isclose(value, expected, rel_tol=0, abs_tol=1e-12)

    queue = criterion == "AI-01.independent"
    require(
        observed.keys()
        == {
            "result",
            "evidence",
            "implemented_by",
            "approved",
            "authorised_holdout",
            "validation",
            "model",
            "model_version",
            "model_sha256",
            "evaluation_sha256",
            "held_out",
            "metric",
            "comparator",
            "thresholds",
            "overall",
            "all_reported_slices_supported",
            "missing_domains",
        }
    )
    require(
        observed["result"] == "passed"
        and isinstance(observed["evidence"], str)
        and observed["evidence"].strip()
    )
    require(observed["authorised_holdout"] is True and observed["validation"] == "validated")
    require((observed["model_version"], observed["model_sha256"]) == MODEL_PINS[criterion])
    digest = observed["evaluation_sha256"]
    require(
        isinstance(digest, str)
        and re.fullmatch("[0-9a-f]{64}", digest)
        and len(set(digest)) > 1
        and digest != observed["model_sha256"]
    )
    require(observed["model"] == ("queue" if queue else "schedule"))
    require(observed["metric"] == ("macro_f1" if queue else "brier"))
    require(
        observed["comparator"] == ("better_of_majority_and_single" if queue else "constant_training_rate")
    )
    require(observed["all_reported_slices_supported"] is True and observed["missing_domains"] == [])
    limits, stats = observed["thresholds"], observed["overall"]
    require(
        isinstance(limits, dict)
        and limits.keys()
        == {
            "minimum_per_outcome",
            "minimum_macro_f1",
            "minimum_recall",
            "minimum_improvement",
            "positive_lower_improvement_bound_required",
        }
    )
    extra = {"majority", "single", "min_recall"} if queue else {"constant"}
    require(
        isinstance(stats, dict)
        and stats.keys()
        == {
            "n",
            "counts",
            "score",
            "improvement",
            "improvement_95",
            "sufficient_support",
            "statistical_thresholds_met",
        }
        | extra
    )
    require(stats["sufficient_support"] is True and stats["statistical_thresholds_met"] is True)
    require(limits["positive_lower_improvement_bound_required"] is True)
    minimum = limits["minimum_per_outcome"]
    require(type(minimum) is int and minimum >= (30 if queue else 1))
    # At least one analysis episode is required within the 5,000 episode protocol.
    n = observed["held_out"]
    require(type(n) is int and type(stats["n"]) is int and 0 < n == stats["n"] < 5000)
    counts = stats["counts"]
    outcomes = {"idle", "wait", "submit_one", "submit_pair"} if queue else {"met", "missed"}
    require(isinstance(counts, dict) and counts.keys() == outcomes)
    # A full scheduling review covers three disjoint domains, each with both outcomes.
    required = minimum if queue else 3 * minimum
    require(all(type(k) is int and k >= required for k in counts.values()) and sum(counts.values()) == n)

    score = rate(stats["score"])
    improvement = rate(stats["improvement"])
    require(improvement > 0 and improvement >= rate(limits["minimum_improvement"]) >= (0.1 if queue else 0))
    bounds = stats["improvement_95"]
    require(isinstance(bounds, list) and len(bounds) == 2 and 0 < rate(bounds[0]) <= rate(bounds[1]))
    if queue:
        recall = rate(stats["min_recall"])
        require(score >= rate(limits["minimum_macro_f1"]) >= 0.75)
        require(recall >= rate(limits["minimum_recall"]) >= 0.60)
        require(any(matches(recall, round(k * recall) / k) for k in counts.values()))
        # Even perfect precision on the weakest action caps its possible F1.
        require((recall == 1) == (score == 1) and score <= (3 + 2 * recall / (1 + recall)) / 4 + 1e-12)
        majority = rate(stats["majority"])
        require(any(matches(majority, k / (2 * (n + k))) for k in counts.values()))
        require(matches(improvement, score - max(majority, rate(stats["single"]))))
    else:
        require(limits["minimum_macro_f1"] is None and limits["minimum_recall"] is None)
        p = SCHEDULE_TRAINING_RATE
        constant = rate(stats["constant"])
        require(matches(constant, (counts["met"] * (1 - p) ** 2 + counts["missed"] * p**2) / n))
        require(matches(improvement, constant - score))


def validate(criterion, reviewer, observed):
    def require(ok):
        if not ok:
            raise ValueError(f"{criterion} missing or failing product evidence")

    def numeric(value):
        return (type(value) is int or (type(value) is float and math.isfinite(value))) and value >= 0

    def positive(key):
        value = observed.get(key)
        require(numeric(value) and value > 0)
        return value

    def count(key):
        value = observed.get(key)
        require(type(value) is int and value >= 0)
        return value

    if criterion.startswith("#") and any(criterion in group for group in PHASES.values()):
        require(observed.get("approved") is True)
    if criterion in INDEPENDENT:
        author = observed.get("implemented_by")
        require(
            isinstance(author, str)
            and author.strip()
            and isinstance(reviewer, str)
            and reviewer.strip()
            and author.strip().casefold() != reviewer.strip().casefold()
        )
        require(observed.get("approved") is True)
    if criterion in MODELS:
        _model_review(criterion, observed, require)
    elif criterion == "entities":
        require(count("entities") >= 100000 and observed.get("reconciled_after_restart") is True)
    elif criterion == "throughput":
        elapsed = positive("seconds")
        require(observed.get("sustained") is True and count("durable") >= elapsed * 100000)
        require(count("offered") == count("durable") + count("rejected") and count("missing") == 0)
    elif criterion == "sync-latency":
        require(count("sessions") >= 5 and count("missing") == count("duplicates") == count("breaches") == 0)
        summary = observed.get("summary")
        require(isinstance(summary, dict))
        for stage in ("ingestion", "processing", "persistence", "delivery", "visible", "total"):
            s = summary.get(stage)
            require(isinstance(s, dict) and type(s.get("count")) is int and s["count"] > 0)
            seq = [s.get(k) for k in ("median", "p95", "p99", "maximum")]
            require(all(map(numeric, seq)) and seq == sorted(seq))
        require(summary["total"]["maximum"] < 100)
        require(summary["total"]["count"] == count("sessions") * summary["ingestion"]["count"])
        for stage in ("processing", "persistence"):
            require(summary[stage]["count"] == summary["ingestion"]["count"])
        for stage in ("delivery", "visible"):
            require(summary[stage]["count"] == summary["total"]["count"])
    elif criterion == "day-speed":
        require(positive("simulated_seconds") == 86400 and positive("queue_to_read_seconds") <= 900)
        require(observed.get("identical_replays") is True)
    elif criterion == "monte-carlo":
        require(count("cases") >= 1000 and observed.get("reproducible") is True)
