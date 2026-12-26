"""R2. Interrupt a real two-part feed and restart every process against the same private store."""

import json
import multiprocessing
import os
import secrets
import socket
import time
from contextlib import closing, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx

from aimi.app import ROOT
from aimi.core.admin.provision import seed
from aimi.core.db import connect
from aimi.dt.packages import seed_examples
from aimi.feed.__main__ import sign_in, transfer


def server(path, port, token):
    import uvicorn

    from aimi.app import create_app

    uvicorn.run(create_app(path, feed_token=token), host="127.0.0.1", port=port, log_level="critical")


def worker(path):
    from aimi.worker.__main__ import run

    run(path, path.parent / "heartbeat.json", None)


def sender(home, url, token, yard, stop_at):
    """Drop the actual client without cancelling, even if a successful reply was lost."""
    count = 0

    def received(response):
        nonlocal count
        if response.request.url.path.endswith("/feed/next"):
            response.read()
            response.raise_for_status()
            if stop_at == "reserved":
                os._exit(35)
        elif response.request.url.path.endswith("/reports"):
            count += 1
            response.read()
            response.raise_for_status()
            if stop_at.startswith("part") and count == 1:
                os._exit(35)
        elif response.request.url.path.endswith("/confirm"):
            if stop_at == "rolled_back" and response.status_code == 500:
                os._exit(35)
            if stop_at == "reply_lost" and response.is_success:
                # Do not read the committed receipt or invoke the sender's retry.
                os._exit(35)

    with httpx.Client(
        base_url=url,
        trust_env=False,
        timeout=45,
        headers={"Authorization": "Bearer " + token},
        event_hooks={"response": [received]},
    ) as client:
        csrf = sign_in(client, json.loads((home / "service-credentials.json").read_bytes()))
        transfer(client, csrf, yard)
    raise AssertionError("The feed passed the intended interruption boundary")


@contextmanager
def processes(ctx, path, port):
    token = secrets.token_urlsafe(32)
    url = f"http://127.0.0.1:{port}/api/v1/"
    children = [
        ctx.Process(target=server, args=(path, port, token)),
        ctx.Process(target=worker, args=(path,)),
    ]
    try:
        for child in children:
            child.start()
        with httpx.Client(base_url=url, trust_env=False, timeout=5) as client:
            end = time.monotonic() + 90
            while time.monotonic() < end:
                assert all(p.is_alive() for p in children)
                try:
                    if client.get("health").is_success and (path.parent / "heartbeat.json").is_file():
                        break
                except httpx.TransportError:
                    pass
                time.sleep(0.2)
            else:
                raise TimeoutError("Isolated API startup")
        yield url, token
    finally:
        for child in children:
            if child.is_alive():
                child.kill()
            if child.pid is not None:
                child.join(15)
                assert not child.is_alive()
        (path.parent / "heartbeat.json").unlink(missing_ok=True)


def exercise(home):
    ctx = multiprocessing.get_context("spawn")
    path = home / "aimi.sqlite"
    north, yard = seed_examples(path)
    seed(home)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    g = yard["generation"]
    with closing(connect(path)) as db:
        db.execute("UPDATE core_user SET must_change_password=0 WHERE username='demo-planner'")
        initial = tuple(
            db.execute("SELECT clock_xt,committed_seq FROM dt_exercise WHERE id=?", (g,)).fetchone()
        )
        untouched = tuple(
            db.execute(
                "SELECT clock_xt,committed_seq FROM dt_exercise WHERE id=?", (north["generation"],)
            ).fetchone()
        )
    phases = []
    prefix = "dt/exercises/" + yard["id"] + "/"
    bid = None
    for stage, missing in [
        ("reserved", 2),
        ("part_1", 1),
        ("part_2", 0),
        ("rolled_back", 0),
        ("reply_lost", 0),
        ("reconnect", 0),
    ]:
        with processes(ctx, path, port) as (url, token):
            if stage in ("reserved", "part_2"):
                with httpx.Client(base_url=url, trust_env=False, timeout=45) as planner:
                    csrf = sign_in(
                        planner,
                        dict(
                            username="demo-planner",
                            password=json.loads((home / "credentials.json").read_bytes())["demo-planner"],
                        ),
                    )

                    def change(action, body, method="POST"):
                        status = planner.get(prefix + "feed").raise_for_status().json()
                        planner.request(
                            method,
                            prefix + "feed/" + action,
                            json=body,
                            headers={
                                "If-Match": '"' + str(status["version"]) + '"',
                                "X-CSRF-Token": csrf,
                                "Idempotency-Key": str(uuid4()),
                                "X-Generation": g,
                            },
                        ).raise_for_status()

                    if stage == "reserved":
                        change("speed", {"speed": 4}, "PUT")
                        change("start", {})
                    else:
                        change("pause", {})
            if stage == "rolled_back":
                with closing(connect(path)) as db:
                    db.execute("""CREATE TRIGGER refuse_confirmation BEFORE INSERT ON core_audit_event
                        WHEN NEW.action='dt.feed.confirmed' BEGIN SELECT RAISE(ABORT,'induced audit failure'); END""")
            if stage != "reconnect":
                child = ctx.Process(target=sender, args=(home, url, token, yard, stage))
                child.start()
                child.join(90)
                if child.is_alive():
                    child.kill()
                    child.join()
                assert child.exitcode == 35, (stage, child.exitcode)
            else:
                with httpx.Client(
                    base_url=url, trust_env=False, timeout=45, headers={"Authorization": "Bearer " + token}
                ) as bot:
                    sign_in(bot, json.loads((home / "service-credentials.json").read_bytes()))
                    recovered = (
                        bot.get(prefix + "feed/batches/" + bid, headers={"X-Generation": g})
                        .raise_for_status()
                        .json()
                    )
                    assert recovered["state"] == "confirmed" and recovered["receipt"]["state"] == "paused"
        with closing(connect(path)) as db:
            (batch,) = db.execute("SELECT * FROM core_feed_batch WHERE exercise_id=?", (g,)).fetchall()
            bid = bid or batch["id"]
            assert bid == batch["id"] and batch["from_xt"] == initial[0]
            manifest = json.loads(batch["manifest_json"])
            current = tuple(
                db.execute("SELECT clock_xt,committed_seq FROM dt_exercise WHERE id=?", (g,)).fetchone()
            )
            assert (
                tuple(
                    db.execute(
                        "SELECT clock_xt,committed_seq FROM dt_exercise WHERE id=?", (north["generation"],)
                    ).fetchone()
                )
                == untouched
            )
            published = [
                r[0]
                for r in db.execute(
                    """SELECT s.code||'/'||r.external_ref FROM dt_report r
                         JOIN dt_source s ON s.id=r.source_id WHERE r.batch_id=? ORDER BY r.receipt_seq""",
                    (bid,),
                )
            ]
            if stage in ("reply_lost", "reconnect"):
                assert batch["state"] == "confirmed" and current[0] == batch["to_xt"]
                assert published == manifest["event_ids"] and len(published) == len(set(published))
                if stage == "reconnect":
                    assert current[1] == phases[-1]["committed_seq"]
            else:
                assert batch["state"] == "pending" and current == initial and published == []
                assert (
                    db.execute("SELECT count(*) FROM core_feed_part WHERE batch_id=?", (bid,)).fetchone()[0]
                    == 2 - missing
                )
            if stage == "rolled_back":
                db.execute("DROP TRIGGER refuse_confirmation")
            phases.append(
                dict(
                    stage=stage,
                    clock_xt=current[0],
                    committed_seq=current[1],
                    state=batch["state"],
                    missing_parts=missing,
                    published=len(published),
                )
            )
            print(stage, current, len(published), flush=True)
    return dict(
        data_origin="synthetic",
        generation=g,
        batch=bid,
        phases=phases,
        source_refs=published,
        other_generation_unchanged=True,
    )


if __name__ == "__main__":
    with TemporaryDirectory(prefix="aimi-interrupt-") as temp:
        result = exercise(Path(temp))
    target = ROOT / "artifacts" / "interrupt-rehearsal.json"
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(result, indent=2) + "\n", encoding="utf8", newline="\n")
