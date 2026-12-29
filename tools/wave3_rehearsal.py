"""DR-02 continuous load fixture. Uses the real supervisor and local HTTP-only feed."""

import argparse
import json
import shutil
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx

from aimi.app import DEFAULT_WEB, ROOT
from aimi.cli.demo import start, stop
from aimi.cli.seed import seed
from aimi.core.db import connect, immediate
from aimi.core.db.transaction import utc_ms
from aimi.dt.packages import build_package, publish, seed_examples, staged, unpack


def continuous(path, folder, code, speed, count):
    source = folder / code
    shutil.copytree(ROOT / "fixtures/EX-NORTH-01", source)
    metadata = source / "exercise.json"
    data = json.loads(metadata.read_bytes())
    data.update(code=code, name="Continuous " + code, horizon_min=5000)
    metadata.write_text(json.dumps(data), encoding="utf8")
    updates = source / "updates/001.json"
    script = json.loads(updates.read_bytes())
    original = script["reports"][0]
    script["reports"] = []
    for i in range(1, count + 1):
        instant = (
            (datetime.fromisoformat(data["clock_xt"]) + timedelta(seconds=90 * speed * i))
            .isoformat()
            .replace("+00:00", "Z")
        )
        script["reports"].append(
            original | {"external_ref": f"{code}-{i:05}", "observed_xt": instant, "received_xt": instant}
        )
    updates.write_text(json.dumps(script), encoding="utf8")
    p = unpack(build_package(source))
    staged(path, p)
    with closing(connect(path)) as db:
        return immediate(
            db,
            lambda c: publish(
                c, p, "demo-package-installer", None, utc_ms(), str(uuid4()), str(uuid4()), opened=True
            ),
        )


def observe(url, cookies, xid, generation, after):
    with httpx.Client(base_url=url, cookies=cookies, trust_env=False, timeout=20) as client:
        with client.stream(
            "GET", f"dt/exercises/{xid}/stream", params={"generation": generation, "after": after}
        ) as response:
            response.raise_for_status()
            for line in response.iter_lines():
                if line.startswith("data: "):
                    event = json.loads(line[6:])
                    assert event["data_origin"] == "synthetic" and event["generation"] == generation
                    if event["topic"] == "dt.feed.confirmed":
                        return event["seq"], utc_ms()
    raise RuntimeError("No feed confirmation observed.")


def paused_fixtures(db, fixtures, active):
    """Keep the exact generation, clock and receipt cursor of each unrelated exercise."""
    expected = {item["generation"]: item["code"] for item in fixtures}
    participants = {item["generation"] for item in active}
    assert len(expected) == len(fixtures) and len(participants) == 2 and not participants.intersection(expected)
    rows = db.execute(
        """SELECT f.exercise_id,f.scenario_code,f.state,f.batch_no,e.clock_xt,e.committed_seq
           FROM core_feed f JOIN dt_exercise e ON e.id=f.exercise_id"""
    ).fetchall()
    assert {r[0] for r in rows} == expected.keys() | participants
    untouched = {}
    for generation, code, state, batch, clock, cursor in rows:
        if generation in participants:
            continue
        assert expected[generation] == code and state == "paused" and batch == 0, (code, state, batch)
        untouched[generation] = (clock, cursor)
    return untouched


def run(home, seconds, speed):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    path = home / "aimi.sqlite"
    # Startup extends previously provisioned demos with the collection. Seed the
    # complete catalogue up front so the controls are explicit and reproducible.
    fixtures = seed_examples(path, include_lantern=True, include_training=True, include_collection=True)
    north = fixtures[0]
    assert len(fixtures) == 15 and north["code"] == "EX-NORTH-01"
    active = [continuous(path, home, "CONT-" + label, speed, seconds // 3 + 10) for label in ("A", "B")]
    seed(home)
    with closing(connect(path)) as db:
        controls = paused_fixtures(db, fixtures, active)
        db.execute("UPDATE core_user SET must_change_password=0 WHERE username='demo-planner'")
    password = json.loads((home / "credentials.json").read_bytes())["demo-planner"]
    url = start(home, DEFAULT_WEB, port, 150) + "/api/v1/"
    with httpx.Client(base_url=url, trust_env=False, timeout=20) as client, ThreadPoolExecutor(2) as pool:
        csrf = client.get("auth/bootstrap").raise_for_status().json()["csrf_token"]
        login = client.post(
            "auth/login",
            headers={"X-CSRF-Token": csrf},
            json={"username": "demo-planner", "password": password},
        )
        csrf = login.raise_for_status().json()["csrf_token"]
        futures = []
        for ex in active:
            base = "dt/exercises/" + ex["id"]
            headers = {"X-CSRF-Token": csrf, "X-Generation": ex["generation"], "If-Match": '"1"'}
            for n, (method, action, body) in enumerate(
                [
                    ("PUT", "speed", {"speed": speed}),
                    ("PUT", "pause-points", {"enabled": False}),
                    ("POST", "start", {}),
                ],
                1,
            ):
                headers.update({"If-Match": f'"{n}"', "Idempotency-Key": str(uuid4())})
                current = (
                    client.request(method, base + "/feed/" + action, headers=headers, json=body)
                    .raise_for_status()
                    .json()
                )
            futures.append(
                pool.submit(observe, url, client.cookies, ex["id"], ex["generation"], current["seq"])
            )
        begin = time.monotonic()
        start_at = utc_ms()
        end = start_at + seconds * 1000
        print(f"Running {seconds}s trial at {speed}x. Two active, {len(controls)} paused.", flush=True)
        while (remaining := seconds - (time.monotonic() - begin)) > 0:
            time.sleep(min(remaining, 10))
            assert (
                client.get("dt/exercises/" + north["id"] + "/status")
                .raise_for_status()
                .json()["feed"]["batch_no"]
                == 0
            )
        with closing(connect(path)) as db:
            result = {
                "data_origin": "synthetic",
                "speed": speed,
                "wall_seconds": seconds,
                "started_at": start_at,
                "active": [],
            }
            for ex, future in zip(active, futures, strict=True):
                g = ex["generation"]
                seq, delivered = future.result(timeout=10)
                delay = (
                    delivered
                    - db.execute(
                        "SELECT confirmed_at FROM core_feed_receipt WHERE stream_seq=?", (seq,)
                    ).fetchone()[0]
                )
                rows = db.execute(
                    """SELECT b.batch_no,b.from_xt,b.to_xt,r.confirmed_at,b.id,
                     (SELECT count(*) FROM dt_report d WHERE d.exercise_id=b.exercise_id AND d.batch_id=b.id)
                     FROM core_feed_batch b JOIN core_feed_receipt r ON r.batch_id=b.id
                     WHERE b.exercise_id=? AND r.confirmed_at<=? ORDER BY b.batch_no""",
                    (g, end),
                ).fetchall()
                assert 0 <= delay <= 2000, delay
                assert len(rows) >= int(seconds / 3 * 0.9), len(rows)
                assert all(
                    r[0] == i + 1
                    and r[2] - r[1] == 90000 * speed
                    and r[5] == 1
                    and (not i or rows[i - 1][2] == r[1])
                    for i, r in enumerate(rows)
                )
                assert not db.execute(
                    """SELECT 1 FROM dt_report WHERE exercise_id=? GROUP BY source_id,external_ref
                                         HAVING count(*)>1""",
                    (g,),
                ).fetchone()
                intervals = sorted(b[3] - a[3] for a, b in zip(rows, rows[1:], strict=False))
                retries = db.execute(
                    "SELECT count(*) FROM core_feed_batch WHERE exercise_id=? AND attempt>1", (g,)
                ).fetchone()[0]
                result["active"].append(
                    {
                        "code": ex["code"],
                        "confirmed": len(rows),
                        "first_delivery_ms": delay,
                        "generation": g,
                        "first_stream_seq": seq,
                        "last_stream_seq": db.execute(
                            "SELECT stream_seq FROM core_feed_receipt WHERE batch_id=?", (rows[-1][4],)
                        ).fetchone()[0],
                        "first_interval_xt": rows[0][1],
                        "last_interval_xt": rows[-1][2],
                        "p95_confirm_interval_ms": intervals[int(len(intervals) * 0.95)],
                        "max_confirm_interval_ms": max(intervals),
                        "reissued_batches": retries,
                        "missing_or_duplicate_reports": 0,
                        "gaps": 0,
                    }
                )
            assert paused_fixtures(db, fixtures, active) == controls
            result["untouched_exercises"] = len(controls)
            result["paused_codes"] = sorted(item["code"] for item in fixtures)
            return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--soak", action="store_true", help="Run the separate 30-minute 4x pre-decision soak."
    )
    args = parser.parse_args()
    with TemporaryDirectory(prefix="aimi-w3-") as temp:
        home = Path(temp)
        try:
            result = run(home, 1800 if args.soak else 60, 4 if args.soak else 1)
            print(json.dumps(result), flush=True)
            destination = ROOT / "artifacts" / ("wave3-soak.json" if args.soak else "wave3-continuous.json")
            destination.parent.mkdir(exist_ok=True)
            destination.write_text(json.dumps(result, indent=2) + "\n", encoding="utf8", newline="\n")
        finally:
            stop(home)
