"""Local HTTP capacity, rate and restart trials against disposable business records."""

import argparse
import json
import math
import platform
import shutil
import socket
import sqlite3
import statistics
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import ExitStack, closing
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from uuid import uuid4

import psutil
from essential_rehearsal import Actor

from aimi.app import DEFAULT_WEB, ROOT
from aimi.cli.demo import start, stop
from aimi.dt.information.connections import path_for
from aimi.dt.information.storage import MAX_BACKLOG


def percentiles(data):
    if not data:
        return None
    values = sorted(data)
    return {
        "samples": len(values),
        "median": statistics.median(values),
        "p95": values[math.ceil(0.95 * len(values)) - 1],
        "p99": values[math.ceil(0.99 * len(values)) - 1],
        "maximum": values[-1],
    }


def timed(actor, route, body=None, version=None, *, retries=0, retry_key=None):
    headers = {"X-Generation": actor.north["generation"], "Idempotency-Key": retry_key or str(uuid4())}
    if version is not None:
        headers["If-Match"] = f'"{version}"'
    path = "dt/exercises/" + actor.north["id"] + "/information/" + route
    began = time.perf_counter_ns()
    for attempt in range(retries + 1):
        response = actor.web.request("GET" if body is None else "POST", path, json=body, headers=headers)
        if response.status_code != 429 or attempt >= retries:
            break
        # Preserve both the idempotency key and every observation timestamp.
        time.sleep(min(10, max(1, int(response.headers.get("retry-after", "1")))))
    elapsed = (time.perf_counter_ns() - began) / 1e6
    if response.status_code != 200:
        raise RuntimeError(
            f"{route.split('?')[0]} returned {response.status_code} {response.json().get('code')}"
        )
    assert response.headers["X-Data-Origin"] == "operational"
    cuts = {
        k: float(v)
        for x in response.headers.get("server-timing", "").split(", ")
        if ";dur=" in x
        for k, v in [x.split(";dur=")]
    }
    return response.json(), dict(cuts, http=elapsed, retries=attempt)


def rows(source, start_at, count, prefix="E"):
    observed = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return [
        dict(
            source_id=source,
            native_id=f"{prefix}-{i}",
            business_key=f"ENTITY-{i:07}",
            observed_at=observed,
            quality=90,
            values=dict(
                status=("available", "limited", "unavailable")[i % 3],
                area=("A" if i % 1000 < 400 else "B" if i % 1000 < 750 else "C"),
            ),
        )
        for i in range(start_at, start_at + count)
    ]


def _receipt_digest(items):
    return sha256(json.dumps([
        (i["seq"], i["native_id"], i["id"], i["record_id"]) for i in items
    ], separators=(",", ":")).encode()).digest()


class Receipts:
    """One digest per accepted batch, including out-of-order HTTP completions."""

    def __init__(self):
        self.lock = Lock()
        self.batches = []
        self.publications = []

    def remember(self, result):
        items = result["items"]
        assert len(items) == result["accepted"] > 0
        entry = result["seq"], len(items), _receipt_digest(items)
        with self.lock:
            self.batches.append(entry)
            if "operation_id" in result:
                changed = sorted({item["record_id"] for item in items})
                digest = sha256(json.dumps(changed).encode()).digest()
                self.publications.append((result["seq"], result["operation_id"], len(items), digest))

    def verify_publications(self, home, generation):
        """Check the actual audit and retained outbox after stopping, outside the rate window."""
        assert len(self.batches) == len(self.publications) > 0
        expected = sorted(self.publications)
        path = path_for(home / "aimi.sqlite")
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            audits = db.execute(
                """SELECT seq,operation_id,json_extract(details,'$.accepted') AS accepted
                   FROM info_audit WHERE generation=? AND action='information.reports.received'
                   AND json_extract(details,'$.accepted')>0 ORDER BY seq""",
                (generation,),
            )
            assert list(audits) == [entry[:3] for entry in expected]
            retained = expected[-MAX_BACKLOG:]
            changes = db.execute(
                """SELECT seq,operation_id,predecessor,ids_json FROM info_change
                   WHERE generation=? AND topic='information.reports.received' ORDER BY seq""",
                (generation,),
            )
            for (end, op, count, digest), (seq, operation, prior, ids) in zip(retained, changes, strict=True):
                assert (seq, operation, prior) == (end, op, end - count)
                assert sha256(json.dumps(json.loads(ids)).encode()).digest() == digest
            history = db.execute(
                "SELECT count(*) FROM info_state_log WHERE generation=?", (generation,)
            ).fetchone()[0]
            assert history == sum(row[2] for row in expected)
            return dict(audited_batches=len(expected), retained_changes=len(retained), history_rows=history)

    def verify(self, home, generation, source, entities):
        path = path_for(home / "aimi.sqlite")
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            assert [r[0] for r in db.execute("PRAGMA integrity_check")] == ["ok"]
            assert not db.execute("PRAGMA foreign_key_check").fetchone()
            stream = db.execute(
                """SELECT seq,native_id,id,record_id,source_id FROM info_report
                   WHERE generation=? ORDER BY seq""", (generation,)
            )
            last = 1  # The first operation registers the sole source.
            for end, size, digest in sorted(self.batches):
                batch = stream.fetchmany(size)
                assert end == last + size and len(batch) == size
                assert [r["seq"] for r in batch] == list(range(last + 1, end + 1))
                assert all(r["source_id"] == source for r in batch) and _receipt_digest(batch) == digest
                last = end
            assert stream.fetchone() is None
            assert db.execute(
                "SELECT count(*) FROM info_record WHERE generation=?", (generation,)
            ).fetchone()[0] == entities
            assert db.execute(
                "SELECT count(DISTINCT record_id) FROM info_report WHERE generation=?", (generation,)
            ).fetchone()[0] == entities
            return dict(receipts=last - 1, batches=len(self.batches), entities=entities, integrity=True)


def check_headroom(home):
    if shutil.disk_usage(home).free < 1024**3 or psutil.virtual_memory().available < 220 * 1024**2:
        raise RuntimeError("Storage or memory headroom reached")


def resource_sample(home, processes, elapsed, pending):
    """Capture bounded samples without retaining request bodies or process identities."""
    rss = 0
    cpu = 0.0
    for process in processes:
        with process.oneshot():
            rss += process.memory_info().rss
            times = process.cpu_times()
            cpu += times.user + times.system
    return dict(
        elapsed_s=elapsed,
        unfinished_batches=sum(not job.done() for job in pending),
        service_rss_bytes=rss,
        service_cpu_seconds=cpu,
        available_memory_bytes=psutil.virtual_memory().available,
        information_bytes=sum(p.stat().st_size for p in home.glob("*.sqlite3*")),
    )


def offered_load(actor, source, population, seconds, *, ledger=None, home=None):
    """Bound the generator as well as the service. Account for unsent batches explicitly."""
    pending = set()
    scheduled = 100 * seconds
    dropped = 0
    responses = []
    failures = []
    peak_pending = 0
    processes = psutil.Process().children(recursive=True) if home is not None else []
    resources = [resource_sample(home, processes, 0, pending)] if home is not None else []

    def send(batch):
        result, timing = timed(actor, "reports", batch, 1, retries=3)
        timing["acknowledged_at_s"] = time.perf_counter() - start_at
        assert result["accepted"] == 1000 and not result["duplicated"] and not result["quarantined"]
        if ledger is not None:
            ledger.remember(result)
        # Discard the 1,000 individual receipts here, not at the end of a
        # potentially hour-long trial. Only one small timing per batch survives.
        return timing

    with ThreadPoolExecutor(max_workers=4) as writers:
        start_at = time.perf_counter()
        for i in range(scheduled):
            target = start_at + i / 100
            if (delay := target - time.perf_counter()) > 0:
                time.sleep(delay)
            if home is not None and i % 100 == 0:
                check_headroom(home)
                if i:
                    resources.append(resource_sample(home, processes, time.perf_counter() - start_at, pending))
            if len(pending) == 4:
                done, pending = wait(pending, timeout=0, return_when=FIRST_COMPLETED)
                responses.extend(done)
            if time.perf_counter() > target + 0.010 or len(pending) == 4:
                dropped += 1000
                continue
            offset = (i % (population // 1000)) * 1000
            payload = dict(reports=rows(source, offset, 1000, f"RATE-{i}"))
            pending.add(writers.submit(send, payload))
            peak_pending = max(peak_pending, len(pending))
        responses.extend(pending)
    duration = max(float(seconds), time.perf_counter() - start_at)
    if home is not None:
        resources.append(resource_sample(home, processes, duration, pending))
    measurements = []
    for future in responses:
        try:
            stage = future.result()
        except RuntimeError as exc:
            failures.append(str(exc))
        else:
            measurements.append(stage)
    durable = len(measurements) * 1000
    on_time = 1000 * sum(stage["acknowledged_at_s"] <= seconds for stage in measurements)
    assert durable + dropped + 1000 * len(failures) == scheduled * 1000
    return dict(
        target_events_per_s=100000,
        scheduled=scheduled * 1000,
        submitted=len(responses) * 1000,
        client_backpressure=dropped,
        durable=durable,
        acknowledged_in_window=on_time,
        acknowledged_after_window=durable - on_time,
        in_window_per_second=on_time / seconds,
        peak_pending_batches=peak_pending,
        resources=resources,
        retries=sum(stage.get("retries", 0) for stage in measurements),
        drain_seconds=duration - seconds,
        submitted_per_second=len(responses) * 1000 / seconds,
        backpressure_per_second=dropped / seconds,
        failed_per_second=len(failures) * 1000 / duration,
        met_offered_rate=on_time == scheduled * 1000,
        errors=1000 * len(failures),
        failed_batches=failures,
        successful_batch_timings=measurements,
        offered_seconds=seconds,
        wall_seconds=duration,
        durable_per_second=durable / duration,
        scope="Four concurrent batches at most, three retries on HTTP 429, rate includes drain time.",
    )


def trial(home, out, limit, burst, duration=1, *, restart_midway=False, web=DEFAULT_WEB):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    data = dict(
        start=datetime.now(UTC).isoformat(),
        host=platform.platform(),
        cores=psutil.cpu_count(logical=False),
        ram_bytes=psutil.virtual_memory().total,
        entity_target=limit,
        index_sha256=sha256((web / "index.html").read_bytes()).hexdigest(),
        synthetic_test_inputs=True,
        transport="loopback HTTP, two independently authenticated sessions",
        checkpoints=[],
        samples=[],
        reads_ms=[],
    )
    code = sorted((ROOT / "backend/aimi/dt/information").glob("*.py")) + [
        ROOT / "backend/aimi/dt/information/schema.sql",
        ROOT / "backend/aimi/core/http/operations.py",
        ROOT / "backend/aimi/core/http/middleware.py",
        ROOT / "backend/aimi/dt/access.py",
        ROOT / "backend/aimi/core/permissions/__init__.py",
        Path(__file__),
    ]
    data["source_sha256"] = {f.relative_to(ROOT).as_posix(): sha256(f.read_bytes()).hexdigest() for f in code}
    ledger = Receipts()

    def save():
        out.write_text(json.dumps(data, indent=2) + "\n", "utf8")

    try:
        base = start(home, web, port, 180) + "/api/v1/"
        keys = json.loads((home / "credentials.json").read_bytes())
        with ExitStack() as stack, ThreadPoolExecutor(max_workers=2) as pool:
            operator = Actor(stack, base, "demo-planner", keys["demo-planner"], True)
            reader = Actor(stack, base, "reviewer", keys["reviewer"], True)
            source = timed(
                operator,
                "sources",
                dict(code="OPS", name="Capacity trial", adapter="operator_v1", trust=90, interval_minutes=60),
            )[0]
            sid = source["id"]

            def push(items):
                response, timing = timed(operator, "reports", dict(reports=items), 1)
                if response["accepted"]:
                    ledger.remember(response)
                return response, timing

            current = 0
            load_start = time.monotonic()
            sizes = {x for x in (1000, 10000, 100000, limit) if x <= limit}
            if restart_midway:
                sizes.add(limit // 2)
            for size in sorted(sizes):
                while current < size:
                    check_headroom(home)
                    count = min(1000, size - current)
                    body = rows(sid, current, count)
                    future = pool.submit(timed, reader, "snapshot?area=A&limit=25")
                    reply, measurement = push(body)
                    page, read_time = future.result()
                    assert page["total"] == sum(page["counts"].values()) and len(page["items"]) <= 25
                    assert reply["accepted"] == count and not reply["quarantined"] and not reply["duplicated"]
                    data["reads_ms"].append(read_time["http"])
                    current += count
                    data["samples"].append(dict(entities=current, count=count, **measurement))
                    if current % 10000 == 0:
                        save()
                        print("Durable entities", current, flush=True)
                overview, read_time = timed(reader, "snapshot?limit=25")
                assert (
                    overview["total"] == current == sum(overview["counts"].values())
                    and len(overview["items"]) <= 25
                )
                detail = timed(reader, f"records?business_key=ENTITY-{current - 1:07}")[0]
                assert detail["total"] == 1
                if size == 1000:
                    move = rows(sid, 0, 1, "MOVE")
                    move[0]["values"]["area"] = "B"
                    assert push(move)[0]["accepted"] == 1
                    assert push(move)[0]["duplicated"] == 1
                    data["move_counts"] = [timed(reader, "snapshot?area=" + key)[0]["total"] for key in "ABC"]
                    assert data["move_counts"] == [399, 351, 250]
                    data["duplicate_move"] = 1
                data["checkpoints"].append(
                    dict(
                        total=overview["total"],
                        page_ms=read_time["http"],
                        storage=sum(f.stat().st_size for f in home.glob("*.sqlite3*")),
                        process_rss=sum(
                            c.memory_info().rss
                            for c in psutil.Process().children(recursive=True)
                            if c.is_running()
                        ),
                    )
                )
                save()
                if restart_midway and current == limit // 2:
                    before = timed(reader, "snapshot?limit=25")[0]
                    began = time.monotonic()
                    operator.web.close()
                    reader.web.close()
                    stop(home)
                    data["midway"] = ledger.verify(home, before["generation"], sid, current)
                    base = start(home, web, port, 180) + "/api/v1/"
                    operator = Actor(stack, base, "demo-planner", operator.password, False)
                    reader = Actor(stack, base, "reviewer", reader.password, False)
                    reopened = timed(reader, "snapshot?limit=25")[0]
                    assert all(before[k] == reopened[k] for k in ("seq", "total", "generation", "counts", "areas"))
                    assert [r["id"] for r in reopened["items"]] == [r["id"] for r in before["items"]]
                    data["midway"]["seconds_including_checks"] = time.monotonic() - began
                    save()
            data["population_load_seconds"] = time.monotonic() - load_start
            if burst:
                data["burst"] = offered_load(operator, sid, current, duration, ledger=ledger, home=home)
                accepted = data["burst"]["durable"]
            before = timed(reader, "snapshot?limit=1")[0]
            assert before["seq"] == 1 + current + (1 if limit >= 1000 else 0) + (accepted if burst else 0)
            password = operator.password
        stop(home)
        data["reconciled"] = ledger.verify(home, before["generation"], sid, current)
        data["publications"] = ledger.verify_publications(home, before["generation"])
        assert data["reconciled"]["receipts"] + 1 == before["seq"]
        base = start(home, web, port, 180) + "/api/v1/"
        with ExitStack() as stack:
            operator = Actor(stack, base, "demo-planner", password, False)
            after = timed(operator, "snapshot?limit=1")[0]
            assert all(before[k] == after[k] for k in ("seq", "total", "generation", "counts", "areas"))
            data["reopened"] = dict(total=after["total"], seq=after["seq"], matched=True)
    except Exception as exc:
        data["interrupted"] = str(exc)[:160]
        raise
    finally:
        stop(home)
        data["statistics_ms"] = {
            k: percentiles([s[k] for s in data["samples"] if k in s])
            for k in ("http", "intake", "processing", "persistence")
        }
        data["statistics_ms"]["filtered_read"] = percentiles(data["reads_ms"])
        save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", type=Path, default=DEFAULT_WEB, help="Use this isolated production bundle")
    parser.add_argument("--entities", type=int, default=100100)
    parser.add_argument("--burst", action="store_true")
    parser.add_argument("--restart-midway", action="store_true", help="Restart after half the entity load")
    parser.add_argument(
        "--seconds", type=int, default=1, help="Offer 100,000 events/s for this many seconds under --burst"
    )
    parser.add_argument("--out", type=Path, default=ROOT / "artifacts/information-scale.json")
    args = parser.parse_args()
    if args.entities < 1000 or not __debug__:
        parser.error("Use at least 1,000 entities with Python assertions enabled")
    args.out.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory() as temp:
        if args.seconds < 1 or args.seconds > 3600:
            parser.error("Use 1 to 3,600 seconds per trial")
        trial(
            Path(temp), args.out, args.entities, args.burst, args.seconds,
            restart_midway=args.restart_midway, web=args.web.resolve(),
        )
