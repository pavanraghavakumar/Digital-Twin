"""Recalculate the published Windows results offline. No network, packages or application access."""

import argparse
import json
import math
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER = ("ingestion", "processing", "persistence")
STAGES = (*SERVER, "delivery", "application", "frames", "visible", "total")
COMMIT_STAGES = ("admission", "guard", "sessionCommit")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read(stem):
    return json.loads((ROOT / (stem + ".json")).read_text(encoding="utf-8"))


def close(actual, expected):
    return math.isclose(actual, expected, rel_tol=1e-10, abs_tol=1e-6)


def browser(data, *, detailed=False):
    server = SERVER + COMMIT_STAGES if detailed else SERVER
    stages = STAGES + COMMIT_STAGES if detailed else STAGES
    rows = data["samples"]
    check(data["writes"] == 250 and data["sessions"] == 5, "wrong workload")
    check(data.get("completed", True) and data.get("unobserved", 0) == 0, "interrupted capture")
    check(len(rows) == data["expected"] == 1250, "wrong sample count")
    by_key = {(r["trial"], r["session"]): r for r in rows}
    check(set(by_key) == {(i, j) for i in range(250) for j in range(5)}, "missing or repeated pairs")
    check(data["hidden"] == data["missing"] == data["duplicates"] == 0, "invalid delivery")
    for r in rows:
        check(r["events"] == 1 and not r["hidden"], "missing, duplicate or background delivery")
        check(all(math.isfinite(r[k]) for k in stages), "non-finite measurement")
        check(r["total"] >= 0 and close(r["application"] + r["frames"], r["visible"]), "invalid timing")
        check(all(r[k] == by_key[r["trial"], 0][k] for k in server), "inconsistent shared request")
    for key in stages:
        values = sorted(r[key] for r in rows if key not in server or r["session"] == 0)
        stats = data["summary"][key]
        check(stats["count"] == len(values) and close(stats["median"], statistics.median(values)), key)
        for label, p in (("p95", 0.95), ("p99", 0.99), ("maximum", 1)):
            check(close(stats[label], values[math.ceil(len(values) * p) - 1]), key + " " + label)
    breaches = sum(r["total"] >= 100 for r in rows)
    check(data["breaches"] == breaches and data["metLatencyTarget"] == (breaches == 0), "latency gate")
    return breaches


def capacity(data):
    b = data["burst"]
    check(b["target_events_per_s"] == 100000 and b["offered_seconds"] == 60, "wrong load")
    check(b["scheduled"] == b["submitted"] + b["client_backpressure"] == 6000000, "offered load")
    check(b["submitted"] == b["durable"] + b["errors"], "unaccounted reports")
    check(not b["failed_batches"] and not b["errors"] and not b["retries"], "unexpected batch failure")
    check(0 < b["peak_pending_batches"] <= 4, "admission ceiling")
    times = b["successful_batch_timings"]
    check(len(times) * 1000 == b["durable"], "missing batch timing")
    inside = sum(row["acknowledged_at_s"] <= 60 for row in times) * 1000
    check(inside == b["acknowledged_in_window"] == b["durable"] - b["acknowledged_after_window"], "window")
    check(close(b["wall_seconds"], 60 + b["drain_seconds"]), "drain time")
    check(close(b["durable_per_second"], b["durable"] / b["wall_seconds"]), "durable rate")
    check(b["met_offered_rate"] == (inside == b["scheduled"]), "throughput gate")
    check(data["move_counts"] == [399, 351, 250] and data["duplicate_move"] == 1, "transfer")
    mid, final = data["midway"], data["reconciled"]
    check(mid["entities"] == 50050 and mid["integrity"] and mid["receipts"] == 50051, "midpoint")
    check(final["integrity"] and final["entities"] == data["entity_target"] == 100100, "population")
    check(data["reopened"]["matched"] and data["reopened"]["total"] == final["entities"], "restart")
    pubs = data["publications"]
    check(final["receipts"] == 100101 + b["durable"] == pubs["history_rows"], "history")
    check(final["batches"] == pubs["audited_batches"] == pubs["retained_changes"], "audit")
    check(data["reopened"]["seq"] == final["receipts"] + 1, "sequence")
    return b["met_offered_rate"]


def sustained(data):
    check(data["completed_seconds"] == data["seconds"] == 1800, "incomplete workload")
    check(
        data["verified_receipts"] == data["acknowledgements"] == data["verified_batches"] * 25 == 90000,
        "receipt totals",
    )
    check(data["records"] == 10000 and data["conflicts"] == 5200, "projection")
    check(
        data["replayed"] == 25 and data["reopened"] and data["seq"] + 1 == data["resumed_seq"] == 90003,
        "replay or restart",
    )
    check(close(data["durable_per_s"], 90000 / data["elapsed_s"]), "paced rate")


def recovery(data, entry):
    check(data["verified_stores"] == 2 and data["unexpected_socket_denials"] == 0, "restore")
    check(data["served"]["entry_sha256"] == entry and data["served"]["worker"] == "running", "release")
    check(data["duplicate_receipts_after_restore"] == data["records"] == 12, "restored receipts")
    check(data["sequence"] == 13 and sum(data["counts"].values()) == 12, "restored projection")


def simulation(data):
    rows = data["samples"]
    check(
        [r["workload"] for r in rows]
        == [
            "day-1",
            "day-2",
            "day-3",
            "fast-1",
            "fast-2",
            "fast-3",
            "paired-100",
            "paired-1000",
            "paired-2000",
        ],
        "missing simulation workload",
    )
    check([r["jobs"] for r in rows] == [1] * 6 + [200, 2000, 4000], "simulation job counts")
    check(all(r["failures"] == r["missing"] == r["duplicates"] == 0 for r in rows), "incomplete simulation")
    for group, represented, budget in ((rows[:3], 86400, 900), (rows[3:6], 1800, 60)):
        check(len({r["result_sha256"] for r in group}) == 1, "different repeat result")
        for row in group:
            check(row["represented_s"] == represented and 0 < row["elapsed_s"] <= budget, "simulation time")
            check(close(row["speed_ratio"], represented / row["elapsed_s"]), "simulation speed")
    cancelled = data["cancellation"]
    check(cancelled["jobs"] == 4000 and cancelled["late_publication_denied"], "late simulation publication")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--enforce", action="store_true", help="Also fail for any missed performance target.")
    args = parser.parse_args()
    simulation(read("simulation-381"))
    simulation(read("f2f4f8d-simulation"))
    recovery(read("f2f4f8d-restore"), "ca4fe10ebcf98d542d697fc93901f53ce7953d39a731fdb0296d0e113682a2a7")
    passed = True
    for stem in ("c5", "651", "aa6", "repeat", "workspace", "1df3080"):
        chrome, edge, rate = [read(f"{stem}-{name}") for name in ("chrome", "msedge", "rate")]
        check(chrome["channel"] == "chrome" and edge["channel"] == "msedge", "browser channels")
        check(chrome["indexSha256"] == edge["indexSha256"], "different builds")
        fails = [browser(d, detailed=stem == "1df3080") for d in (chrome, edge)]
        hit = capacity(rate)
        passed &= hit and not any(fails)
        print(
            stem,
            "Chrome/Edge late observations",
            fails,
            "durable/s",
            round(rate["burst"]["durable_per_second"], 2),
        )
        if stem in ("651", "aa6", "1df3080"):
            sustained(read(stem + "-endurance"))
        if stem != "c5":
            recovery(read(stem + "-restore"), chrome["indexSha256"])
    for name in ("last-run-chrome", "last-run-msedge"):
        local = read(name)
        recovery(read("desktop-restore"), local["indexSha256"])
        passed &= browser(local) == 0
    for name in ("interrupted-edge", "interrupted-repeat-edge", "interrupted-postpatch-edge"):
        interrupted = read(name)
        check(not interrupted["metLatencyTarget"], "interrupted capture counted as successful")
        check(len(interrupted["samples"]) < interrupted["expected"], "expected a partial capture")
    print(
        "Reported counts and calculation checks passed. This cannot authenticate the source or approve a release."
    )
    if not passed:
        print("Performance targets unmet.")
        if args.enforce:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
