"""Check saved observations and task coverage. No network, mutation or release approval."""

import hashlib
import json
import math
import re
import struct
from collections import Counter
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
PACKET = ROOT / "docs/measurements"


def load(name):
    return json.loads((PACKET / (name + ".json")).read_bytes())


def inventory():
    rows = load("issues")
    assert all(r["state"] in {"OPEN", "CLOSED"} for r in rows)
    assert sum(len(r["criteria"]) for r in rows) == 744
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
        "docs/test-rounds/engineering-handoff.md",
        "docs/test-rounds/scene-focus.md",
        "docs/test-rounds/integrated-verification.md",
        "docs/test-rounds/software-mvp.md",
    ):
        path = ROOT / name
        for dest in re.findall(r"\]\(([^)]+)\)", path.read_text("utf8")):
            if not dest.startswith(("https://", "#")):
                assert (path.parent / dest.split("#")[0]).exists(), (path, dest)
    print(len(rows), "issues,", sum(len(row["criteria"]) for row in rows), "checklist lines, seven waves")


def captures():
    packet = load("automated-f04-f11")
    assert packet["mode"] == "automated engineering only"
    rows = packet["observations"]
    expected = {f"DT-F{n:02}.A1" for n in range(4, 12)} | {f"DT-F{n:02}.A2" for n in range(4, 10)}
    assert len(rows) == len(expected) and {r["criterion"] for r in rows} == expected
    for r in rows:
        assert r["generation"] and r["captured_at"] > 0 and r["data_origin"] == "synthetic"
        assert re.fullmatch("[0-9a-f]{40}", r["build"]) and re.fullmatch("[0-9a-f]{64}", r["package_sha256"])
    observed = {r["criterion"]: r["observed"] for r in rows}
    run = observed["DT-F04.A1"]
    assert len(run["result_sha256"]) == len(run["queue_inclusive_ms"]) == 2
    assert len(set(run["result_sha256"])) == 1 and all(0 < t <= 120000 for t in run["queue_inclusive_ms"])
    assert run["milestones_present"] and run["outcome_present"]
    assert observed["DT-F04.A2"]["current"] != observed["DT-F04.A2"]["run_input"]
    assert observed["DT-F05.A1"]["feasible_count"] == 2 and observed["DT-F05.A2"]["version"] == 2
    assert observed["DT-F06.A1"]["minutes_gained"] == 5 and all(observed["DT-F06.A2"].values())
    assert observed["DT-F07.A1"]["delay_min"] == 4
    assert observed["DT-F07.A2"] == dict(visible_at_decision=False, visible_later=True, note_preserved=True)
    assert observed["DT-F08.A1"]["completed"] == ["open", "report", "run", "decide"]
    assert observed["DT-F08.A2"]["restarted_offline"]
    assert observed["DT-F09.A1"] == dict(met=3, denominator=5, cases_with_outcome_and_assumptions=5)
    assert observed["DT-F09.A2"] == dict(met=3, denominator=4, failed=1, retry_visible=True)
    assert all(observed["DT-F10.A1"].values())
    assert observed["DT-F11.A1"] == dict(
        before=[400, 350, 250], after=[399, 351, 250], change_opens_source=True
    )
    print(len(rows), "automated engineering observations reconciled")


def profile(name):
    d = load(name)
    assert d["sessions"] == 5
    rows = d["samples"]
    assert len(rows) == len({(row["trial"], row["session"]) for row in rows})
    assert {row["session"] for row in rows} == set(range(d["sessions"]))
    assert all(v == d["sessions"] for v in Counter(row["trial"] for row in rows).values())
    assert d["missing"] == sum(s["total"] is None for s in rows)
    assert d["duplicates"] == sum(s["events"] > 1 for s in rows)
    assert d["breaches"] == sum(s["total"] is not None and s["total"] >= 100 for s in rows)
    if "metLatencyTarget" in d:
        assert d["metLatencyTarget"] == (
            len(rows) == d["expected"]
            and all(s["events"] == 1 and s["total"] is not None and 0 <= s["total"] < 100 for s in rows)
        )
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


def scenes():
    folder = ROOT / "docs/test-rounds/screens/focus"
    review = (ROOT / "docs/test-rounds/scene-focus.md").read_text("utf8")
    names = set(re.findall(r"\(screens/focus/before-([\w-]+\.png)\)", review))
    assert len(names) == 16 and names == set(re.findall(r"\(screens/focus/after-([\w-]+\.png)\)", review))
    for name in names:
        for stage in ("before", "after"):
            png = (folder / f"{stage}-{name}").read_bytes()
            assert png.startswith(b"\x89PNG\r\n\x1a\n") and struct.unpack(">II", png[16:24]) == (774, 485)
    print(len(names), "matched image pairs")
    for trial in ("scene-cycles-be3ee17", "scene-cycles-fcbe4aa", "scene-cycles-viewport"):
        check_scene_cycles(trial)


def check_scene_cycles(trial):
    data = load(trial)
    cycles = data["cycles"]
    assert not data["errors"] and len(cycles) == 4
    counts = []
    for i, cycle in enumerate(cycles):
        assert cycle["cycle"] == i and cycle["warmup"] == (i == 0)
        assert cycle["heap"] > 0
        assert [v["area"] for v in cycle["visits"]] == ["Glass Yard", "Cloud Field", "Blue Quay"]
        for visit in cycle["visits"]:
            frames = visit["frames"]
            assert len(frames) == 60 and all(math.isfinite(ms) and ms > 0 for ms in frames)
            assert visit["interactive_ms"] > 0 and visit["feedback_ms"] > 0
            assert visit["within_budget"] == sum(ms <= 33.3 for ms in frames)
            counts.append(visit["within_budget"])
    growth = 100 * (cycles[-1]["heap"] / cycles[1]["heap"] - 1)
    print(
        trial,
        sum(counts),
        "of 720 intervals in budget,",
        round(growth, 2),
        "% heap growth after warm-up",
    )


def integrated():
    # Keep failed attempts as separate trials. Never turn a good percentile
    # into an assertion that every subscriber met the deadline.
    for label, trials in (
        ("before", 20), ("notify", 20), ("directory", 20), ("repeat", 100), ("viewport", 100),
    ):
        name = f"information-latency-flow-{label}"
        profile(name)
        data = load(name)
        assert data["expected"] == len(data["samples"]) == 5 * trials
        assert {r["trial"] for r in data["samples"]} == set(range(trials))

    recovery = load("disconnected-flow")
    assert recovery["verified_stores"] == 2 and recovery["schema"] == recovery["served"]["schema"]
    assert recovery["records"] == sum(recovery["counts"].values()) == 12 and recovery["sequence"] == 13
    assert recovery["signed_files"] > recovery["served"]["assets"] > 0
    assert recovery["served"]["worker"] == "running" and recovery["served"]["routes"] > 0
    for digest in (
        recovery["release_manifest_sha256"],
        recovery["served"]["entry_sha256"],
        recovery["served"]["assets_sha256"],
    ):
        assert re.fullmatch("[0-9a-f]{64}", digest)
    assert {
        "both logical database contents",
        "restored login and projection",
        "original unchanged",
        "installed release after restart",
    } <= set(recovery["verified"])
    assert recovery["limits"]

    sim = load("simulation-flow")
    jobs = sim["samples"]
    assert [s["workload"] for s in jobs[:3]] == ["day-1", "day-2", "day-3"]
    assert len({s["result_sha256"] for s in jobs[:3]}) == 1
    for s in jobs[:3]:
        assert s["represented_s"] == 86400 and s["elapsed_s"] > 0
        assert math.isclose(s["speed_ratio"], 86400 / s["elapsed_s"])
        assert s["met_gate"] == (s["elapsed_s"] <= 900) and s["met_100x"] == (s["speed_ratio"] >= 100)
    assert all(r["failures"] == r["missing"] == r["duplicates"] == 0 for r in jobs)
    assert sum(r["jobs"] for r in jobs) == 6206 and sim["cancellation"]["late_publication_denied"]
    folder = ROOT / "docs/test-rounds/screens/integrated"
    images = list(folder.glob("*.png"))
    page = (ROOT / "docs/test-rounds/integrated-verification.md").read_text("utf8")
    assert len(images) == 7
    for image in images:
        assert f"(screens/integrated/{image.name})" in page
        with image.open("rb") as stream:
            header = stream.read(24)
        assert header.startswith(b"\x89PNG\r\n\x1a\n") and min(struct.unpack(">II", header[16:24])) >= 700
    print("Integrated simulation, signed recovery rehearsal and seven screenshots reconcile.")


def software_mvp():
    for label, trials in (
        ("mixed", 100), ("scoped", 100), ("repeat", 250), ("directory", 250), ("grouped", 250),
        ("pre", 250), ("pre-edge", 100), ("wal", 250), ("wal-edge", 250),
        ("retest", 250), ("retest-edge", 250),
    ):
        name = f"information-latency-mvp-{label}"
        profile(name)
        test = load(name)
        assert test["unit"] == "ms" and test["expected"] == len(test["samples"]) == trials * 5
        assert {s["trial"] for s in test["samples"]} == set(range(trials))
        assert test["browser"] and set(test["summary"]) == {
            "ingestion", "processing", "persistence", "delivery", "visible", "total"
        }

    for suffix, seconds in (("", 1800), ("-wal", 120)):
        soak = load("information-soak-mvp" + suffix)
        assert soak["completed_seconds"] == soak["seconds"] == seconds
        assert soak["offered_per_second"] == 50 and 0 <= soak["late_cycles"] <= seconds
        assert soak["verified_batches"] == 2 * seconds
        assert soak["verified_receipts"] == soak["acknowledgements"] == seconds * 50
        assert soak["records"] == min(seconds * 25, 10000)
        assert soak["conflicts"] == min(seconds, 400) * 13
        assert soak["seq"] == 2 + soak["verified_receipts"] == soak["resumed_seq"] - 1
        assert soak["reopened"] and soak["replayed"] == 25
        assert math.isclose(soak["durable_per_s"], soak["verified_receipts"] / soak["elapsed_s"])
        assert len(soak["resources"]) == seconds // 30 + 1
        assert all(s["rss"] > 0 and s["store"] > 0 for s in soak["resources"])
        assert soak["read_ms"]["samples"] == soak["cycle_s"]["samples"] == seconds
        assert all(t["samples"] == seconds * 2 for t in soak["write_ms"].values())

        burst = load("information-scale-mvp" + suffix)["burst"]
        assert burst["target_events_per_s"] == 100000 and burst["offered_seconds"] == 10
        batches = burst["successful_batch_timings"]
        assert burst["durable"] == 1000 * len(batches)
        in_time = sum(b["acknowledged_at_s"] <= burst["offered_seconds"] for b in batches)
        assert burst["acknowledged_in_window"] == 1000 * in_time
        assert burst["met_offered_rate"] == (burst["acknowledged_in_window"] == burst["scheduled"])

    for name in ("disconnected-mvp-pre", "disconnected-mvp"):
        ev = load(name)
        assert ev["verified_stores"] == 2 and ev["guarded_python_processes"] >= 7
        assert ev["unexpected_socket_denials"] == 0 and ev["served"]["schema"] == ev["schema"]
        assert ev["records"] == ev["duplicate_receipts_after_restore"] == sum(ev["counts"].values()) == 12
        assert ev["sequence"] == 13 and ev["signed_files"] > ev["served"]["assets"] > 0
        assert ev["served"]["worker"] == "running" and ev["limits"]
        assert set(ev["empty_client_caches_before_and_after"]) == {
            "UV_CACHE_DIR", "PIP_CACHE_DIR", "NPM_CONFIG_CACHE", "XDG_CACHE_HOME"
        }
        assert {
            "original unchanged", "both logical database contents", "restored login and projection",
            "planner denied administration before and after recovery", "installed release after restart",
        } <= set(ev["verified"])

    resumed = load("information-scale-mvp-restart")
    assert resumed["midway"]["integrity"] and resumed["midway"]["entities"] == 50050
    assert resumed["midway"]["receipts"] == 50051 and resumed["midway"]["seconds_including_checks"] > 0
    assert resumed["move_counts"] == [399, 351, 250] and resumed["duplicate_move"] == 1
    assert resumed["reconciled"]["integrity"] and resumed["reconciled"]["entities"] == 100100
    assert resumed["reconciled"]["receipts"] + 1 == resumed["reopened"]["seq"]
    assert resumed["reconciled"]["batches"] == (
        len(resumed["samples"]) + 1 + len(resumed["burst"]["successful_batch_timings"])
    )

    study = load("schedule-v2-mvp")
    assert study["synthetic_only"] and not study["independent_validation"]
    assert study["model"]["version"] == "schedule-logit-2"
    for model, key in ((study["model"], "model_sha256"), (load("schedule-model")["model"], "predecessor_sha256")):
        raw = json.dumps(model, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
        assert hashlib.sha256(raw).hexdigest() == study[key]
    scores = study["results"]
    overall = scores["all"]
    assert overall["cases"] == 2160 and overall["groups"] == 1080
    assert len(study["case_digests"]) == 3 and str(study["model"]["seed"]) not in study["case_digests"]
    for cohort in scores.values():
        for model in ("v1", "v2"):
            assert math.isclose(cohort[model]["accuracy"], cohort[model]["correct"] / cohort["cases"])
        assert math.isclose(cohort["brier_improvement"], cohort["v1"]["brier"] - cohort["v2"]["brier"])
        assert cohort["paired_group_95"][0] <= cohort["brier_improvement"] <= cohort["paired_group_95"][1]
    for groups in (study["case_digests"], ("service", "readiness", "allocation")):
        assert sum(scores[g]["cases"] for g in groups) == overall["cases"]
        for model in ("v1", "v2"):
            assert sum(scores[g][model]["correct"] for g in groups) == overall[model]["correct"]
            weighted = sum(scores[g][model]["brier"] * scores[g]["cases"] for g in groups)
            assert math.isclose(weighted / overall["cases"], overall[model]["brier"])
    print("Software MVP load, recovery, replay and paired synthetic model observations reconcile.")


def measurements():
    for name in (
        "information-scale",
        "information-scale-c9b78cf",
        "information-scale-flow",
        "information-scale-mvp",
        "information-scale-mvp-wal",
        "information-scale-mvp-restart",
        "information-load-initial",
        "information-load",
        "information-load-batched",
    ):
        data = load(name)
        burst = data["burst"]
        assert burst["durable"] + burst["errors"] == burst["submitted"]
        assert burst["client_backpressure"] + burst["submitted"] == burst["scheduled"]
        assert math.isclose(burst["durable_per_second"], burst["durable"] / burst["wall_seconds"])
        if "acknowledged_in_window" in burst:
            assert burst["acknowledged_in_window"] + burst["acknowledged_after_window"] == burst["durable"]
            assert burst["scheduled"] == burst["offered_seconds"] * burst["target_events_per_s"]
            assert len(data["reads_ms"]) == len(data["samples"])
            assert sum(s["count"] for s in data["samples"]) == data["entity_target"]
            assert math.isclose(burst["wall_seconds"], burst["offered_seconds"] + burst["drain_seconds"])
            assert not burst["met_offered_rate"] or (
                burst["durable"] == burst["scheduled"] and not burst["acknowledged_after_window"]
            )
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
    if not __debug__:
        raise SystemExit("Run without Python optimization so evidence assertions stay enabled.")
    inventory()
    captures()
    scenes()
    profile("information-latency-loaded")
    profile("information-latency")
    profile("information-latency-repeat")
    profile("information-latency-integrated")
    for run in ("baseline", "trial", "candidate", "repeat"):
        profile(f"information-latency-e81e2d0-{run}")
    profile("information-latency-c9b78cf")
    integrated()
    software_mvp()
    measurements()
    print("Saved evidence reconciles. Human and performance gates remain open.")
