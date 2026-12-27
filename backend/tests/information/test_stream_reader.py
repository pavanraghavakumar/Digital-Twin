"""Delivery boundaries, deadline scheduling and interrupted SSE responses."""

import asyncio
import json
from contextlib import aclosing, closing
from threading import BoundedSemaphore, current_thread

import pytest
from starlette.requests import ClientDisconnect, Request

from aimi.core.db import connect
from aimi.dt.information import storage, stream
from tests.information.test_information import call, receipt, register, submit
from tests.test_wave3 import demo as demo


def test_replay_requires_the_complete_committed_tail_and_original_predecessor(demo, monkeypatch):
    source = register(demo, "REPLAY")
    after = source["seq"]
    first, middle, last = [submit(demo, receipt(demo, source, str(i), key=f"ROW-{i}")) for i in range(3)]
    generation = demo.north["generation"]
    url = f"/stream?once=true&generation={generation}&after={after}"

    def resync_only():
        (event,) = call(demo, url)
        assert event["topic"] == "resync"
        assert (event["predecessor"], event["seq"]) == (after, last["seq"])
        assert "record_ids" not in event and "snapshot" not in event

    with monkeypatch.context() as patch:
        patch.setattr(stream, "WINDOW", 2)
        resync_only()
    path = f"dt/exercises/{demo.north['id']}/information{url}"
    reply = demo.http.get(path, headers={"Last-Event-ID": str(first["seq"])})
    assert reply.status_code == 200
    assert reply.text.splitlines()[::3] == [f"id: {row['seq']}" for row in (middle, last)]
    for value in ("-1", str(2**63), "3.0"):
        assert demo.http.get(path, headers={"Last-Event-ID": value}).status_code == 422
    with storage.opened(demo.path) as journal:
        journal.execute(
            "UPDATE info_change SET predecessor=0 WHERE generation=? AND seq=?", (generation, middle["seq"])
        )
        resync_only()
        journal.execute(
            "UPDATE info_change SET predecessor=? WHERE generation=? AND seq=?",
            (first["seq"], generation, middle["seq"]),
        )
        journal.execute("DELETE FROM info_change WHERE generation=? AND seq=?", (generation, last["seq"]))
        resync_only()


def test_ordered_burst_and_exact_freshness_without_a_second_commit(demo, monkeypatch):
    source = register(demo, "CLOCK")
    update = submit(demo, receipt(demo, source, "id"))
    demo.stamp += 119981  # Expiry is one millisecond after the two-minute reporting interval.
    waits = []

    async def wake(version, timeout):
        waits.append(timeout)
        if len(waits) == 1:
            return True  # A notification for an unrelated scope leaves this head intact.
        demo.stamp += 20
        return False

    monkeypatch.setattr(stream, "next_change", wake)
    assert stream._wait_seconds(None, 0) == stream._wait_seconds(90000, 0) == 0.75
    assert stream._wait_seconds(10, 12) == 0

    async def receive():
        return {"type": "http.request"}

    async def read():
        session = demo.http.cookies["aimi_session"]
        request = Request(
            dict(
                type="http",
                app=demo.app,
                method="GET",
                path="/information/stream",
                query_string=b"",
                headers=[(b"cookie", f"aimi_session={session}".encode())],
            ),
            receive,
        )
        request.state.correlation_id = "test-clock"
        response = stream.stream(request, demo.north["id"], demo.north["generation"], after=0)
        async with aclosing(response.body_iterator) as reader:
            first = (await anext(reader)).decode().splitlines()
            assert first[::3] == [f"id: {r['seq']}" for r in (source, update)]
            registrations, reports = [json.loads(line[6:]) for line in first[1::3]]
            assert registrations["predecessor"] == 0
            assert reports["predecessor"] == registrations["seq"]
            assert reports["snapshot"]["stale"] == 0
            assert await anext(reader) == ": heartbeat\n\n"
            expiry = json.loads((await anext(reader)).decode().splitlines()[1][6:])
            assert expiry["seq"] == expiry["predecessor"] == reports["seq"]
            assert expiry["topic"] == "freshness" and expiry["snapshot"]["stale"] == 1
            assert expiry["snapshot"]["next_transition_at"] is None
            assert waits == [0.02, 0.02]

    asyncio.run(read())


def test_recheck_after_worker_encoding_and_busy_response_keep_authority(demo, monkeypatch):
    source = register(demo, "ACCESS")
    submit(demo, receipt(demo, source, "example"))
    endpoint = f"/stream?once=true&generation={demo.north['generation']}"
    slots = BoundedSemaphore(1)
    monkeypatch.setattr(stream, "SLOTS", slots)
    with slots:
        response = demo.http.get(f"dt/exercises/{demo.north['id']}/information{endpoint}")
        assert response.status_code == 429 and response.headers["Retry-After"] == "1"
        assert response.json()["code"] == "INFORMATION_BUSY"
        call(demo, endpoint, client=demo.bot, status=403)

    encode = stream._frames

    def revoke(events):
        assert current_thread().name.startswith("information-read")
        result = encode(events)
        assert result.count(b"\n\n") == 2
        with closing(connect(demo.path)) as identity:
            actor = identity.execute("SELECT id FROM core_user WHERE username='demo-planner'").fetchone()[0]
            assert identity.execute(
                """UPDATE core_role_assignment SET revoked_at=?,revoked_by=?,revoke_reason=?
                WHERE user_id=? AND scope_id=? AND revoked_at IS NULL""",
                (demo.stamp, actor, "Assignment ended", actor, demo.north["id"]),
            ).rowcount
            identity.commit()
        return result

    monkeypatch.setattr(stream, "_frames", revoke)
    assert call(demo, endpoint) == [{"topic": "revoked", "data_origin": "operational"}]
    assert slots.acquire(blocking=False)
    slots.release()


@pytest.mark.parametrize("stage", ["http.response.start", "http.response.body"])
def test_failed_send_releases_capacity_and_closes_started_reader(monkeypatch, stage):
    slots = BoundedSemaphore(1)
    monkeypatch.setattr(stream, "SLOTS", slots)
    lifecycle = []

    async def frames():
        lifecycle.append("opened")
        try:
            yield b": heartbeat\n\n"
        finally:
            lifecycle.append("closed")

    async def send(message):
        assert not slots.acquire(blocking=False)
        if message["type"] == stage:
            raise OSError("client gone")

    async def run():
        scope = {"type": "http", "asgi": {"spec_version": "2.4"}}
        with pytest.raises(ClientDisconnect):
            await stream.SubscriptionResponse(frames())(scope, None, send)

    asyncio.run(run())
    assert lifecycle == ([] if stage == "http.response.start" else ["opened", "closed"])
    assert slots.acquire(blocking=False)
    slots.release()
