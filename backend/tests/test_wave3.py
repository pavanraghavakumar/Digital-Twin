"""Wave 3 HTTP workflows on real SQLite stores, clocks and verified packages."""

import json
import secrets
from contextlib import ExitStack, closing
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.core.admin.provision import seed
from aimi.core.db import connect
from aimi.dt.packages import seed_examples
from aimi.feed.__main__ import sign_in, transfer


class Demo:
    def __init__(self, stack, path):
        self.path = path
        self.north, self.yard = seed_examples(path)
        seed(path.parent)
        self.db = stack.enter_context(closing(connect(path)))
        self.db.execute("UPDATE core_user SET must_change_password=0 WHERE status='active'")
        self.stamp = 1798200000000
        self.token = secrets.token_urlsafe()
        self.app = create_app(path, feed_token=self.token, now=lambda: self.stamp)
        self.stack = stack
        self.people = json.loads((path.parent / "credentials.json").read_text())
        self.service = json.loads((path.parent / "service-credentials.json").read_text())
        self.http = self.client("demo-planner")
        self.bot = self.client("ingest")
        self.client_id = self.north["id"]

    def client(self, name=None):
        headers = {"Authorization": "Bearer " + self.token} if name == "ingest" else {}
        client = self.stack.enter_context(
            TestClient(self.app, base_url="http://127.0.0.1/api/v1/", headers=headers)
        )
        if name:
            credentials = (
                self.service if name == "ingest" else {"username": name, "password": self.people[name]}
            )
            client.headers["X-CSRF-Token"] = sign_in(client, credentials)
        return client

    def call(
        self,
        path="",
        payload=None,
        *,
        code=200,
        method=None,
        exercise=None,
        client=None,
        version=None,
        key=None,
    ):
        ex = exercise or self.north
        base = "dt/exercises/" + ex["id"]
        headers = {"X-Generation": ex["generation"], "Idempotency-Key": key or str(uuid4())}
        if version is not None:
            headers["If-Match"] = f'"{version}"'
        reply = (client or self.http).request(
            method or ("GET" if payload is None else "POST"), base + path, json=payload, headers=headers
        )
        assert reply.status_code == code, (path, reply.status_code, reply.text[:400])
        assert reply.headers["x-data-origin"] == "synthetic"
        if "text/event-stream" in reply.headers["content-type"]:
            return [json.loads(s[6:]) for s in reply.text.splitlines() if s.startswith("data: ")]
        assert reply.json()["data_origin"] == "synthetic"
        return reply.json()

    def run(self, exercise=None):
        ex = exercise or self.north
        return transfer(self.bot, self.bot.headers["X-CSRF-Token"], ex)


@pytest.fixture
def demo(tmp_path):
    with ExitStack() as stack:
        yield Demo(stack, tmp_path / "aimi.sqlite")


def test_operating_status_feed_and_snapshot(demo):
    ex = demo.call("/status")
    assert ex["clock_xt"].endswith("09:00:00.000Z") and ex["connectivity"] == "Isolated"
    assert ex["feed"]["state"] == "paused"
    assert len(demo.http.get("dt/exercises").json()["items"]) == 2
    admin = demo.client("admin")
    assert all("stale" not in item for item in admin.get("admin/exercises").json()["items"])
    demo.call("/status", code=404, client=admin)
    feed = demo.call("/feed/start", {}, version=1)
    assert feed["state"] == "running"
    receipt = demo.run()
    assert receipt["count"] == 1
    updated = demo.call()
    assert updated["clock_xt"].endswith("09:01:30.000Z")
    assert updated["feed"]["items_sent"] == 1 and updated["seq"] == receipt["seq"]
    events = demo.call(f"/stream?after={ex['seq']}&once=true")
    assert [e["topic"] for e in events] == ["dt.feed.start", "dt.feed.confirmed"]
    assert events[-1]["predecessor"] == events[0]["seq"]
    assert not demo.call(f"/stream?after={updated['seq']}&once=true")
    assert demo.call("/stream?after=999999&once=true")[0]["topic"] == "resync"
    assert demo.call("/stream?generation=other&once=true")[0]["topic"] == "resync"
    demo.stamp += 10000
    assert demo.call("/feed")["not_responding"]
    demo.call("/feed/pause", {}, version=updated["feed"]["version"])
    assert not demo.bot.get("dt/feed/assignments").json()["items"]


def test_scope_reset_preserves_prior_generation_and_replays(demo):
    demo.call("/feed/start", {}, version=1)
    demo.run()
    before = demo.call()
    other = demo.call(exercise=demo.yard)
    params = {"confirm": before["name"]}
    demo.call("/feed/reset", {"confirm": "wrong"}, code=422, version=before["version"])
    result = demo.call("/feed/reset", params, key="reset", version=before["version"])
    assert demo.call("/feed/reset", params, key="reset", version=before["version"]) == result
    demo.call("/feed/start", {}, code=409, version=1)
    new = demo.call(exercise=demo.north | {"generation": result["generations"][before["id"]]})
    assert new["generation"] != before["generation"] and new["clock_xt"].endswith("09:00:00.000Z")
    assert new["feed"]["state"] == "paused" and new["feed"]["batch_no"] == 0
    assert other == demo.call(exercise=demo.yard)
    assert (
        demo.db.execute("SELECT count(*) FROM dt_exercise WHERE scope_id=?", (before["id"],)).fetchone()[0]
        == 2
    )
    assert demo.db.execute(
        "SELECT verified_at FROM core_archive WHERE id=?", (result["rollback_id"],)
    ).fetchone()[0]


def test_yard_plans_are_bound_to_the_depot_register_only(demo):
    from test_decision_path import simulate

    demo.north = demo.yard
    preview = demo.call("/baselines/preview")
    assert preview["record_count"] == 1
    baseline = demo.call("/baselines", dict(name="Depot register 09:00", assumption_ids=[]))
    (objective,) = demo.call("/objectives")["items"]
    plans = demo.call("/options")["items"]
    assert {p["name"] for p in plans} == {"Single depot section", "Parallel depot sections"}
    runs = {
        p["name"]: simulate(
            demo,
            dict(
                baseline_id=baseline["id"],
                objective_id=objective["id"],
                option_version_id=p["head"]["id"],
                horizon_xt="2026-01-01T10:00:00Z",
            ),
        )
        for p in plans
    }
    serial = runs["Single depot section"]
    parallel = runs["Parallel depot sections"]
    assert not serial["objective_met"] and serial["completion_xt"].endswith("09:46:00.000Z")
    assert parallel["objective_met"] and parallel["completion_xt"].endswith("09:22:00.000Z")
    assert (serial["staff_min"], parallel["staff_min"]) == (46, 62)
    study = demo.call("/runs/" + serial["id"] + "/automatic-study")
    assert study["state"] == "ready"
    assert set(study["run_ids"]) == {serial["id"], parallel["id"]}


def test_yard_publication_and_authorized_file(demo):
    yard = demo.yard
    y = demo.call("/scenes/yard-scene", exercise=yard)
    assert len(y["actors"]) == 53
    demo.call("/scenes/yard-scene", code=404)
    demo.call("/scene-assets/1.1.0/yard-scene", code=404)
    demo.call("/scene-assets/1.0.0/yard-scene", exercise=yard, code=404)
    file = demo.http.get(f"dt/exercises/{yard['id']}/scene-assets/1.1.0/yard-scene")
    assert file.status_code == 200 and file.headers["x-content-sha256"]
    assert json.loads(file.content)["actors"] == y["actors"]
    demo.call("/feed/speed", {"speed": 4}, version=1, method="PUT", exercise=yard)
    demo.call("/feed/start", {}, version=2, exercise=yard)
    # 90 presentation seconds cover 45 exercise minutes. Shorten the last interval.
    receipts = [demo.run(yard) for _ in range(8)]
    assert sum(row["count"] for row in receipts) == 1836
    assert receipts[-1]["state"] == "paused" and receipts[-1]["clock_xt"].endswith("09:45:00.000Z")
    assert demo.call()["clock_xt"].endswith("09:00:00.000Z")
    assert not demo.db.execute("PRAGMA foreign_key_check").fetchall()


def test_north_hall_steps_1_to_4_through_http(demo):
    before = demo.call("/summary")
    assert before["total"] == 10
    assert before["counts"] == dict(known_available=7, known_limited=0, known_unavailable=2, unknown=1)
    assert before["freshness"] == dict(current=9, stale=0, unreported=1)
    demo.call("/feed/speed", {"speed": 4}, version=1, method="PUT")
    demo.call("/feed/start", {}, version=2)
    for _ in range(4):
        demo.run()
    shown = demo.call()
    assert shown["clock_xt"].endswith("09:24:00.000Z") and shown["feed"]["state"] == "paused"
    assert shown["stale"] == 1 and shown["unreported"] == 1
    (conflict,) = demo.call("/conflicts")["items"]
    assert len(conflict["evidence"]) == 2
    assert (
        demo.call("/feed/start", {}, version=shown["feed"]["version"], code=409)["code"]
        == "ASSUMPTION_REQUIRED"
    )
    assumed = demo.call(
        "/records/" + conflict["entity_id"] + "/assumptions",
        {
            "field_code": "availability",
            "value": "known_available",
            "conflict_id": conflict["id"],
            "reason": "The car park is closed but the hall is usable.",
        },
    )
    demo.call("/feed/start", {}, version=shown["feed"]["version"])
    assert demo.run()["state"] == "paused"
    at = demo.call()
    assert at["clock_xt"].endswith("09:30:00.000Z")
    assert (
        demo.call("/feed/start", {}, version=at["feed"]["version"], code=409)["code"] == "APPROVAL_REQUIRED"
    )
    for name, selected in (("Restricted", []), ("Readiness", [assumed["id"]])):
        result = demo.call("/baselines", {"name": name + " 09:30", "assumption_ids": selected})
        assert len(result["records"]) == 10 and len(result["gaps"]) == 3
        hall = next(row for row in result["records"] if row["exercise_ref"] == "TF-02")
        assert hall["reported_availability"] == "known_limited"
        assert hall["decision_availability"] == ("known_available" if selected else "known_limited")
    assert demo.call(exercise=demo.yard)["feed"]["batch_no"] == 0


def next_part(batch, n):
    from aimi.feed.__main__ import checksum

    m = batch["manifest"]
    span = slice((n - 1) * m["part_size"], n * m["part_size"])
    rows = m["reports"][span]
    return {
        **proof(batch),
        "batch_id": batch["id"],
        "part_no": n,
        "reports": rows,
        "checksum": checksum(rows),
        "event_ids": m["event_ids"][span],
    }


def proof(batch):
    return {k: batch[k] for k in ("attempt", "lease_token", "digest")}


def test_staging_restart_lease_incomplete_retry_and_shutdown(demo):
    yard = demo.yard

    def client(path, body=None, **kw):
        return demo.call(path, body, client=demo.bot, exercise=yard, **kw)

    demo.call("/feed/speed", {"speed": 4}, method="PUT", version=1, exercise=yard)
    demo.call("/feed/start", {}, version=2, exercise=yard)
    b = client("/feed/next", {}, key="reserve")
    prefix = "/feed/batches/" + b["id"]
    assert b["missing_parts"] == [1, 2]
    assert client("/feed/next", {}) == b
    first = next_part(b, 1)
    client("/reports", first | {"checksum": "0" * 64}, code=409)
    assert client("/reports", first, key="p1")["missing_parts"] == [2]
    assert client("/reports", first, key="p1")["missing_parts"] == [2]
    client("/reports", first | {"checksum": "0" * 64}, key="p1", code=409)
    assert client(prefix + "/confirm", proof(b), code=409)["code"] == "INCOMPLETE_BATCH"
    state = demo.call("/feed", exercise=yard)
    assert state["batch_no"] == state["items_sent"] == 0 and state["pending"]["missing_parts"] == [2]
    demo.call("/feed/speed", {"speed": 1}, method="PUT", version=state["version"], exercise=yard)
    paused = demo.call("/feed/pause", {}, version=state["version"] + 1, exercise=yard)
    assert paused["state"] == "pausing"
    demo.stamp += 31000
    client("/reports", next_part(b, 2), code=409)
    demo.bot = demo.client("ingest")
    renewed = client("/feed/next", {})
    assert renewed["id"] == b["id"] and renewed["missing_parts"] == [2]
    assert renewed["lease_token"] != b["lease_token"]
    client("/reports", next_part(renewed, 2))
    assert demo.call("/feed", exercise=yard)["state"] == "pausing"
    client(prefix + "/confirm", proof(b), code=409)
    original = client(prefix + "/confirm", proof(renewed), key="confirm")
    assert original == client(prefix + "/confirm", proof(renewed), key="confirm")
    assert original == client(prefix)["receipt"]
    assert original["count"] == 204 and original["state"] == "paused"
    assert demo.db.execute("SELECT count(*) FROM dt_report WHERE batch_id=?", (b["id"],)).fetchone()[0] == 204
    assert client("/feed/next", {}, key="reserve")["state"] == "confirmed"
    client("/feed/next", {}, code=409)
    assert demo.call("/feed", exercise=yard)["clock_xt"].endswith("09:06:00.000Z")


def test_publication_is_atomic_at_every_write_boundary(demo):
    demo.call("/feed/start", {}, version=1)
    b = demo.call("/feed/next", {}, client=demo.bot)
    demo.call("/reports", next_part(b, 1), client=demo.bot)
    g = demo.north["generation"]
    url = "/feed/batches/" + b["id"] + "/confirm"
    before = demo.call()
    for operation, table in (
        ("INSERT", "dt_report"),
        ("INSERT", "dt_receipt_order"),
        ("UPDATE", "dt_exercise"),
        ("UPDATE", "core_feed"),
        ("UPDATE", "core_feed_batch"),
        ("INSERT", "core_change_event"),
        ("INSERT", "core_feed_receipt"),
        ("INSERT", "core_audit_event"),
        ("INSERT", "core_idempotency"),
    ):
        demo.db.execute(f"""CREATE TRIGGER fault BEFORE {operation} ON {table}
                    BEGIN SELECT RAISE(ABORT,'injected publication failure'); END""")
        try:
            demo.call(url, proof(b), client=demo.bot, code=500)
        finally:
            demo.db.execute("DROP TRIGGER fault")
        assert demo.call() == before
        assert not demo.db.execute("SELECT 1 FROM dt_report WHERE batch_id=?", (b["id"],)).fetchone()
        assert not demo.db.execute("SELECT 1 FROM core_feed_receipt WHERE batch_id=?", (b["id"],)).fetchone()
        assert (
            demo.db.execute("SELECT state FROM core_feed_batch WHERE exercise_id=?", (g,)).fetchone()[0]
            == "pending"
        )
    assert demo.call(url, proof(b), client=demo.bot)["count"] == 1


def test_cancel_reissue_scope_and_close_while_pending(demo):
    demo.call("/feed/start", {}, version=1)
    old = demo.call("/feed/next", {}, client=demo.bot)
    url = "/feed/batches/" + old["id"]
    demo.call(url, client=demo.bot, exercise=demo.yard, code=404)
    body = proof(old) | {"reason": "Invalid source."}
    cancelled = demo.call(url + "/cancel", body, client=demo.bot)
    assert cancelled["state"] == "blocked"
    demo.call("/feed/start", {}, version=cancelled["version"])
    new = demo.call("/feed/next", {}, client=demo.bot)
    assert new["attempt"] == old["attempt"] + 1 and new["id"] != old["id"]
    assert new["from_xt"] == old["from_xt"] and new["to_xt"] == old["to_xt"]
    demo.call(url + "/confirm", proof(old), client=demo.bot, code=409)
    close = demo.call("/close", {}, version=1)
    assert close["status"] == "closed" and close["feed"]["pending_id"] == new["id"]
    demo.call("/reports", next_part(new, 1), client=demo.bot, code=409)
    assert not demo.bot.get("dt/feed/assignments").json()["items"]
    demo.call("/open", {}, version=close["version"])
    demo.call("/feed/start", {}, version=demo.call("/feed")["version"], code=409)
    assert demo.run()["state"] == "paused"


def test_global_reset_revalidates_every_target_and_revokes_sessions(demo):
    admin = demo.client("admin")
    initial = admin.get("admin/exercises").json()["items"]
    confirm = [{k: r[k] for k in ("id", "generation", "name", "version")} for r in initial]
    headers = {"Idempotency-Key": str(uuid4())}
    url = "admin/demo/reset"
    assert demo.http.post(url, headers=headers, json={"confirm": confirm}).status_code == 403
    assert admin.post(url, headers=headers, json={"confirm": confirm[1:]}).status_code == 409
    result = admin.post(url, headers=headers, json={"confirm": confirm})
    assert result.status_code == 200, result.text
    assert len(result.json()["generations"]) == 2
    for client in (admin, demo.http, demo.bot):
        assert client.get("auth/me").status_code == 401
    again = demo.client("admin").post(url, headers=headers, json={"confirm": confirm})
    assert again.json() == result.json()
    assert demo.db.execute("SELECT count(*) FROM dt_activation").fetchone()[0] == 4
    assert not demo.db.execute("PRAGMA foreign_key_check").fetchall()


def test_global_install_same_version_denied_and_orphan_cleanup(demo, tmp_path):
    import shutil

    from aimi.dt.packages import ROOT, build_package, collect_orphans, staged, unpack

    original = build_package(ROOT / "EX-NORTH-01")
    assert original == build_package(ROOT / "EX-NORTH-01")

    def upload(client, raw, expected=200, key=None, headers=None):
        answer = client.post(
            "dt/packages",
            content=raw,
            headers={
                "Content-Type": "application/zip",
                "Idempotency-Key": key or str(uuid4()),
                **(headers or {}),
            },
        )
        assert answer.status_code == expected, answer.text[:500]
        return answer.json()

    assert upload(demo.http, original, key="old-install")["duplicate"]
    source = tmp_path / "source"
    shutil.copytree(ROOT / "EX-NORTH-01", source)
    metadata = source / "exercise.json"
    data = json.loads(metadata.read_bytes())
    old = demo.call()
    data["name"] = "North Hall revised"
    metadata.write_text(json.dumps(data), encoding="utf8")
    revised = build_package(source)
    error = upload(demo.http, revised, 409)
    assert error["code"] == "PACKAGE_VERSION_CONFLICT" and error["errors"][0]["field"] == "exercise.json"
    assert demo.call() == old
    data["version"] = "1.0.2"
    metadata.write_text(json.dumps(data), encoding="utf8")
    upgrade = build_package(source)
    upload(demo.http, upgrade, 409)
    demo.call("/feed/start", {}, version=1)
    reserved = demo.call("/feed/next", {}, client=demo.bot)
    changed = upload(demo.http, upgrade, headers={"X-Generation": old["generation"]})
    assert (
        demo.db.execute("SELECT state FROM core_feed_batch WHERE id=?", (reserved["id"],)).fetchone()[0]
        == "cancelled"
    )
    assert upload(demo.http, original, 409, key="old-install")["code"] == "STALE_GENERATION"
    assert changed["id"] == old["id"] and changed["generation"] != old["generation"]
    assert upload(demo.http, upgrade)["duplicate"]
    demo.call(code=409)
    data["code"] = "RECOVERY-TEST"
    metadata.write_text(json.dumps(data), encoding="utf8")
    extra = build_package(source)
    upload(demo.http, extra, 403)
    demo.db.execute(
        """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
        SELECT ?,id,'DT_PLANNER',?,? FROM core_user WHERE username='admin'""",
        (str(uuid4()), old["id"], demo.stamp),
    )
    admin = demo.client("admin")
    accepted = upload(admin, extra, key="install")
    assert accepted == upload(admin, extra, key="install")
    upload(demo.http, extra, 404)
    assert accepted["status"] == "closed" and accepted["imported_count"] > 0
    assert len(demo.http.get("dt/exercises").json()["items"]) == 2
    assert demo.http.get("dt/exercises/" + accepted["id"]).status_code == 404
    assert admin.get("dt/exercises/" + accepted["id"]).status_code == 404
    broken = bytearray(extra)
    broken[:32] = b"!\x01" * 16
    upload(admin, bytes(broken), 422)
    assert (
        demo.db.execute(
            "SELECT count(*) FROM core_import_batch WHERE kind='dt_package' AND rejected_count>0"
        ).fetchone()[0]
        >= 2
    )
    rollback = unpack(revised)
    staged(demo.path, rollback)
    retired = demo.path.parent / "content" / rollback.identifier
    assert retired.is_dir()
    collect_orphans(demo.path)
    assert not retired.exists()
    assert (demo.path.parent / "content" / unpack(original).identifier).is_dir()
    assert demo.db.execute("SELECT count(*) FROM dt_exercise_scope").fetchone()[0] == 3


def test_zip_admission_rejects_aliases_links_unknown_types_and_oversized_declarations(tmp_path):
    import io
    import zipfile

    from aimi.core.http import Problem
    from aimi.dt.packages import ROOT, build_package, unpack

    source = build_package(ROOT / "EX-NORTH-01")
    for name, link in [
        ("../outside.json", False),
        ("/abs.json", False),
        ("a\\b.json", False),
        ("D:/file.json", False),
        ("h.exe", False),
        ("AREAS.JSON", False),
        ("bad.json", True),
        ("path./x.json", False),
    ]:
        buf = io.BytesIO(source)
        with zipfile.ZipFile(buf, "a") as archive:
            info = zipfile.ZipInfo(name)
            if link:
                info.external_attr = 0o120777 << 16
            archive.writestr(info, "[]")
        with pytest.raises(Problem):
            unpack(buf.getvalue())
    assert not (tmp_path / "outside.json").exists()


def test_tampered_scenario_blocks_one_feed_and_missing_scene_preserves_fallback(demo):
    demo.call("/feed/start", {}, version=1)
    demo.call("/feed/start", {}, version=1, exercise=demo.yard)

    def root(item):
        pid = demo.db.execute(
            "SELECT package_id FROM dt_exercise WHERE id=?", (item["generation"],)
        ).fetchone()[0]
        return demo.path.parent / "content" / pid

    pinned = root(demo.north) / "updates" / "001.json"
    raw = pinned.read_bytes()
    pinned.write_bytes(raw + b" ")
    assert demo.call("/feed/next", {}, client=demo.bot, code=409)["code"] == "SCENARIO_CHANGED"
    assert demo.call("/feed")["state"] == "blocked"
    assert demo.run(demo.yard)["batch_no"] == 1
    assert demo.call("/summary")["total"] == 10
    pinned.write_bytes(raw)
    demo.call("/feed/start", {}, version=demo.call("/feed")["version"])
    assert demo.run()["count"] == 1
    scene = root(demo.yard) / "scene.json"
    scene.write_bytes(b"{}")
    broken = demo.call("/scenes/yard-scene", exercise=demo.yard, code=503)
    assert broken["code"] == "ASSET_UNAVAILABLE" and str(scene.parent) not in str(broken)
    assert demo.call("/records", exercise=demo.yard)["total"] == 52
    demo.call("/close", {}, exercise=demo.yard, version=1)
    unavailable = demo.call("/open", {}, exercise=demo.yard, version=2, code=503)
    assert unavailable["errors"] == [{"field": "package_version", "message": "1.1.0"}]


def test_reset_space_failure_and_race_leave_no_partial_activation(demo, monkeypatch):
    from aimi.core.archives import service
    from aimi.core.archives.files import ArchiveError
    from aimi.core.recovery import recover_pending

    demo.call("/feed/start", {}, version=1)
    batch = demo.call("/feed/next", {}, client=demo.bot)
    demo.call("/reports", next_part(batch, 1), client=demo.bot)
    initial = demo.call()
    payload = {"confirm": initial["name"]}

    def full(*args):
        raise ArchiveError("Full", 507, "INSUFFICIENT_STORAGE")

    with monkeypatch.context() as m:
        m.setattr(service, "check_space", full)
        demo.call("/feed/reset", payload, key="repeat", version=1, code=507)
    assert demo.call() == initial
    assert recover_pending(demo.path) == 0
    capture = service.ArchiveStore.snapshot
    url = "/feed/batches/" + batch["id"] + "/confirm"

    def during_capture(store, *args):
        assert demo.call(url, proof(batch), client=demo.bot, code=503)["code"] == "DEMO_RESETTING"
        demo.call("/feed/start", {}, exercise=demo.yard, version=1)
        assert demo.run(demo.yard)["batch_no"] == 1
        return capture(store, *args)

    monkeypatch.setattr(service.ArchiveStore, "snapshot", during_capture)
    result = demo.call("/feed/reset", payload, key="repeat", version=1)
    assert result["generations"][initial["id"]] != initial["generation"]
    demo.call(url, proof(batch), client=demo.bot, code=409)
    assert (
        demo.db.execute("SELECT state FROM core_feed_batch WHERE id=?", (batch["id"],)).fetchone()[0]
        == "cancelled"
    )
    assert demo.call(exercise=demo.yard)["feed"]["batch_no"] == 1


def test_reconnect_expired_history_and_service_revocation(demo):
    before = demo.call()
    demo.call("/feed/start", {}, version=1)
    demo.call("/feed/start", {}, version=1, exercise=demo.yard)
    demo.run()
    events = demo.call(f"/stream?after={before['seq']}&once=true")
    assert len(events) == 2 and events[1]["predecessor"] == events[0]["seq"]
    demo.db.execute("UPDATE core_change_event SET occurred_at=0 WHERE seq=?", (events[0]["seq"],))
    assert demo.call(f"/stream?after={events[0]['seq']}&once=true")[0]["topic"] == "resync"
    reserved = demo.call("/feed/next", {}, client=demo.bot)
    demo.db.execute(
        "UPDATE core_role_assignment SET revoked_at=1,revoke_reason='Assignment ended' WHERE role_code='INGEST_SERVICE' AND scope_id=?",
        (before["id"],),
    )
    demo.call("/reports", next_part(reserved, 1), client=demo.bot, code=404)
    assert demo.run(demo.yard)["batch_no"] == 1
    demo.stamp += 10000
    revoked = demo.call("/feed")
    assert revoked["not_responding"] and "active assignment" in revoked["error"]
    assert demo.call("/feed", exercise=demo.yard)["error"] == "Feed not responding"
    viewer = demo.client("viewer")
    demo.call(client=viewer)
    viewer.post("auth/logout").raise_for_status()
    demo.call("/stream?once=true", client=viewer, code=401)


def test_lost_confirmation_reply_and_replay_clocks(demo, monkeypatch):
    import httpx

    start = demo.call("/status")
    demo.call("/feed/start", {}, version=1)
    post = demo.bot.post

    def lost_reply(url, **kwargs):
        response = post(url, **kwargs)
        if url.endswith("/confirm"):
            assert response.status_code == 200
            raise httpx.ReadTimeout("Reply lost after commit")
        return response

    monkeypatch.setattr(demo.bot, "post", lost_reply)
    one, two = demo.run(), demo.run()
    events = demo.call(f"/stream?after={start['seq']}&once=true")
    commits = [e for e in events if e["topic"] == "dt.feed.confirmed"]
    assert [e["clock_xt"] for e in commits] == [one["clock_xt"], two["clock_xt"]]
    assert one["clock_xt"].endswith("09:01:30.000Z") and two["clock_xt"].endswith("09:03:00.000Z")
    assert commits[0]["affected_ids"] and "summary" in commits[0]["changed_topics"]
    assert demo.db.execute("SELECT count(*) FROM core_feed_receipt").fetchone()[0] == 2
    assert demo.call("/feed")["batch_no"] == 2


def test_frozen_batch_shape_and_corrupt_manifest_quarantine(demo):
    demo.call("/feed/start", {}, version=1)
    b = demo.call("/feed/next", {}, client=demo.bot)
    for field in ("to_xt", "expected_count", "expected_parts"):
        demo.db.execute(f"UPDATE core_feed_batch SET {field}={field}+1 WHERE id=?", (b["id"],))
        reply = demo.call("/reports", next_part(b, 1), client=demo.bot, code=409)
        assert reply["code"] == "INVALID_MANIFEST"
        demo.db.execute(f"UPDATE core_feed_batch SET {field}={field}-1 WHERE id=?", (b["id"],))
    demo.db.execute(
        "UPDATE core_feed_batch SET manifest_json=json_set(manifest_json,'$.seed',-999) WHERE id=?",
        (b["id"],),
    )
    with pytest.raises(ValueError, match="reservation"):
        demo.run()
    state = demo.call("/feed")
    assert state["state"] == "blocked" and state["batch_no"] == 0 and state["pending_id"] is None
    assert (
        demo.db.execute("SELECT state FROM core_feed_batch WHERE id=?", (b["id"],)).fetchone()[0]
        == "cancelled"
    )
    demo.call("/feed/start", {}, version=state["version"])
    assert demo.run()["batch_no"] == 1


def test_restart_finishes_committed_reset_exactly_once(demo, monkeypatch):
    from aimi.core.recovery import recover_pending
    from aimi.dt.reset import ResetCapture

    def fail(*args):
        raise OSError("simulated interruption after commit")

    before = demo.call()
    args = {"key": "interrupted", "version": before["version"]}
    body = {"confirm": before["name"]}
    with monkeypatch.context() as patch:
        patch.setattr(ResetCapture, "finish", fail)
        demo.call("/feed/reset", body, code=503, **args)
    recover_pending(demo.path)
    result = demo.call("/feed/reset", body, **args)
    assert result["generations"][before["id"]] != before["generation"]
    assert (
        demo.db.execute("SELECT count(*) FROM dt_exercise WHERE scope_id=?", (before["id"],)).fetchone()[0]
        == 2
    )
    assert (
        demo.db.execute(
            "SELECT stage FROM core_recovery WHERE operation_id=?", (result["operation_id"],)
        ).fetchone()[0]
        == "complete"
    )


def test_validated_package_builder_and_confirmed_admin_cli(demo, monkeypatch, tmp_path):
    from aimi.cli import main
    from aimi.dt.packages import ROOT, build_package

    output = tmp_path / "north.aimiex"
    command = ["build-package", str(ROOT / "EX-NORTH-01"), str(output)]
    assert main(command) == 0
    with pytest.raises(SystemExit):
        main(command)
    assert output.read_bytes() == build_package(ROOT / "EX-NORTH-01")
    items = demo.client("admin").get("admin/exercises").json()["items"]
    command = ["demo", "reset", "--home", str(tmp_path), "--username", "admin"]
    monkeypatch.setattr("aimi.cli.packages.getpass", lambda _: demo.people["admin"])
    monkeypatch.setattr("builtins.input", lambda _: "wrong")
    with pytest.raises(SystemExit):
        main(command)
    assert demo.db.execute("SELECT count(*) FROM dt_exercise").fetchone()[0] == 2
    names = iter(row["name"] for row in items)
    monkeypatch.setattr("builtins.input", lambda _: next(names))
    assert main(command) == 0
    assert demo.db.execute("SELECT count(*) FROM dt_exercise").fetchone()[0] == 4


def test_manual_advance_cannot_silently_lose_scripted_reports(demo):
    start = demo.call()
    demo.call(
        "/clock",
        {"action": "advance", "to_xt": start["clock_xt"].replace("09:00", "09:03")},
        version=start["version"],
    )
    before = demo.call()
    result = demo.call("/feed/start", {}, version=before["feed"]["version"], code=409)
    assert result["code"] == "SCENARIO_GAP" and demo.call() == before


def test_historical_run_keeps_its_original_package_after_upgrade(demo, tmp_path):
    import shutil

    from aimi.dt.packages import ROOT, build_package

    before = demo.call()
    demo.call("/baselines", {"name": "Pinned original", "assumption_ids": []})
    # A downstream planning run is a fixture here. The baseline, import,
    # generation switch and historical catalogue reads use the live API.
    demo.db.execute(
        """INSERT INTO dt_run(
        id,exercise_id,baseline_id,objective_id,option_version_id,horizon_xt,package_id,
        inputs_json,conditions_json,resources_json,conditions_sha256,input_sha256,engine_version,requested_by,created_at)
        SELECT 'historical',e.id,b.id,o.id,v.id,e.clock_xt+1000,e.package_id,
          '{}','{}','{}','conditions','inputs','test',u.id,?
        FROM dt_exercise e JOIN dt_baseline b ON b.exercise_id=e.id
        JOIN dt_objective o ON o.exercise_id=e.id JOIN dt_option p ON p.exercise_id=e.id
        JOIN dt_option_version v ON v.option_id=p.id JOIN core_user u ON u.username='demo-planner'
        WHERE e.id=? LIMIT 1""",
        (demo.stamp, before["generation"]),
    )
    source = tmp_path / "upgrade"
    shutil.copytree(ROOT / "EX-NORTH-01", source)
    path = source / "exercise.json"
    config = json.loads(path.read_bytes())
    config["version"] = "1.2.0"
    path.write_text(json.dumps(config), encoding="utf8")
    response = demo.http.post(
        "dt/packages",
        content=build_package(source),
        headers={
            "Content-Type": "application/zip",
            "Idempotency-Key": "upgrade",
            "X-Generation": before["generation"],
        },
    )
    assert response.status_code == 200, response.text
    active = response.json()
    assert demo.call("/scenes", exercise=active)["package_version"] == "1.2.0"
    historic = demo.call("/scenes?run_id=historical", exercise=active)
    assert historic["package_version"] == before["package_version"] and historic["fallback"]
    demo.call("/scenes?run_id=historical", exercise=demo.yard, code=404)


@pytest.mark.parametrize("speed", [1, 2, 4])
def test_dr02_t3_full_windows_delayed_receipt_and_short_stop(demo, tmp_path, speed):
    """A clock-only scenario checks timing without simulating an approved decision."""
    import shutil
    from datetime import datetime

    from aimi.dt.packages import ROOT, build_package

    source = tmp_path / "clock-trial"
    shutil.copytree(ROOT / "EX-NORTH-01", source)
    metadata = source / "exercise.json"
    ex = json.loads(metadata.read_bytes())
    ex.update(code="INTERVAL-TRIAL", name="Interval timing", pause_points=["2026-12-25T09:49:00Z"])
    metadata.write_text(json.dumps(ex), encoding="utf8")
    script = source / "updates/001.json"
    update = json.loads(script.read_bytes())
    event = update["reports"][0]
    event.update(
        external_ref="delayed-fix", observed_xt="2026-12-25T09:26:00Z", received_xt="2026-12-25T09:40:00Z"
    )
    update["reports"] = [event]
    script.write_text(json.dumps(update), encoding="utf8")
    response = demo.client("admin").post(
        "dt/packages",
        content=build_package(source),
        headers={"Content-Type": "application/zip", "Idempotency-Key": "clock-trial"},
    )
    assert response.status_code == 200, response.text
    trial = response.json()
    demo.db.execute(
        """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
        SELECT lower(hex(randomblob(16))),user_id,role_code,?,? FROM core_role_assignment
        WHERE scope_id=? AND role_code IN ('DT_PLANNER','INGEST_SERVICE') AND revoked_at IS NULL""",
        (trial["id"], demo.stamp, demo.north["id"]),
    )
    opened = demo.call("/open", {}, exercise=trial, version=trial["version"])
    demo.call(
        "/clock",
        {"action": "advance", "to_xt": "2026-12-25T09:34:30Z"},
        exercise=trial,
        version=opened["version"],
    )
    f = demo.call("/feed", exercise=trial)
    f = demo.call("/feed/speed", {"speed": speed}, exercise=trial, method="PUT", version=f["version"])
    demo.call("/feed/start", {}, exercise=trial, version=f["version"])
    elapsed = 0
    while elapsed < 870:
        receipt = demo.run(trial)
        elapsed = min(870, elapsed + 90 * speed)
        t = datetime.fromisoformat(receipt["clock_xt"])
        assert (t.hour, t.minute, t.second) == (9, (2070 + elapsed) // 60, (2070 + elapsed) % 60)
        assert receipt["state"] == ("paused" if elapsed == 870 else "running")
        assert receipt["count"] == int(elapsed == 360)
    ((observed, received),) = demo.db.execute(
        """SELECT observed_xt,received_xt FROM dt_report
        WHERE exercise_id=? AND external_ref='delayed-fix'""",
        (trial["generation"],),
    ).fetchall()
    assert observed == int(datetime.fromisoformat(event["observed_xt"]).timestamp() * 1000)
    assert received == int(datetime.fromisoformat(event["received_xt"]).timestamp() * 1000)
    assert demo.call("/feed", exercise=trial)["items_sent"] == 1
    assert demo.call("/feed")["batch_no"] == 0


def test_legacy_markers_require_origin_and_new_domains_require_inventories(demo, tmp_path):
    import shutil

    from aimi.core.http import Problem
    from aimi.dt.packages import ROOT, build_package, unpack

    folder = tmp_path / "legacy"
    shutil.copytree(ROOT / "EX-NORTH-01", folder)
    metadata = folder / "exercise.json"
    ex = json.loads(metadata.read_bytes())
    # A marker-only legacy package must not satisfy current 3D admission.
    ex["code"] = "EX-AIR-01"
    metadata.write_text(json.dumps(ex), encoding="utf8")
    with pytest.raises(Problem):
        unpack(build_package(folder))
    legacy = build_package(folder, format_version="2.3")
    response = demo.client("admin").post(
        "dt/packages",
        content=legacy,
        headers={"Content-Type": "application/zip", "Idempotency-Key": "legacy-markers"},
    )
    assert response.status_code == 200, response.text
    item = response.json()
    demo.db.execute(
        """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
        SELECT ?,id,'DT_PLANNER',?,? FROM core_user WHERE username='demo-planner'""",
        (str(uuid4()), item["id"], demo.stamp),
    )
    demo.call("/open", {}, version=item["version"], exercise=item)
    catalogue = demo.call("/scenes", exercise=item)
    assert catalogue["items"] == [] and "markers" in catalogue["fallback"]
    assert len(demo.call("/records", exercise=item)["items"]) == 10
    areas_file = folder / "areas.json"
    areas = json.loads(areas_file.read_bytes())
    areas[0]["terrain_file"] = "reports.json"
    areas_file.write_text(json.dumps(areas), encoding="utf8")
    with pytest.raises(Problem):
        unpack(build_package(folder, format_version="2.3"))
    shutil.copyfile(ROOT / "EX-NORTH-01" / "areas.json", areas_file)
    del ex["data_origin"]
    metadata.write_text(json.dumps(ex), encoding="utf8")
    with pytest.raises(Problem):
        unpack(build_package(folder, format_version="2.3"))
    assert catalogue == demo.call("/scenes", exercise=item)


def test_speed_rejects_coercion_without_changing_version_or_next_interval(demo):
    before = demo.call("/feed")
    for value in [True, False, "1", 1.0, 2.0, 0, 3, -1, None]:
        demo.call("/feed/speed", {"speed": value}, method="PUT", version=before["version"], code=422)
        assert demo.call("/feed") == before
    assert demo.call("/feed/speed", {"speed": 2}, method="PUT", version=before["version"])["speed"] == 2


def test_package_file_lengths_must_be_integers():
    import io
    import zipfile

    from aimi.core.http import Problem
    from aimi.dt.packages import ROOT, build_package, unpack

    with zipfile.ZipFile(io.BytesIO(build_package(ROOT / "EX-NORTH-01"))) as z:
        files = {key: z.read(key) for key in z.namelist()}
    manifest = json.loads(files["manifest.json"])
    count = manifest["files"]["areas.json"]["bytes"]
    manifest["files"]["areas.json"]["bytes"] = float(count)
    files["manifest.json"] = json.dumps(manifest).encode()
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    with pytest.raises(Problem):
        unpack(output.getvalue())
