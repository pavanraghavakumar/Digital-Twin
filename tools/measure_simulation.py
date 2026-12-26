"""Disposable WAL/HTTP/worker benchmarks for #82, #101 and #116.

Run with backend/.venv/Scripts/python tools/measure_simulation.py --output <folder>.
No network, existing store, live data or login required. CSV timings are microseconds.
"""

import argparse
import csv
import hashlib
import json
import math
import os
import platform
import sys
import tempfile
import time
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/tests")]

from aimi.worker.__main__ import pool_size  # noqa: E402
from aimi.worker.compute import evaluate  # noqa: E402
from aimi.worker.queue import claim, finish  # noqa: E402


def evaluate_with_clock(kind, payload):
    start = time.perf_counter_ns()
    result = evaluate(kind, payload)
    return result, start, time.perf_counter_ns()


def percentiles(values):
    data = sorted(values)
    return dict(
        median=median(data),
        p95=data[math.ceil(0.95 * len(data)) - 1],
        p99=data[math.ceil(0.99 * len(data)) - 1],
        maximum=max(data),
    )


def digest(files):
    h = hashlib.sha256()
    for path in sorted(files):
        h.update(path.relative_to(ROOT).as_posix().encode())
        h.update(hashlib.sha256(path.read_bytes()).digest())
    return h.hexdigest()


def day(runtime):
    from test_picture import Exercise, package, stamp

    content = package()
    content["exercise"]["code"] = "EX-SERVICE-DAY"
    content["activities"] = []
    plan = []
    for i in range(48):
        code = f"SHIFT-{i:02}"
        prior = [] if i == 0 else [plan[-1]["code"]]
        staff = 1 + i % 3
        content["activities"].append(
            dict(
                code=code,
                name=f"Service and handover {i + 1}",
                predecessors=prior,
                modes=[dict(staff=staff, duration_min=30)],
                required_refs=[],
                accepts_limited=False,
            )
        )
        plan.append(dict(code=code, staff=staff, predecessors=prior))
    content.update(
        options=[dict(name="Service rota", is_reference=True, plan=plan)],
        objectives=[
            dict(
                name="Complete handovers",
                completion=[a["code"] for a in plan],
                deadline_xt=stamp(1440),
                max_staff_min=2880,
                max_concurrent_staff=3,
            )
        ],
        cases=[],
        events=[],
        updates=[],
    )
    x = Exercise(*runtime[:2], content)
    snap = x.request("/baselines", {"name": "Service day", "assumption_ids": []})
    x.run_body = dict(
        baseline_id=snap["id"],
        objective_id=x.request("/objectives")["items"][0]["id"],
        option_version_id=x.request("/options")["items"][0]["head"]["id"],
        horizon_xt=stamp(1440),
    )
    return x


def measure(pool, x, path, body, name, writer, represented_s=None):
    from test_admin_support import NOW
    from test_batches import accepted

    t = time.perf_counter_ns()
    response = accepted(x, path, body)
    accepted_at = time.perf_counter_ns()
    jobs = {}
    expected = response.get("total", 1)
    samples = {}
    failed = duplicates = issued = 0
    while issued < expected or jobs:
        while len(jobs) < pool_size() and issued < expected:
            job = claim(x.db, now=lambda: NOW)
            if not job:
                raise RuntimeError(f"Queue exhausted after {issued}/{expected} jobs")
            issued += 1
            jobs[pool.submit(evaluate_with_clock, job.kind, job.payload_json)] = job
        for future in wait(jobs, return_when=FIRST_COMPLETED).done:
            job = jobs.pop(future)
            result, started, ended = future.result()
            before_publish = time.perf_counter_ns()
            status = finish(x.db, job, result, now=lambda: NOW + 1)
            published = time.perf_counter_ns()
            rid = json.loads(job.payload_json)["run_id"]
            duplicates += int(rid in samples)
            failed += int(status != "succeeded")
            samples[rid] = [
                accepted_at - t,
                started - accepted_at,
                ended - started,
                before_publish - ended,
                published - before_publish,
            ]
    retrieve = time.perf_counter_ns()
    result = x.request(
        ("/runs/" + response["id"]) if represented_s else "/batches/" + response["id"] + "/analysis"
    )
    done = time.perf_counter_ns()
    if represented_s:
        assert result["status"] == "succeeded" and result["objective_met"]
        if represented_s == 86400:
            assert len(result["activities"]) == 48 and result["staff_min"] == 2880
            assert result["completion_xt"] == body.get("horizon_xt", result["horizon_xt"])
            assert all(v["status"] == "completed" for v in result["activities"])
        result_hash = result["result_sha256"]
        records = [dict(run_id=response["id"])]
    else:
        records = result["cells"]
        assert result["evaluated"] == expected and result["missing"] == 0
        result_hash = hashlib.sha256(
            "".join(v["attempts"][-1]["result_sha256"] for v in records).encode()
        ).hexdigest()
    for i, r in enumerate(records, 1):
        row = samples[r["run_id"]]
        row.extend([done - retrieve, done - t])
        writer.writerow([name, i, *[round(v / 1000) for v in row]])
    wall = (done - t) / 1e9
    stages = {k: percentiles(round(s[i] / 1000) for s in samples.values()) for i, k in enumerate(STAGES)}
    summary = dict(
        workload=name,
        jobs=expected,
        failures=failed,
        missing=expected - len(samples),
        duplicates=duplicates,
        elapsed_s=wall,
        stage_us=stages,
        result_sha256=result_hash,
    )
    if represented_s:
        speed = represented_s / wall
        summary.update(
            activities=len(result["activities"]),
            staff_min=result["staff_min"],
            represented_s=represented_s,
            speed_ratio=speed,
            met_gate=wall <= (60 if represented_s == 1800 else 900),
            met_100x=speed >= 100,
        )
    else:
        summary.update(cases=expected // 2, met=result["met"], case_sha256=result["case_set"]["input_sha256"])
    print(name, expected, round(wall, 3), failed, flush=True)
    return summary, response["id"]


STAGES = ("submit", "queue", "engine", "return", "publish", "retrieve", "end_to_end")


def main():
    from test_admin_support import NOW, runtime, store
    from test_batches import accepted, candidates
    from test_picture import stamp
    from test_simulation_support import planning

    from aimi.core.db import Conflict

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--sizes", nargs="+", type=int, default=[100, 1000, 2000])
    parser.add_argument("--trials", type=int, default=3)
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    report = dict(
        started_utc=datetime.now(UTC).isoformat(),
        worker_processes=pool_size(),
        logical_cpus=os.cpu_count(),
        os=platform.system() + " " + platform.release(),
        arch=platform.machine(),
        python=platform.python_version(),
        sqlite=__import__("sqlite3").sqlite_version,
        role="DT_PLANNER",
        origin="synthetic",
        trials=args.trials,
        clock="perf_counter_ns (same machine)",
        warmup="No warmup. Cold first day test, warm repeats.",
        source_sha256=digest([*list((ROOT / "backend/aimi").rglob("*.py")), Path(__file__).resolve()]),
        fixture_sha256=digest((ROOT / "fixtures/EX-NORTH-01").rglob("*.json")),
        samples=[],
    )
    sql = contextmanager(store.__wrapped__)
    app = contextmanager(runtime.__wrapped__)
    with (
        tempfile.TemporaryDirectory() as folder,
        sql(Path(folder)) as db,
        app(db, Path(folder)) as runtime_obj,
        ProcessPoolExecutor(max_workers=pool_size()) as pool,
        (out / "simulation.csv").open("w", encoding="utf8", newline="") as raw,
    ):
        writer = csv.writer(raw, lineterminator="\n")
        writer.writerow(["workload", "case_option", *STAGES])
        full = day(runtime_obj)

        def single(x, body, prefix, represented):
            hashes = set()
            original = None
            for i in range(args.trials):
                result, key = measure(
                    pool,
                    x,
                    "/runs" if not i else f"/runs/{original}/repeat",
                    body if not i else {},
                    f"{prefix}-{i + 1}",
                    writer,
                    represented,
                )
                if not i:
                    original = key
                hashes.add(result["result_sha256"])
                report["samples"].append(result)
            assert len(hashes) == 1

        single(full, full.run_body, "day", 86400)
        x = planning.__wrapped__(runtime_obj)
        inputs = candidates(x)
        single(
            x,
            dict(x.conditions, horizon_xt=stamp(60), option_version_id=inputs["option_version_ids"][0]),
            "fast",
            1800,
        )
        for n in args.sizes:
            sampled = x.request(
                "/case-sets/sample",
                dict(
                    name=f"Sample {n}",
                    count=n,
                    seed=521016,
                    ranges=[
                        dict(
                            kind="duration",
                            unit="min",
                            code="INSPECT",
                            distribution="uniform",
                            low=0,
                            high=10,
                        ),
                        dict(
                            kind="headcount",
                            unit="people",
                            distribution="discrete",
                            values=[6, 9],
                            weights=[0.25, 0.75],
                        ),
                    ],
                ),
            )
            body = dict(inputs, case_set_id=sampled["id"])
            result, _ = measure(pool, x, "/batches", body, f"paired-{n}", writer)
            report["samples"].append(result)
            raw.flush()
        batch = accepted(x, "/batches", body)
        job = claim(x.db, now=lambda: NOW)
        pending = pool.submit(evaluate_with_clock, job.kind, job.payload_json)
        before = time.perf_counter_ns()
        cancelled = x.request(
            f"/batches/{batch['id']}/cancel", dict(reason="Exercise cancellation at full load")
        )
        checked = time.perf_counter_ns()
        try:
            finish(x.db, job, pending.result()[0], now=lambda: NOW + 1)
        except Conflict:
            denied = True
        else:
            denied = False
        assert denied and cancelled["cancelled"] == batch["total"] and cancelled["pending"] == 0
        report["cancellation"] = dict(
            jobs=cancelled["cancelled"], late_publication_denied=denied, elapsed_s=(checked - before) / 1e9
        )
    report["finished_utc"] = datetime.now(UTC).isoformat()
    (out / "simulation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
