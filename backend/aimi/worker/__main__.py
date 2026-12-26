"""Bounded worker for the offline demo. Only the parent opens the store."""

import argparse
import json
import os
import signal
import time
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from contextlib import closing, contextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path
from threading import Event

from aimi.core.db import Conflict, initialize
from aimi.core.db.transaction import utc_ms

from .compute import evaluate
from .queue import LEASE_MS, LOG, claim, finish, prune


def pool_size(cores: int | None = None) -> int:
    available = (os.process_cpu_count() or 1) if cores is None else cores
    return max(1, min(2, available - 2))


@contextmanager
def failure_log(directory: Path):
    directory.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(
        directory / "worker.jsonl", maxBytes=2**20, backupCount=4, encoding="utf8", delay=True
    )
    LOG.addHandler(handler)
    try:
        yield
    finally:
        LOG.removeHandler(handler)
        handler.close()


def run(path: Path, heartbeat: Path, stop_file: Path | None):
    stop = Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    heartbeat.parent.mkdir(parents=True, exist_ok=True)
    temporary = heartbeat.with_suffix(".tmp")
    limit = pool_size()
    pending = {}
    next_heartbeat = next_prune = 0
    with closing(initialize(path)) as db, failure_log(path.parent / "logs"):
        pool = ProcessPoolExecutor(max_workers=limit)
        try:
            while not stop.is_set() and not (stop_file and stop_file.exists()):
                now = time.monotonic()
                if now >= next_heartbeat:
                    temporary.write_text(
                        json.dumps({"pid": os.getpid(), "updated_at": utc_ms()}), encoding="utf8"
                    )
                    try:
                        temporary.replace(heartbeat)
                        next_heartbeat = now + 1
                    except PermissionError:
                        # Windows may briefly hold the existing file open for a health poll.
                        pass
                try:
                    if now >= next_prune:
                        prune(db)
                        next_prune = now + 3600
                    broken = False
                    for future, (job, started) in tuple(pending.items()):
                        if not future.done():
                            if (now - started) * 1000 >= LEASE_MS:
                                broken = True
                            continue
                        del pending[future]
                        try:
                            output = future.result()
                        except Exception as exc:
                            broken = broken or isinstance(exc, BrokenProcessPool)
                            finish(db, job, failed=True, duration_ms=round((now - started) * 1000))
                        else:
                            finish(db, job, output)
                    if broken:
                        pool.kill_workers()
                        pool = ProcessPoolExecutor(max_workers=limit)
                        # Any unfinished lease remains claimable after expiry.
                        pending.clear()
                    while len(pending) < limit:
                        job = claim(db)
                        if job is None:
                            break
                        try:
                            future = pool.submit(evaluate, job.kind, job.payload_json)
                        except BrokenProcessPool:
                            pool.shutdown(wait=False, cancel_futures=True)
                            pool = ProcessPoolExecutor(max_workers=limit)
                            finish(db, job, failed=True)
                            break
                        pending[future] = (job, time.monotonic())
                except Conflict as exc:
                    if exc.code not in {"LEASE_LOST", "STALE_GENERATION", "DEMO_RESETTING", "DATABASE_BUSY"}:
                        raise
                stop.wait(0.005 if pending else 0.15)
        finally:
            if pending:
                pool.terminate_workers()
            else:
                pool.shutdown(wait=True)
            heartbeat.unlink(missing_ok=True)
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--heartbeat", type=Path, required=True)
    parser.add_argument("--stop-file", type=Path)
    args = parser.parse_args()
    run(args.db, args.heartbeat, args.stop_file)


if __name__ == "__main__":
    main()
