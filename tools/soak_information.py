"""Mixed, paced local HTTP intake. Only a temporary, provisioned exercise is used."""

import argparse
import json
import platform
import shutil
import socket
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from datetime import UTC, datetime
from hashlib import sha256
from heapq import nlargest
from operator import itemgetter
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import psutil
from essential_rehearsal import Actor
from scale_information import percentiles, rows, timed

from aimi.app import DEFAULT_WEB, ROOT
from aimi.cli.demo import start, stop
from aimi.dt.information.connections import path_for

WIDTH = 25
POPULATION = 10000
FIELDS = ("seq", "native_id", "id", "record_id")
PHASES = ("intake", "processing", "persistence")
DETAILS = ("admission", "guard", "session")
EXAMPLES_PER_METRIC = 16


def receipt_hash(items):
    # Compare every identity, including the scope-local sequence and the
    # resulting record. Never emit private IDs or any of the session material.
    data = [[item[key] for key in FIELDS] for item in items]
    return sha256(json.dumps(data, separators=(",", ":")).encode()).hexdigest()


def verify_receipts(db, generation, expected):
    db.row_factory = sqlite3.Row
    assert [r[0] for r in db.execute("PRAGMA integrity_check")] == ["ok"]
    assert not db.execute("PRAGMA foreign_key_check").fetchone()
    stored = db.execute(
        """SELECT seq,native_id,id,record_id,source_id FROM info_report
           WHERE generation=? ORDER BY seq""",
        (generation,),
    )
    audits = db.execute(
        """SELECT seq,operation_id FROM info_audit WHERE generation=? AND action=?
           ORDER BY seq""",
        (generation, "information.reports.received"),
    )
    count = 0
    for end, source, operation, digest in sorted(expected):
        group = stored.fetchmany(WIDTH)
        assert len(group) == WIDTH and all(r["source_id"] == source for r in group)
        assert [r["seq"] for r in group] == list(range(end - WIDTH + 1, end + 1))
        assert receipt_hash(group) == digest
        assert tuple(next(audits)) == (end, operation)
        count += WIDTH
    assert stored.fetchone() is None and audits.fetchone() is None
    assert (
        db.execute("SELECT count(*) FROM info_state_log WHERE generation=?", (generation,)).fetchone()[0]
        == count
    )
    return count


def resources(home):
    rss = 0
    cpu = 0.0
    for proc in psutil.Process().children(recursive=True):
        try:
            with proc.oneshot():
                times = proc.cpu_times()
                rss += proc.memory_info().rss
                cpu += times.user + times.system
        except psutil.NoSuchProcess:
            continue
    available = psutil.virtual_memory().available
    if shutil.disk_usage(home).free < 1024**3 or available < 220 * 1024**2:
        raise RuntimeError("Insufficient headroom for a safe soak")
    return dict(
        rss=rss,
        store=sum(p.stat().st_size for p in home.glob("*.sqlite*")),
        service_cpu_seconds=cpu,
        available_memory_bytes=available,
    )


def cycle_request(started, actor, route, *args, **kwargs):
    """Time each worker independently. Waiting for futures in submission order hides overlap."""
    began = time.perf_counter()
    result, timing = timed(actor, route, *args, **kwargs)
    ended = time.perf_counter()
    # Never copy arbitrary Server-Timing fields, request headers or receipt details into the log.
    sample = dict(
        start_ms=(began - started) * 1000,
        finish_ms=(ended - started) * 1000,
        http_ms=timing["http"],
        retries=timing["retries"],
    )
    if route == "reports":
        sample.update({f"{k}_ms": timing[k] for k in PHASES})
        sample.update({f"{k}_ms": timing[k] for k in DETAILS if k in timing})
        # Admission and guard are nested. Only session extends the three original phases.
        # The remainder includes any previous attempts, retry sleeps and response transfer.
        if "session" in timing:
            sample["outside_phases_ms"] = timing["http"] - sum(timing[k] for k in (*PHASES, "session"))
    return result, sample


def cycle_sample(second, target, started, finished, previous_end, resource_ms, writes, read):
    """Separate prior unfinished work from a delayed start and the current cycle's work."""
    return dict(
        second=second,
        cycle_s=finished - target,
        start_lag_s=started - target,
        previous_overrun_s=max(0, previous_end - target),
        dispatch_delay_s=started - max(previous_end, target),
        active_s=finished - started,
        resource_ms=resource_ms,
        writes=writes,
        read=read,
    )


def paced_metrics(cycles):
    # Keep the original schedule-relative one-second deadline, including every catch-up cycle.
    late = [c for c in cycles if c["cycle_s"] > 1]
    runs = longest = streak = 0
    for cycle in cycles:
        if cycle["cycle_s"] > 1:
            runs += streak == 0
            streak += 1
            longest = max(longest, streak)
        else:
            streak = 0
    # A backlog can make dozens of fast cycles late. Retain the slow work and dispatch delays
    # independently so the event that started a backlog cannot be crowded out by its tail.
    examples = {
        c["second"]: c
        for field in ("active_s", "dispatch_delay_s", "cycle_s")
        for c in nlargest(EXAMPLES_PER_METRIC, cycles, key=itemgetter(field))
    }
    writes = [w for c in cycles for w in c["writes"]]
    details = {}
    for field in (*DETAILS, "outside_phases"):
        key = f"{field}_ms"
        values = [w[key] for w in writes if key in w]
        if values:
            details[field] = percentiles(values)
    return dict(
        late_cycles=len(late),
        cycle_s=percentiles([c["cycle_s"] for c in cycles]),
        retries=sum(w["retries"] for w in writes),
        read_ms=percentiles([c["read"]["http_ms"] for c in cycles]),
        write_ms={k: percentiles([w[f"{k}_ms"] for w in writes]) for k in (*PHASES, "http")},
        pacing=dict(
            start_lag_s=percentiles([c["start_lag_s"] for c in cycles]),
            dispatch_delay_s=percentiles([c["dispatch_delay_s"] for c in cycles]),
            active_s=percentiles([c["active_s"] for c in cycles]),
            late_with_active_at_most_1s=sum(c["active_s"] <= 1 for c in late),
            started_after_deadline=sum(c["start_lag_s"] > 1 for c in cycles),
            late_runs=runs,
            longest_late_run=longest,
            write_detail_ms=details,
            phases="Admission is part of intake. Guard is part of processing. "
            "Outside phases is HTTP minus intake, processing, persistence and session, including any retries.",
            selection=f"Top {EXAMPLES_PER_METRIC} each by active_s, dispatch_delay_s and cycle_s. "
            "Request offsets start at cycle wake. Writes are in submission order.",
            examples=[examples[i] for i in sorted(examples)],
        ),
    )


def run(home, seconds, out):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    log = dict(
        started=datetime.now(UTC).isoformat(),
        host=platform.platform(),
        cores=psutil.cpu_count(logical=False),
        ram_bytes=psutil.virtual_memory().total,
        workload="Loopback HTTP, one planner in two sessions, one reviewer, synthetic records only",
        seconds=seconds,
        offered_per_second=WIDTH * 2,
        resources=[],
        target="Paced endurance and recovery. This does not measure maximum capacity.",
        code={
            p.relative_to(ROOT).as_posix(): sha256(p.read_bytes()).hexdigest()
            for p in [
                Path(__file__).resolve(),
                ROOT / "tools/scale_information.py",
                ROOT / "backend/aimi/core/auth/session.py",
                ROOT / "backend/aimi/core/db/connection.py",
                ROOT / "backend/aimi/core/http/middleware.py",
                ROOT / "backend/aimi/dt/access.py",
                ROOT / "backend/aimi/dt/information/schema.sql",
                *sorted((ROOT / "backend/aimi/dt/information").glob("*.py")),
            ]
        },
    )

    def save():
        out.write_text(json.dumps(log, indent=2) + "\n", "utf8")

    def launch():
        return start(home, DEFAULT_WEB, port, 180) + "/api/v1/"

    expected, cycles = [], []
    try:
        base = launch()
        keys = json.loads((home / "credentials.json").read_bytes())
        with ExitStack() as stack, ThreadPoolExecutor(max_workers=3) as pool:
            first = Actor(stack, base, "demo-planner", keys["demo-planner"], True)
            password = first.password
            second = Actor(stack, base, "demo-planner", password, False)
            reader = Actor(stack, base, "reviewer", keys["reviewer"], True)
            operator = timed(first, "sources", dict(code="DESK", name="Office", adapter="operator_v1"))[0]
            business = timed(
                second,
                "sources",
                dict(code="BOOK", name="Register", adapter="business_v1", actor_id=operator["actor_id"]),
            )[0]
            sources = [(first, operator["id"]), (second, business["id"])]
            generation = first.north["generation"]
            previous_end = begin = time.perf_counter()
            for i in range(seconds):
                target = begin + i
                time.sleep(max(0, target - time.perf_counter()))
                started = time.perf_counter()
                resource_ms = 0
                if i % 30 == 0:
                    log["resources"].append(dict(second=i, elapsed_s=started - begin, **resources(home)))
                    resource_ms = (time.perf_counter() - started) * 1000
                pending = []
                for lane, (actor, sid) in enumerate(sources):
                    items = rows(sid, (i * WIDTH) % POPULATION, WIDTH, f"S{lane}-{i}")
                    if lane:
                        for item in items[::2]:
                            item["values"]["status"] = "unknown"
                    body, key = dict(reports=items), str(uuid4())
                    future = pool.submit(
                        cycle_request, started, actor, "reports", body, 1, retries=3, retry_key=key
                    )
                    pending.append((sid, future, body, key))
                sample = pool.submit(cycle_request, started, reader, "snapshot?limit=25")
                writes = []
                for sid, future, body, key in pending:
                    result, timing = future.result()
                    assert result["accepted"] == len(result["items"]) == WIDTH
                    assert not result["duplicated"] and not result["quarantined"]
                    expected.append(
                        (result["seq"], sid, result["operation_id"], receipt_hash(result["items"]))
                    )
                    writes.append(timing)
                    if not i and sid == operator["id"]:
                        first_batch = body, key, result
                page, timing = sample.result()
                assert page["total"] == sum(page["counts"].values()) and len(page["items"]) <= 25
                finished = time.perf_counter()
                cycles.append(
                    cycle_sample(i, target, started, finished, previous_end, resource_ms, writes, timing)
                )
                previous_end = finished
                if (i + 1) % 60 == 0:
                    log.update(completed_seconds=i + 1, acknowledgements=len(expected) * WIDTH)
                    save()
                    print("Paired writes and read completed", i + 1, flush=True)
            time.sleep(max(0, begin + seconds - time.perf_counter()))
            elapsed = time.perf_counter() - begin
            before = timed(reader, "snapshot?limit=25")[0]
            assert before["seq"] == 2 + len(expected) * WIDTH
            assert before["total"] == min(POPULATION, seconds * WIDTH)
            assert before["conflicts"] == min(seconds, POPULATION // WIDTH) * len(range(0, WIDTH, 2))
            log["resources"].append(
                dict(second=seconds, elapsed_s=time.perf_counter() - begin, **resources(home))
            )
            log.update(
                **paced_metrics(cycles),
                completed_seconds=len(cycles),
                elapsed_s=elapsed,
                acknowledgements=len(expected) * WIDTH,
                records=before["total"],
                conflicts=before["conflicts"],
                seq=before["seq"],
            )
            save()
        stop(home)
        path = path_for(home / "aimi.sqlite")
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            count = verify_receipts(db, generation, expected)
        base = launch()
        with ExitStack() as stack:
            operator = Actor(stack, base, "demo-planner", password, False)
            body, key, receipt = first_batch
            retry = timed(operator, "reports", body, 1, retry_key=key)[0]
            assert retry == receipt
            after = timed(operator, "snapshot?limit=25")[0]
            assert all(
                before[k] == after[k] for k in ("generation", "seq", "counts", "areas", "total", "conflicts")
            )
            assert [r["id"] for r in before["items"]] == [r["id"] for r in after["items"]]
            for _, sid in sources:
                assert timed(operator, f"sources/{sid}/history?limit=1")[0]["total"] == count // 2
            # Prove that the reopened store can continue, not just display its old state.
            continuation = timed(operator, "reports", dict(reports=rows(sources[0][1], 0, 1, "RESUME")), 1)[0]
            assert continuation["accepted"] == 1 and continuation["seq"] == after["seq"] + 1
            log.update(
                verified_receipts=count,
                verified_batches=len(expected),
                replayed=WIDTH,
                reopened=True,
                resumed_seq=continuation["seq"],
                durable_per_s=count / elapsed,
            )
    finally:
        stop(home)
        if cycles and "pacing" not in log:
            # Leave diagnostics for completed cycles on interruption without recording the failed request.
            log.update(
                **paced_metrics(cycles), completed_seconds=len(cycles), acknowledgements=len(expected) * WIDTH
            )
        save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=1800)
    parser.add_argument("--out", type=Path, default=ROOT / "artifacts/information-soak.json")
    args = parser.parse_args()
    if not __debug__ or not 1 <= args.seconds <= 3600:
        parser.error("Run with assertions enabled for 1 to 3,600 seconds.")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as temp:
        run(Path(temp), args.seconds, args.out)
