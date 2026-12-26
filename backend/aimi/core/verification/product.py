"""Additional product gates. Validate reviewer captures without granting approvals."""

import math
import re

MODELS = {"AI-01.independent", "advice.independent"}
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
            isinstance(author, str) and author.strip() and author.strip().casefold() != reviewer.casefold()
        )
        require(observed.get("approved") is True)
    if criterion in MODELS:
        require(observed.get("authorised_holdout") is True and count("held_out") > 0)
        require(observed.get("validation") == "validated")
        for field in ("model_sha256", "evaluation_sha256"):
            value = observed.get(field)
            require(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value))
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
