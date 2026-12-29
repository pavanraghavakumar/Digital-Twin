"""R4 checks on fresh disposable stores. All HTTP calls remain inside the ASGI test client."""

import errno
import shutil
import socket
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
from test_archives import store as store
from test_wave3 import demo as demo
from test_wave45_recovery import signature

from aimi.core.archives.files import InsufficientStorage, digest
from aimi.core.archives.service import active
from aimi.core.db import Conflict, connect, immediate, initialize
from aimi.core.recovery import recover_pending
from aimi.core.recovery.activation import restore
from aimi.worker import claim, enqueue, finish


@pytest.fixture(autouse=True)
def local_only(monkeypatch):
    """Windows asyncio builds its event-loop wakeup pipe with a loopback socket pair."""
    connect = socket.socket.connect

    def deny(*args, **kwargs):
        pytest.fail("The R4 API exercise attempted external access or name resolution.")

    def guarded(sock, address):
        if not isinstance(address, tuple) or address[0] not in ("127.0.0.1", "::1"):
            deny()
        return connect(sock, address)

    monkeypatch.setattr(socket.socket, "connect", guarded)
    monkeypatch.setattr(socket.socket, "connect_ex", deny)
    monkeypatch.setattr(socket, "getaddrinfo", deny)
    monkeypatch.setattr(socket, "create_connection", deny)


def reset(demo, all_scopes, admin):
    if all_scopes:
        rows = admin.get("admin/exercises").json()["items"]
        confirm = [{k: r[k] for k in ("id", "generation", "name", "version")} for r in rows]
        response = admin.post(
            "admin/demo/reset", headers={"Idempotency-Key": str(uuid4())}, json={"confirm": confirm}
        )
        assert response.status_code == 200, response.text
        return response.json()
    current = demo.call()
    return demo.call("/feed/reset", {"confirm": current["name"]}, version=current["version"])


@pytest.mark.parametrize("all_scopes", [False, True], ids=["scope", "global"])
def test_reset_then_real_restore_rejects_the_original_worker(demo, all_scopes):
    scope, old = demo.north["id"], demo.north["generation"]
    yard = demo.yard["id"]
    before = active(demo.db)
    admin = demo.client("admin")
    demo.call("/feed/start", {}, version=1)
    demo.run()
    demo.call("/feed/pause", {}, version=demo.call("/feed")["version"])
    assert demo.call()["clock_xt"].endswith("09:01:30.000Z")
    immediate(
        demo.db,
        lambda db: enqueue(
            db, kind="probe", key="r4", payload={"values": [2, 3]}, generation=old, now=demo.stamp
        ),
    )
    leased = claim(demo.db, now=lambda: demo.stamp)
    assert leased and leased.generation == old
    expected = signature(demo.db, scope, old)
    result = reset(demo, all_scopes, admin)
    after_reset = active(demo.db)
    assert after_reset[scope] != old and (after_reset[yard] != before[yard]) == all_scopes
    if all_scopes:
        assert admin.get("auth/me").status_code == 401
        admin = demo.client("admin")
        demo.http = demo.client("demo-planner")
    else:
        assert demo.call(exercise=demo.yard)["generation"] == before[yard]
    fresh = demo.call(exercise=demo.north | {"generation": after_reset[scope]})
    assert fresh["clock_xt"].endswith("09:00:00.000Z")
    assert fresh["feed"]["state"] == "paused" and fresh["feed"]["items_sent"] == 0
    with pytest.raises(Conflict, match="STALE_GENERATION"):
        finish(demo.db, leased, 5, now=lambda: demo.stamp + 1)

    url = "admin/archives/" + result["rollback_id"] + "/restore"
    view = admin.post(url, json={}).json()
    assert view["current_generations"] == result["generations"]
    request = {"confirm": True, "operation_id": str(uuid4()), "expected_generations": result["generations"]}
    reply = admin.post(url, json=request)
    assert reply.status_code == 200, reply.text
    restored = reply.json()["generations"]
    assert restored[scope] not in (old, after_reset[scope])
    assert admin.post(url, json=request).json() == reply.json()
    assert recover_pending(demo.path) == 0
    with closing(initialize(demo.path, create=False)) as db:
        assert active(db) == after_reset | restored
        assert signature(db, scope, restored[scope]) == expected
        with pytest.raises(Conflict, match="STALE_GENERATION"):
            finish(db, leased, 5, now=lambda: demo.stamp + 2)
        replacement = claim(db, now=lambda: demo.stamp + 2)
        assert replacement.generation == restored[scope]
        assert replacement.token != leased.token and replacement.id != leased.id
        assert finish(db, replacement, 5, now=lambda: demo.stamp + 3) == "succeeded"
        assert claim(db, now=lambda: demo.stamp + 4) is None
        successes = db.execute("SELECT object_id FROM core_audit_event WHERE action='worker.succeeded'")
        assert [row[0] for row in successes] == [replacement.id]
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    resumed = demo.call(exercise=demo.north | {"generation": restored[scope]})
    assert resumed["clock_xt"].endswith("09:01:30.000Z") and resumed["feed"]["items_sent"] == 1


def test_restore_previews_live_rollback_cost_and_reports_storage_before_reservation(demo, monkeypatch):
    admin = demo.client("admin")
    scope = demo.north["id"]
    route = "admin/archives"
    reply = admin.post(route, json={"scope_id": scope})
    assert reply.status_code == 201
    url = route + "/" + reply.json()["id"] + "/restore"
    view = admin.post(url, json={}).json()
    required = view["required_bytes"]
    size = (
        demo.db.execute("PRAGMA page_size").fetchone()[0] * demo.db.execute("PRAGMA page_count").fetchone()[0]
    )
    assert required >= 3 * size
    request = {
        "confirm": True,
        "operation_id": str(uuid4()),
        "expected_generations": view["current_generations"],
    }
    with monkeypatch.context() as m:
        m.setattr(shutil, "disk_usage", lambda p: shutil._ntuple_diskusage(required, 1, required - 1))
        response = admin.post(url, json=request)
        assert response.status_code == 507 and response.json()["code"] == "INSUFFICIENT_STORAGE"
        assert str(required) in response.json()["errors"][0]["message"]
        assert active(demo.db)[scope] == demo.north["generation"]
        assert not demo.db.execute(
            "SELECT 1 FROM core_recovery WHERE operation_id=?", (request["operation_id"],)
        ).fetchone()
        m.setattr(shutil, "disk_usage", lambda p: shutil._ntuple_diskusage(required, required, 0))
        current = demo.call()
        reset_error = demo.call(
            "/feed/reset", {"confirm": current["name"]}, version=current["version"], code=507
        )
        assert "bytes" in reset_error["errors"][0]["message"]
    assert admin.post(url, json=request).status_code == 200


@pytest.mark.parametrize("failure", ["copy", "sqlite"])
def test_full_disk_during_safety_copy_cannot_rotate_good_snapshots(store, monkeypatch, failure):
    retained = [store.create("scope")["id"] for _ in range(5)]
    before = {f.name for f in store.blobs.root.iterdir()}

    def no_room(*args, **kwargs):
        if failure == "copy":
            raise OSError(errno.ENOSPC, "simulated storage pressure after preflight")
        exc = sqlite3.OperationalError("simulated full database during online backup")
        exc.sqlite_errorcode = sqlite3.SQLITE_FULL
        raise exc

    operation = str(uuid4())
    with monkeypatch.context() as m:
        if failure == "copy":
            m.setattr(shutil, "copyfile", no_room)
        else:
            m.setattr("aimi.core.archives.service.online_backup", no_room)
        with pytest.raises(InsufficientStorage, match=r"[1-9]\d* bytes") as caught:
            restore(store, retained[-1], operation, {"scope": "gen"})
        assert caught.value.status == 507
    assert recover_pending(store.path) == 0
    assert {f.name for f in store.blobs.root.iterdir()} == before
    assert {r["id"] for r in store.list()["items"]} == set(retained)
    with closing(connect(store.path)) as db:
        assert active(db) == {"scope": "gen"}
        assert (
            db.execute("SELECT stage FROM core_recovery WHERE operation_id=?", (operation,)).fetchone()[0]
            == "discarded"
        )
    assert store.verify(retained[0])["verified_at"]
    result = restore(store, retained[-1], str(uuid4()), {"scope": "gen"})
    assert result["generations"]["scope"] != "gen"
    assert {r["id"] for r in store.list()["items"]} == {*retained[1:], result["rollback_id"]}


def test_later_rotation_reclaims_retired_blob_after_transient_cleanup_error(store, monkeypatch):
    first = store.create("scope")["id"]
    with closing(connect(store.path)) as db:
        _, _, oldest = store.inspect(db, first)
    shared = store.blobs.blob(digest(store.content / "pkg/model.glb"))
    for _ in range(4):
        store.create("scope")
    unlink = Path.unlink
    prevented = []

    def busy(path, *args, **kwargs):
        if path == oldest:
            prevented.append(path)
            raise PermissionError("Transient sharing violation")
        return unlink(path, *args, **kwargs)

    with monkeypatch.context() as m:
        m.setattr(Path, "unlink", busy)
        newly_verified = store.create("scope")["id"]
    assert prevented == [oldest] and oldest.exists()
    assert first not in {row["id"] for row in store.list()["items"]}
    store.create("scope")
    assert not oldest.exists()
    assert store.list()["total"] == 5
    assert shared.exists() and store.verify(newly_verified)["verified_at"]
