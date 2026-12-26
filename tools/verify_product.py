"""Check saved observations and task coverage. No network, mutation or release approval."""

import json
import math
import re
from collections import Counter
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
PACKET = ROOT / "docs/measurements"


def load(name):
    return json.loads((PACKET / (name + ".json")).read_bytes())


def inventory():
    rows = load("issues")
    schedule = (ROOT / "documentation/IMPLEMENTATION_WAVES.md").read_text("utf8")
    order = {}
    for line in schedule.splitlines():
        m = re.match(r"\| \*\*(\d+\.\d+\w?)\*\* \| (.*?) \|", line)
        if m:
            for issue in map(int, re.findall(r"\[#(\d+)\]", m[2])):
                assert issue not in order
                order[issue] = (len(order), m[1])
    assert sorted(order) == [*range(1, 107), 108, 109, *range(111, 119)]
    assert len(rows) == 117 and sorted(row["number"] for row in rows) == sorted([107, *order])
    for row in rows:
        n = row["number"]
        assert row["criteria"] and re.fullmatch("[0-9a-f]{64}", row["body_sha256"])
        if n == 107:
            assert row["step"] == "tracker"
            continue
        assert order[n][1] == row["step"]
        for parent in row["dependencies"] + row["entry_gates"]:
            assert order[parent][0] < order[n][0] and row["step"] != order[parent][1], (parent, n)
    assert Counter(s[0] for _, s in order.values()) == dict(
        zip("1234567", [14, 8, 29, 14, 16, 29, 6], strict=True)
    )
    for name in (
        "documentation/PRODUCT_TRACEABILITY.md",
        "docs/expanded-workflows.md",
        "docs/offline-operation.md",
        "docs/test-rounds/wave-handoff.md",
    ):
        path = ROOT / name
        for dest in re.findall(r"\]\(([^)]+)\)", path.read_text("utf8")):
            if not dest.startswith(("https://", "#")):
                assert (path.parent / dest.split("#")[0]).exists(), (path, dest)
    print(len(rows), "issues,", sum(len(row["criteria"]) for row in rows), "checklist lines, seven waves")


def profile(name):
    d = load(name)
    assert d["sessions"] == 5
    rows = d["samples"]
    assert len(rows) == len({(row["trial"], row["session"]) for row in rows})
    assert all(v == d["sessions"] for v in Counter(row["trial"] for row in rows).values())
    assert d["missing"] == sum(s["total"] is None for s in rows)
    assert d["duplicates"] == sum(s["events"] > 1 for s in rows)
    assert d["breaches"] == sum(s["total"] is not None and s["total"] >= 100 for s in rows)
    for k, measured in d["summary"].items():
        values = sorted(
            row[k]
            for row in rows
            if row[k] is not None
            and (k not in {"ingestion", "processing", "persistence"} or row["session"] == 0)
        )
        n = len(values)
        assert n == measured["count"]
        assert math.isclose(median(values), measured["median"], abs_tol=1e-6)
        assert values[-1] == measured["maximum"]
        for p in (95, 99):
            assert values[math.ceil(n * p / 100) - 1] == measured[f"p{p}"]
    print(name, len(rows), "observations,", d["breaches"], "missed the 100 ms target")


def measurements():
    for name in (
        "information-scale",
        "information-load-initial",
        "information-load",
        "information-load-batched",
    ):
        data = load(name)
        burst = data["burst"]
        assert burst["durable"] + burst["errors"] == burst["submitted"]
        assert burst["client_backpressure"] + burst["submitted"] == burst["scheduled"]
        assert math.isclose(burst["durable_per_second"], burst["durable"] / burst["wall_seconds"])
        assert data["reopened"] == dict(
            total=data["entity_target"], matched=True, seq=data["entity_target"] + burst["durable"] + 2
        )
        print(name, data["entity_target"], "records,", round(burst["durable_per_second"], 2), "durable/s")
    sim = load("simulation")
    runs = sim["samples"]
    assert len({r["result_sha256"] for r in runs[:3]}) == 1
    assert all(r["elapsed_s"] <= 900 and r["workload"].startswith("day-") for r in runs[:3])
    assert all(r["failures"] == r["missing"] == r["duplicates"] == 0 for r in runs)
    assert sum(r["jobs"] for r in runs) == 6206 and sim["cancellation"]["late_publication_denied"]
    ev = load("disconnected-recovery")
    assert ev["matched"] and ev["protected_files"] == ev["restored_files"]
    assert ev["before"] == ev["after"]
    model = load("schedule-model")["model"]["validation"]
    assert 0 <= model["brier"] < model["baseline_brier"] <= 1


if __name__ == "__main__":
    inventory()
    profile("information-latency-loaded")
    profile("information-latency")
    profile("information-latency-repeat")
    profile("information-latency-integrated")
    for run in ("baseline", "trial", "candidate", "repeat"):
        profile(f"information-latency-e81e2d0-{run}")
    measurements()
    print("Saved evidence reconciles. Human and performance gates remain open.")
