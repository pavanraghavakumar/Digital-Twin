"""R4 rehearsals with local-only archives, replacement generations and genuine restarts."""

import json
import socket
import time
from contextlib import closing
from uuid import uuid4

import pytest
from test_archives import store as store
from test_legacy import legacy as legacy

from aimi.core.archives.files import ArchiveError, digest
from aimi.core.archives.service import ArchiveStore, active
from aimi.core.db import connect, initialize
from aimi.core.recovery import recover_pending
from aimi.core.recovery.activation import restore
from aimi.core.recovery.generations import replay
from aimi.core.recovery.legacy import migrate
from aimi.dt.picture.common import clock_now


@pytest.fixture(autouse=True)
def disconnected(monkeypatch):
    def unavailable(*args, **kwargs):
        pytest.fail("Offline exercise attempted an external connection or DNS lookup.")

    monkeypatch.setattr(socket.socket, "connect", unavailable)
    monkeypatch.setattr(socket, "getaddrinfo", unavailable)
    monkeypatch.setattr(socket, "create_connection", unavailable)


def test_restore_running_clock_excludes_archive_downtime(store, monkeypatch):
    stamp = 20_000
    monkeypatch.setattr(time, "time_ns", lambda: stamp * 1_000_000)
    with closing(connect(store.path)) as db:
        db.execute("UPDATE dt_exercise SET clock_state='running',clock_anchor_at=10000 WHERE id='gen'")
        frozen = clock_now(db, "gen", stamp)
        assert frozen == 15_000
    selected = store.create("scope")["id"]
    stamp += 10_000_000
    g = restore(store, selected, str(uuid4()), {"scope": "gen"})["generations"]["scope"]
    with closing(initialize(store.path)) as db:
        assert clock_now(db, g, stamp) == frozen
        assert clock_now(db, g, stamp + 10_000) == frozen + 10_000


@pytest.mark.parametrize("pending", ["pausing", "awaiting_confirmation"])
def test_cancelled_feed_reservation_also_releases_exercise_clock(store, pending):
    with closing(connect(store.path)) as db:
        db.execute("UPDATE dt_exercise SET clock_state='feed' WHERE id='gen'")
        db.execute("UPDATE core_feed SET state=? WHERE exercise_id='gen'", (pending,))
        db.execute("""INSERT INTO core_feed_batch(id,exercise_id,batch_no,attempt,from_xt,to_xt,lease_owner,
             lease_token,lease_until_at,expected_parts,expected_count,manifest_json,digest,state)
             VALUES ('pending','gen',2,1,5000,8000,'owner','retired',20000,2,2,'{}','same','pending')""")
        db.execute("INSERT INTO core_feed_part VALUES('pending',1,'unconfirmed','[]',1000)")
    selected = store.create("scope")["id"]
    g = restore(store, selected, str(uuid4()), {"scope": "gen"})["generations"]["scope"]
    with closing(initialize(store.path)) as db:
        status = db.execute(
            """SELECT e.clock_xt,e.clock_state,f.state,f.batch_no,f.items_sent
                  FROM dt_exercise e JOIN core_feed f ON f.exercise_id=e.id WHERE e.id=?""",
            (g,),
        ).fetchone()
        assert tuple(status) == (5000, "paused", "paused", 1, 1)
        assert [
            tuple(r)
            for r in db.execute(
                """SELECT b.state,r.confirmed_xt FROM core_feed_batch b
                      LEFT JOIN core_feed_receipt r ON r.batch_id=b.id
                      WHERE b.exercise_id=? ORDER BY batch_no""",
                (g,),
            )
        ] == [("confirmed", 3000), ("cancelled", None)]
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def signature(db, scope, g):
    """Compare replay content across operational ID remaps, including superseded outcomes."""

    def rows(sql):
        return [tuple(row) for row in db.execute(sql, (g,))]

    return {
        "counts": replay(db, {scope: g})[scope]["counts"],
        "exercise": rows("""SELECT e.clock_xt,e.start_xt,e.committed_seq,p.code,p.package_version,p.sha256
                  FROM dt_exercise e JOIN dt_package p ON p.id=e.package_id WHERE e.id=?"""),
        "decisions": rows("""SELECT d.decided_xt,d.decided_at,d.decided_by,d.rationale,
                  o.name,v.version_no,v.content_sha256,r.input_sha256,r.result_sha256,r.conditions_sha256
                  FROM dt_decision d JOIN dt_run r ON r.id=d.primary_run_id
                  JOIN dt_option_version v ON v.id=r.option_version_id JOIN dt_option o ON o.id=v.option_id
                  WHERE d.exercise_id=? ORDER BY d.rowid"""),
        "milestones": rows("""SELECT r.result_sha256,a.activity_code,a.status,a.start_xt,a.end_xt,
                   a.planned_start_xt,a.planned_end_xt,a.staff,a.staff_min,a.delay_cause
                   FROM dt_run_activity a JOIN dt_run r ON r.id=a.run_id WHERE r.exercise_id=?
                   ORDER BY r.rowid,a.activity_code"""),
        "execution": rows("""SELECT d.decided_xt,x.attempt_no,x.started_xt,x.finished_xt,x.started_by,x.reason,
                     x.state,r.result_sha256 FROM dt_execution x JOIN dt_decision d ON d.id=x.decision_id
                     JOIN dt_run r ON r.id=x.run_id WHERE x.exercise_id=? ORDER BY x.rowid"""),
        "recorded": rows("""SELECT x.attempt_no,o.activity_code,o.completed_xt,o.staff_min,o.receipt_seq,
                     r.payload_digest,r.observed_xt,r.received_xt,prev.receipt_seq
                     FROM dt_outcome o JOIN dt_execution x ON x.id=o.execution_id
                     JOIN dt_report r ON r.id=o.source_report_id LEFT JOIN dt_outcome prev ON prev.id=o.supersedes_id
                     WHERE o.exercise_id=? ORDER BY o.receipt_seq"""),
        "notes": rows("""SELECT n.kind,n.body,n.created_by,n.created_xt,n.created_at,d.decided_xt FROM dt_review_note n
                     LEFT JOIN dt_decision d ON d.id=n.decision_id WHERE n.exercise_id=? ORDER BY n.rowid"""),
        "history": rows("SELECT seq,received_xt,kind FROM dt_receipt_order WHERE exercise_id=? ORDER BY seq"),
        "fixes": rows("""SELECT r.receipt_seq,x.exercise_ref,a.code,p.x_m,p.y_m,p.z_m,p.orientation_json,p.motion_state
                     FROM dt_position p JOIN dt_report r ON r.id=p.report_id JOIN dt_entity x ON x.id=p.entity_id
                     JOIN dt_area a ON a.id=p.area_id WHERE p.exercise_id=? ORDER BY r.receipt_seq"""),
    }


def install_new_revision(store):
    model = store.content / "v2" / "model.glb"
    model.parent.mkdir(parents=True)
    model.write_bytes(b"New artwork is intentionally different")
    manifest = {"files": {"model.glb": digest(model)}}
    with closing(connect(store.path)) as db:
        db.execute(
            "INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id) VALUES('v2','EX-TEST','2','next-hash',?,'import')",
            (json.dumps(manifest),),
        )
        db.execute("""INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,
                           package_id,start_xt,clock_xt,version)
                       VALUES('next','scope',2,'next-package','Second','corps_division','v2',0,0,1)""")
        db.execute("UPDATE dt_exercise_scope SET active_id='next',version=version+1 WHERE id='scope'")
        db.execute(
            "INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES('scope','next',7000,'upgrade')"
        )
        db.execute(
            "UPDATE core_role_assignment SET revoked_at=7000,revoke_reason='Revoked after capture' WHERE id='grant'"
        )
    return model


def test_offline_restore_version_pins_preserve_replay_then_rollback_and_collect(store):
    old = store.content / "pkg" / "model.glb"
    checksum = digest(old)
    with closing(connect(store.path)) as db:
        before = signature(db, "scope", "gen")
    snapshot = store.create("scope")["id"]
    newer = install_new_revision(store)
    old.unlink()
    assert digest(newer) != checksum
    op = str(uuid4())
    result = restore(store, snapshot, op, {"scope": "next"})
    g = result["generations"]["scope"]
    assert recover_pending(store.path) == 0
    with closing(initialize(store.path)) as db:
        assert active(db) == {"scope": g} and signature(db, "scope", g) == before
        assert len(before["recorded"]) == 2 and before["notes"][0][1] == "Reviewed"
        assert (
            db.execute("SELECT revoked_at FROM core_role_assignment WHERE id='grant'").fetchone()[0] == 7000
        )
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert (
            db.execute(
                "SELECT COUNT(*) FROM core_audit_event WHERE operation_id=? AND action='generation.reload'",
                (op,),
            ).fetchone()[0]
            == 1
        )
    assert digest(old) == checksum and digest(newer) != checksum
    assert restore(store, snapshot, op, {"scope": "next"}) == result
    reverted = restore(store, result["rollback_id"], str(uuid4()), {"scope": g})
    with closing(initialize(store.path)) as db:
        assert (
            db.execute(
                "SELECT package_id FROM dt_exercise WHERE id=?", (reverted["generations"]["scope"],)
            ).fetchone()[0]
            == "v2"
        )
    for _ in range(6):
        store.create("scope")
    assert store.list()["total"] == 5
    with pytest.raises(ArchiveError, match="not found"):
        store.verify(snapshot)
    assert digest(store.blobs.blob(checksum)) == digest(old) == checksum


def test_unavailable_original_never_falls_through_to_later_revision(store):
    selected = store.create("scope")["id"]
    newer = install_new_revision(store)
    original = store.content / "pkg/model.glb"
    store.blobs.blob(digest(original)).unlink()
    original.unlink()
    with pytest.raises(ArchiveError, match="pkg/"):
        restore(store, selected, str(uuid4()), {"scope": "next"})
    assert not original.exists() and newer.is_file()
    with closing(initialize(store.path)) as db:
        assert active(db) == {"scope": "next"}
        assert db.execute("SELECT count(*) FROM dt_activation").fetchone()[0] == 2


def test_disconnected_migration_after_reopen_compares_exact_evidence_and_current_grants(legacy):
    source, path = legacy
    migrate(source, path)
    store = ArchiveStore(path, "admin")
    with closing(connect(path)) as db:
        before = active(db)
        expected = {s: signature(db, s, g) for s, g in before.items()}
    selected = store.create()["id"]
    with closing(connect(path)) as db:
        db.execute(
            "UPDATE core_role_assignment SET revoked_at=8000,revoke_reason='Later grant removal' WHERE id='grant'"
        )
    restored = restore(store, selected, str(uuid4()), before)["generations"]
    assert set(restored) == set(expected) and all(restored[s] != before[s] for s in before)
    assert recover_pending(path) == 0
    with closing(initialize(path)) as db:
        assert active(db) == restored
        assert (
            db.execute("SELECT revoked_at FROM core_role_assignment WHERE id='grant'").fetchone()[0] == 8000
        )
        for s, g in restored.items():
            assert signature(db, s, g) == expected[s]
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


@pytest.mark.parametrize("stage", ["objects_staged", "before_activation", "after_activation", "collecting"])
def test_hard_process_loss_recovers_exactly_once_and_respects_retention(store, stage):
    """Kill only a disposable child process between durable steps, with no Python cleanup."""
    import subprocess
    import sys
    from pathlib import Path

    ids = [store.create("scope")["id"] for _ in range(5)]
    operation = str(uuid4())
    with closing(connect(store.path)) as db:
        oldest_sha = db.execute(
            """SELECT content_digest FROM core_archive_content
               WHERE archive_id=? AND file_key='snapshot.sqlite3'""",
            (ids[0],),
        ).fetchone()[0]
    script = """
import os, socket, sys
from pathlib import Path
from aimi.core.archives.service import ArchiveStore
from aimi.core.recovery.activation import restore

def deny(*args, **kwargs):
    os._exit(74)
socket.socket.connect = socket.create_connection = socket.getaddrinfo = deny
path, selected, operation, at = sys.argv[1:]
def checkpoint(stage):
    if at == stage:
        os._exit(73)

store = ArchiveStore(path,"admin",checkpoint=checkpoint)
unlink = Path.unlink
def during_cleanup(self,*args,**kwargs):
    if self.parent == store.blobs.root and len(self.name)==64:
        checkpoint("collecting")
    return unlink(self,*args,**kwargs)
Path.unlink = during_cleanup
restore(store,selected,operation,{"scope":"gen"})
"""
    failed = subprocess.run(
        [sys.executable, "-c", script, str(store.path), ids[-1], operation, stage],
        cwd=Path(__file__).parents[1],
        capture_output=True,
        text=True,
        timeout=180,
    )
    assert failed.returncode == 73, failed.stderr[-1000:]
    if stage in ("before_activation", "after_activation"):
        assert store.list()["total"] == 6
        assert store.verify(ids[0])["id"] == ids[0]
    assert recover_pending(store.path) == 1
    assert recover_pending(store.path) == 0
    assert store.list()["total"] == 5
    if stage == "collecting":
        assert not store.blobs.blob(oldest_sha).exists()
        assert store.blobs.blob(digest(store.content / "pkg/model.glb")).is_file()
    committed = stage in ("after_activation", "collecting")
    with closing(initialize(store.path)) as db:
        g = active(db)["scope"]
        assert (g != "gen") == committed
        assert db.execute("SELECT count(*) FROM dt_activation WHERE operation_id=?", (operation,)).fetchone()[
            0
        ] == int(committed)
        assert db.execute("SELECT stage FROM core_recovery WHERE operation_id=?", (operation,)).fetchone()[
            0
        ] == ("complete" if committed else "discarded")
        assert signature(db, "scope", g) == signature(db, "scope", "gen")
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    if committed:
        repeated = restore(store, ids[-1], operation, {"scope": "gen"})
        assert repeated["generations"] == {"scope": g}
        assert store.verify(repeated["rollback_id"])["verified_at"]
    assert store.verify(ids[-1])["verified_at"]


def test_aborted_activation_releases_retention_guard_only_after_discard(store):
    ids = [store.create("scope")["id"] for _ in range(5)]

    def fail(stage):
        if stage == "before_activation":
            assert store.list()["total"] == 6
            raise ArchiveError("Simulated failed activation")

    store.checkpoint = fail
    with pytest.raises(ArchiveError, match="Simulated"):
        restore(store, ids[-1], str(uuid4()), {"scope": "gen"})
    assert store.list()["total"] == 5
    assert store.verify(ids[-1])["verified_at"]
    with closing(initialize(store.path)) as db:
        assert active(db) == {"scope": "gen"}


def test_damaged_rollback_cannot_retire_last_verified_archive(store):
    ids = [store.create("scope")["id"] for _ in range(5)]
    corrupted = []

    def damage(stage):
        if stage != "before_activation":
            return
        with closing(connect(store.path)) as db:
            row = db.execute("""SELECT a.id,c.content_digest FROM core_archive a JOIN core_archive_content c
                            ON c.archive_id=a.id WHERE c.file_key='snapshot.sqlite3'
                            ORDER BY a.rowid DESC LIMIT 1""").fetchone()
        corrupted.append(row["id"])
        store.blobs.blob(row["content_digest"]).write_bytes(b"interrupted disk write")
        raise ArchiveError("Stopped after rollback failure")

    store.checkpoint = damage
    with pytest.raises(ArchiveError, match="Stopped"):
        restore(store, ids[-1], str(uuid4()), {"scope": "gen"})
    with pytest.raises(ArchiveError, match="snapshot.sqlite3"):
        store.verify(corrupted[0])
    assert {r["id"] for r in store.list()["items"]} == set(ids)
    assert store.verify(ids[0])["verified_at"]
    with closing(initialize(store.path)) as db:
        assert active(db) == {"scope": "gen"}
