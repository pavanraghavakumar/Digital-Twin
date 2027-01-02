"""A real saved creator exercise, a test clock and a disposable feed worker."""

from datetime import datetime
from uuid import uuid4

from test_admin_support import NOW, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_creator_routes import call, prepare

from aimi.core.permissions import SERVICE_ID
from aimi.dt.feed import make_manifest, state
from aimi.feed.__main__ import transfer


def millis(text):
    return round(datetime.fromisoformat(text).timestamp() * 1000)


def test_creator_directory_and_clock(runtime, monkeypatch):
    client, db, _, other_generation = runtime
    db.execute(
        "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES(?,'EX-B',7)",
        (other_generation,),
    )
    now = NOW + 12_000
    service_key = str(uuid4())
    monkeypatch.setattr(client.app.state, "feed_token", service_key)
    monkeypatch.setattr(client.app.state, "now", lambda: now)
    body, _ = prepare(client, db)
    preview_at = now
    now += 4_000
    saved = call(client, "save", body)
    g = saved["generation"]
    assert state(db, g)["start_xt"] == preview_at
    token(db, "author", "planner-calendar")
    token(db, SERVICE_ID, "service-calendar")
    for path in ("/api/v1/admin/exercises", "/api/v1/dt/exercises"):
        if path.endswith("/dt/exercises"):
            client.cookies.set("aimi_session", "planner-calendar")
        page = client.get(path, params={"limit": 1}).json()
        assert page["items"][0]["id"] == saved["id"]
        assert page["items"][0]["feed"]["calendar_offset_ms"] == 0
        second = client.get(path, params={"cursor": page["next_cursor"]}).json()["items"]
        assert len(second) == page["total"] - 1
        assert all(x["id"] != saved["id"] and x["feed"]["calendar_offset_ms"] is None for x in second)

    base = "/api/v1/dt/exercises/" + saved["id"] + "/feed"
    client.headers.update({"X-Generation": g})

    def control(command):
        headers = {"Idempotency-Key": str(uuid4()), "If-Match": f'"{state(db, g)["version"]}"'}
        result = client.post(base + "/" + command, json={}, headers=headers)
        assert result.status_code == 200, result.text
        return result.json()

    now += 5_000
    started = control("start")
    assert millis(started["clock_xt"]) + started["calendar_offset_ms"] == now
    assert millis(started["next_pause_xt"]) - preview_at == 300_000
    initial = dict(state(db, g))
    for speed in (1, 2, 4):
        batch = make_manifest(db, initial | {"speed": speed}, g, "test", now + 3_000)
        assert batch["to_xt"] - batch["from_xt"] == speed * 3_000
    delayed = make_manifest(db, initial, g, "test", now + 60_000)
    assert delayed["to_xt"] - delayed["from_xt"] == initial["interval_ms"]
    close = initial | {"clock_xt": preview_at + 298_000}
    clipped = make_manifest(db, close, g, "test", now + 3_000)
    assert clipped["pause"] and clipped["to_xt"] == preview_at + 300_000

    def tick():
        client.cookies.set("aimi_session", "service-calendar")
        client.headers["Authorization"] = "Bearer " + service_key
        client.base_url = "http://127.0.0.1/api/v1/"
        try:
            transfer(client, "csrf", saved)
        finally:
            del client.headers["Authorization"]
            client.base_url = "http://127.0.0.1/"
            client.cookies.set("aimi_session", "planner-calendar")

    now += 3_000
    tick()
    now += 3_000
    tick()
    paused = control("pause")
    now += 30_000
    resumed = control("start")
    assert millis(resumed["clock_xt"]) == millis(paused["clock_xt"]) == preview_at + 6_000
    assert resumed["calendar_offset_ms"] == started["calendar_offset_ms"]
    now += 3_000
    tick()
    assert state(db, g)["clock_xt"] == preview_at + 9_000
    # Advance both story pauses through real service requests with a controlled
    # wall clock. Allow the disposable test sessions to outlive both pauses.
    db.execute("UPDATE core_session SET expires_at=?", (NOW + 600_000,))
    headers = {"Idempotency-Key": str(uuid4()), "If-Match": f'"{state(db, g)["version"]}"'}
    response = client.put(base + "/speed", json={"speed": 4}, headers=headers)
    assert response.status_code == 200, response.text
    for expected in (300_000, 600_000):
        if expected == 600_000:
            now += 31_000
            control("start")
        before = now
        for _ in range(25):
            now += 3_000
            tick()
        current = client.get(base).json()
        assert now - before == 75_000
        assert current["state"] == "paused"
        assert current["calendar_offset_ms"] == started["calendar_offset_ms"]
        assert millis(current["clock_xt"]) - preview_at == expected
        assert current["items_sent"] > 0
    assert not db.execute("PRAGMA foreign_key_check").fetchall()
