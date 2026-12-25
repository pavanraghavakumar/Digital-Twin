"""Archive, restore and fault-injection tests on a real WAL database."""

import json
import shutil
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from aimi.core.archives.files import ArchiveError, checked_key, digest
from aimi.core.archives.service import ArchiveStore, now
from aimi.core.db import Conflict, connect, initialize, resolve, write
from aimi.core.http import digest as token_hash
from aimi.core.recovery import recover_pending
from aimi.core.recovery.activation import preview, restore


@pytest.fixture
def store(tmp_path):
    path = tmp_path / "demo.db"
    model = tmp_path / "content/pkg/model.glb"
    model.parent.mkdir(parents=True)
    model.write_bytes(b"synthetic mesh")
    shutil.copyfile(model, model.with_name("original.glb"))
    manifest = {"files": {"model.glb": digest(model), "original.glb": digest(model)}}
    with closing(initialize(path)) as db:
        sql = Path(__file__).resolve().parents[2] / "fixtures/db/evidence.sql"
        db.executescript(sql.read_text(encoding="utf-8").replace('{"files":{}}', json.dumps(manifest)))
        db.executescript("""
            INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
            VALUES('admin','admin','Admin','!disabled',0,0);
            INSERT INTO core_role VALUES('PLATFORM_ADMIN','Admin','global');
            INSERT INTO core_permission VALUES('core.archive.manage','Manage archives');
            INSERT INTO core_role_permission VALUES('PLATFORM_ADMIN','core.archive.manage');
            INSERT INTO core_role_assignment(id,user_id,role_code,granted_at)
            VALUES('grant-admin','admin','PLATFORM_ADMIN',0);
            INSERT INTO dt_review_note(id,exercise_id,kind,body,decision_id,created_by,created_xt,created_at)
            VALUES('note','gen','lesson','Reviewed','decision','owner',4500,5100);
        """)
    return ArchiveStore(path, "admin")


def test_retention_verified_model_and_missing_content(store):
    with closing(connect(store.path)) as writer:
        # Committed WAL pages are visible even while the writing connection remains open.
        writer.execute("UPDATE dt_exercise SET clock_xt=5555")
        ids = [store.create("scope")["id"] for _ in range(6)]
        assert store.list()["total"] == 5
        with pytest.raises(ArchiveError, match="not found"):
            store.verify(ids[0])
        assert {
            r[0]
            for r in writer.execute(
                "SELECT content_digest FROM core_archive_content WHERE file_key LIKE 'pkg/%'"
            )
        } == {digest(store.content / "pkg/model.glb")}
        for id in ids[1:]:
            assert store.verify(id)["verified_at"] > 0
        (store.content / "pkg/original.glb").unlink()
        with pytest.raises(ArchiveError, match="original.glb"):
            store.create("scope")
        assert store.list()["total"] == 5
        assert writer.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"
        assert store.verify(ids[-1])["id"] == ids[-1]
        writer.execute(
            "INSERT INTO core_archive(id,scope_id,manifest_json,created_at) VALUES('partial','scope','{}',0)"
        )
        assert store.list()["total"] == 5
        with pytest.raises(ArchiveError, match="not found"):
            preview(store, "partial")
        (store.content / "pkg/original.glb").write_bytes(b"replacement")
        with pytest.raises(ArchiveError, match="original.glb"):
            store.create("scope")
        assert store.list()["total"] == 5


def test_restore_evidence_permissions_lease_and_retry(store):
    selected = store.create("scope")["id"]
    state = preview(store, selected)
    assert state["current_generations"] == {"scope": "gen"} and state["verified"]
    op = str(uuid4())
    with closing(connect(store.path)) as db:
        db.execute("UPDATE dt_exercise SET clock_xt=9000 WHERE id='gen'")
        db.execute("UPDATE core_role_assignment SET revoked_at=6000,revoke_reason='expired' WHERE id='grant'")
        db.execute("""INSERT INTO core_task(id,kind,payload_json,exercise_id,lease_token,dedupe_key,status,
            not_before_at,lease_until_at,created_at) VALUES('job','unit','{}','gen','token','only','running',0,5000,0)""")
        result = restore(store, selected, op, {"scope": "gen"})
        copy = result["generations"]["scope"]
        assert restore(store, selected, op, {"scope": "gen"}) == result
        assert copy != "gen" and result["reload"]
        assert db.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == copy
        assert db.execute("SELECT clock_xt FROM dt_exercise WHERE id=?", (copy,)).fetchone()[0] == 5000
        assert (
            db.execute("SELECT revoked_at FROM core_role_assignment WHERE id='grant'").fetchone()[0] == 6000
        )
        assert tuple(db.execute("SELECT lease_token,status FROM core_task WHERE id='job'").fetchone()) == (
            None,
            "failed",
        )
        assert tuple(
            db.execute(
                """SELECT n.body,n.created_xt,d.decided_by,d.decided_xt,r.result_sha256
            FROM dt_review_note n JOIN dt_decision d ON d.id=n.decision_id
            JOIN dt_run r ON d.primary_run_id=r.id WHERE n.exercise_id=?""",
                (copy,),
            ).fetchone()
        ) == ("Reviewed", 4500, "owner", 1000, "ok-run")
        assert [
            tuple(r)
            for r in db.execute(
                """SELECT r.external_ref,o.staff_min FROM dt_outcome o
            JOIN dt_report r ON r.id=o.source_report_id WHERE o.exercise_id=? ORDER BY o.receipt_seq""",
                (copy,),
            )
        ] == [("R002", 1), ("R003", 2)]
        assert db.execute("SELECT count(*) FROM dt_activation WHERE operation_id=?", (op,)).fetchone()[0] == 1
        assert (
            db.execute("SELECT count(*) FROM core_audit_event WHERE action='generation.reload'").fetchone()[0]
            == 1
        )
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert store.verify(selected)["id"] == selected
        with pytest.raises(ArchiveError, match="changed"):
            restore(store, selected, str(uuid4()), {"scope": "gen"})
        assert store.create("scope")["generations"] == {"scope": copy}


@pytest.mark.parametrize("stage", ["capturing", "before_activation", "after_activation"])
def test_interrupted_restore_reopens_once(store, stage):
    class PowerFailure(BaseException):
        pass

    archive = store.create("scope")["id"]
    operation = str(uuid4())

    def inject(point):
        if stage == point:
            raise PowerFailure

    store.checkpoint = inject
    with pytest.raises(PowerFailure):
        restore(store, archive, operation, {"scope": "gen"})
    assert recover_pending(store.path) == 1
    assert recover_pending(store.path) == 0
    with closing(initialize(store.path)) as db:
        current = db.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0]
        committed = stage == "after_activation"
        assert (current != "gen") == committed
        assert db.execute("SELECT count(*) FROM dt_activation WHERE operation_id=?", (operation,)).fetchone()[
            0
        ] == int(committed)
        if committed:
            assert restore(store, archive, operation, {"scope": "gen"})["generations"] == {"scope": current}


def test_denied_revoked_and_separate_publication(store):
    with closing(connect(store.path)) as db:
        db.executescript("""BEGIN IMMEDIATE;
            INSERT INTO dt_exercise_scope(id,code,active_id) VALUES('other','EX-OTHER','other-gen');
            INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
            VALUES('other-gen','other',1,'initial','Other','corps_division','pkg',0,0);
            INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
            VALUES('othergrant','owner','test_owner','other',0);
            COMMIT;""")
        with pytest.raises(ArchiveError, match="permission"):
            ArchiveStore(store.path, "author").create()
        with pytest.raises(ArchiveError) as missing:
            store.create("missing")
        assert missing.value.status == 404

        def checkpoint(stage):
            if stage != "capturing":
                return

            def publish(scope):
                access = resolve(
                    db,
                    actor="owner",
                    role="test_owner",
                    scope_id=scope,
                    permission="test.write",
                    correlation_id="test",
                    operation_id="write",
                )
                write(
                    db,
                    access,
                    lambda c: c.execute(
                        "UPDATE dt_exercise SET clock_xt=200 WHERE id=?", (access.generation,)
                    ),
                    action="clock",
                    object_type="clock",
                    object_id=scope,
                )

            with pytest.raises(Conflict):
                publish("scope")
            publish("other")

        store.checkpoint = checkpoint
        store.create("scope")
        assert db.execute("SELECT clock_xt FROM dt_exercise WHERE id='other-gen'").fetchone()[0] == 200

        def revoke(stage):
            db.execute(
                "UPDATE core_role_assignment SET revoked_at=2,revoke_reason='removed' WHERE id='grant-admin'"
            )

        store.checkpoint = revoke
        with pytest.raises(ArchiveError, match="permission"):
            store.create("scope")
        assert db.execute("SELECT count(*) FROM core_archive").fetchone()[0] == 1


@pytest.mark.parametrize("fault", ["space", "schema", "hash"])
def test_restore_refuses_bad_inputs(store, monkeypatch, fault):
    archive = store.create()["id"]
    with closing(connect(store.path)) as db:
        if fault == "space":
            monkeypatch.setattr(shutil, "disk_usage", lambda _: shutil._ntuple_diskusage(10, 10, 0))
        elif fault == "schema":
            db.execute(
                """UPDATE core_archive SET manifest_json=json_set(manifest_json,'$.schema_revision','v23')"""
            )
        else:
            store.blobs.blob(digest(store.content / "pkg/model.glb")).write_bytes(b"wrong")
        with pytest.raises(ArchiveError):
            restore(store, archive, str(uuid4()), {"scope": "gen"})
        assert db.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"
        assert not db.execute("SELECT 1 FROM core_recovery WHERE stage='restoring'").fetchone()


@pytest.mark.parametrize("key", ["../oops", "/root", "a\\..\\file", "C:/file", "file:secret", "a//b", ".."])
def test_reject_unsafe_content_keys(key):
    with pytest.raises(ArchiveError):
        checked_key(key)


def test_archive_api_authorization_and_confirmation(store):
    from aimi.app import create_app

    client = TestClient(create_app(store.path), base_url="http://127.0.0.1")
    endpoint = "/api/v1/admin/archives"
    assert client.get(endpoint).status_code == 401
    with closing(connect(store.path)) as db:
        db.execute(
            """INSERT INTO core_session(token_hash,user_id,csrf_hash,created_at,last_seen_at,expires_at)
            VALUES(?,'admin',?,?,?,?)""",
            (token_hash("session"), token_hash("csrf"), now(), now(), now() + 3600000),
        )
        client.cookies.set("aimi_session", "session")
        assert client.post(endpoint, json={}).status_code == 403
        client.headers["X-CSRF-Token"] = "csrf"
        created = client.post(endpoint, json={"scope_id": "scope"})
        assert created.status_code == 201, created.text
        assert created.json()["data_origin"] == "synthetic"
        item = endpoint + "/" + created.json()["id"]
        assert client.post(item + "/verify").status_code == 200
        assert client.get(endpoint).json()["total"] == 1
        assert created.json()["created_at"].endswith("Z")
        for bad_query in ("limit=1&limit=2", "cursor=", "cursor=a&cursor=b", "limit=1.0", "unknown=1"):
            response = client.get(endpoint + "?" + bad_query)
            assert response.status_code == 422, (bad_query, response.text)
            assert response.json()["code"] == "VALIDATION_FAILED"
        view = client.post(item + "/restore", json={}).json()
        assert view["confirmed"] is False
        args = {
            "confirm": True,
            "operation_id": str(uuid4()),
            "expected_generations": view["current_generations"],
        }
        done = client.post(item + "/restore", json=args)
        assert done.status_code == 200 and done.json()["reload"]
        db.execute(
            "UPDATE core_role_assignment SET revoked_at=3,revoke_reason='changed' WHERE id='grant-admin'"
        )
        assert client.post(item + "/restore", json=args).status_code == 403


def test_restore_preserves_failed_batch_and_retry(store):
    with closing(connect(store.path)) as db:
        db.execute("""INSERT INTO dt_batch(id,exercise_id,baseline_id,objective_id,case_set_id,horizon_xt,
          created_by,created_at) VALUES('batch','gen','baseline','objective','set',1000,'author',1)""")
        template = dict(db.execute("SELECT * FROM dt_run WHERE id='run'").fetchone())
        template.update(batch_id="batch", case_id="case")
        for id, status, previous in [("first", "failed", None), ("second", "succeeded", "first")]:
            values = template | {
                "id": id,
                "retry_of_run_id": previous,
                "status": status,
                "error_code": "test" if status == "failed" else None,
            }
            db.execute(
                "INSERT INTO dt_run VALUES(" + ",".join("?" for _ in values) + ")", tuple(values.values())
            )
        archive = store.create("scope")["id"]
        result = restore(store, archive, str(uuid4()), {"scope": "gen"})
        copy = result["generations"]["scope"]
        assert (
            db.execute(
                """SELECT count(*) FROM dt_run newer JOIN dt_run older
            ON newer.retry_of_run_id=older.id WHERE newer.status='succeeded' AND older.status='failed'
            AND newer.exercise_id=? AND older.exercise_id=?""",
                (copy, copy),
            ).fetchone()[0]
            == 1
        )
        proof = json.loads(
            db.execute(
                """SELECT bf.evidence_json FROM dt_baseline_field bf JOIN dt_baseline b
            ON b.id=bf.baseline_id WHERE b.exercise_id=?""",
                (copy,),
            ).fetchone()[0]
        )
        assert proof == [
            db.execute(
                "SELECT id FROM dt_report WHERE external_ref='R001' AND exercise_id=?", (copy,)
            ).fetchone()[0]
        ]


def test_verify_invalidates_corrupt_snapshot_and_keeps_predecessor(store):
    previous = store.create()["id"]
    candidate = store.create()["id"]
    with closing(connect(store.path)) as db:
        sha = db.execute(
            "SELECT content_digest FROM core_archive_content WHERE archive_id=? AND file_key='snapshot.sqlite3'",
            (candidate,),
        ).fetchone()[0]
        store.blobs.blob(sha).write_bytes(b"corrupt")
        with pytest.raises(ArchiveError, match="snapshot.sqlite3"):
            store.verify(candidate)
        assert [r["id"] for r in store.list()["items"]] == [previous]
        assert store.verify(previous)["id"] == previous
        assert (
            db.execute(
                "SELECT action FROM core_audit_event WHERE object_id=? ORDER BY seq DESC", (candidate,)
            ).fetchone()[0]
            == "archive.invalid"
        )


def test_rollback_guard_at_retention_boundary(store):
    archives = [store.create("scope")["id"] for _ in range(5)]

    class Halt(BaseException):
        pass

    def pause(stage):
        if stage == "after_activation":
            raise Halt

    store.checkpoint = pause
    with pytest.raises(Halt):
        restore(store, archives[0], str(uuid4()), {"scope": "gen"})
    assert store.list()["total"] == 6
    assert recover_pending(store.path) == 1
    assert store.list()["total"] == 5


def test_archive_cli_checks_password_and_reports_metadata(store, monkeypatch, capsys):
    from argon2 import PasswordHasher

    from aimi.cli import backup

    secret = "test-passphrase-without-log"
    with closing(connect(store.path)) as db:
        db.execute("UPDATE core_user SET password_hash=? WHERE id='admin'", (PasswordHasher().hash(secret),))
    monkeypatch.setattr(backup, "getpass", lambda prompt: secret)
    assert backup.main(["--actor", "admin", "--db", str(store.path), "--scope", "scope"]) == 0
    data = capsys.readouterr()
    assert json.loads(data.out)["generations"] == {"scope": "gen"}
    assert secret not in data.out + data.err


def test_old_global_restore_excludes_exercises_created_later(store):
    archived = store.create()["id"]
    with closing(connect(store.path)) as db:
        db.executescript("""
            BEGIN IMMEDIATE;
            INSERT INTO dt_exercise_scope(id,code,active_id) VALUES('later','LATER','later-gen');
            INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
             VALUES('later-gen','later',1,'initial','New exercise','corps_division','pkg',0,777);
            INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed,state) VALUES('later-gen','LATER',8,'running');
            COMMIT;""")
        previewed = preview(store, archived)
        assert previewed["current_generations"] == {"scope": "gen"}
        operation = str(uuid4())
        restored = restore(store, archived, operation, previewed["current_generations"])
        assert set(restored["generations"]) == {"scope"}
        assert tuple(
            db.execute("""SELECT s.active_id,e.clock_xt,f.state FROM dt_exercise_scope s
            JOIN dt_exercise e ON e.id=s.active_id JOIN core_feed f ON f.exercise_id=e.id
            WHERE s.id='later'""").fetchone()
        ) == ("later-gen", 777, "running")
        assert store.verify(restored["rollback_id"])["generations"] == {"scope": "gen"}
        assert (
            db.execute("SELECT count(*) FROM dt_activation WHERE operation_id=?", (operation,)).fetchone()[0]
            == 1
        )


@pytest.mark.parametrize(
    "malformed",
    [
        "'{}'",
        "'[]'",
        "json_remove(manifest_json,'$.packages')",
        "json_remove(manifest_json,'$.build')",
        "json_set(manifest_json,'$.created_at',0)",
    ],
)
def test_damaged_catalogue_fails_closed_and_retains_last_good_snapshot(store, malformed):
    first = store.create()["id"]
    second = store.create()["id"]
    with closing(connect(store.path)) as db:
        db.execute(f"UPDATE core_archive SET manifest_json={malformed} WHERE id=?", (second,))
        with pytest.raises(ArchiveError):
            store.verify(second)
        assert [r["id"] for r in store.list()["items"]] == [first]
        assert db.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"


def test_archive_rejects_different_alembic_revision_with_identical_ddl(store):
    with closing(connect(store.path)) as db:
        db.execute("UPDATE alembic_version SET version_num='unexpected-version'")
        with pytest.raises(ArchiveError, match="[Ss]chema"):
            store.create("scope")
        assert store.list()["total"] == 0


def test_capture_rejects_an_unrelated_baseline_package(store):
    with closing(connect(store.path)) as db:
        db.execute("""INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id)
           VALUES('different','UNRELATED','2','other-hash','{"files":{}}','import')""")
        db.execute("""INSERT INTO dt_baseline VALUES('other-baseline','gen','different','Wrong package',1000,'[]',
             'other-baseline-hash','author',1000)""")
        with pytest.raises(ArchiveError, match="package"):
            store.create("scope")
        assert store.list()["total"] == 0


def test_failed_snapshot_does_not_leave_uncatalogued_database_files(store):
    store.create("scope")
    initial = {p.name for p in store.blobs.root.iterdir()}
    (store.content / "pkg/original.glb").write_bytes(b"changed after import")
    with pytest.raises(ArchiveError):
        store.create("scope")
    assert {p.name for p in store.blobs.root.iterdir()} == initial
    assert store.list()["total"] == 1


def test_restart_discards_unpublished_snapshot_but_keeps_shared_content(store):
    saved = store.create("scope")["id"]
    previous = {p.name for p in store.blobs.root.iterdir()}

    class PowerLost(BaseException):
        pass

    def crash(stage):
        if stage == "objects_staged":
            raise PowerLost

    store.checkpoint = crash
    with pytest.raises(PowerLost):
        store.create("scope")
    assert previous < {p.name for p in store.blobs.root.iterdir()}
    assert recover_pending(store.path) == 1
    assert previous == {p.name for p in store.blobs.root.iterdir()}
    assert store.verify(saved)["id"] == saved


def test_rollback_snapshot_remains_usable_when_activation_faults_mid_transaction(store, monkeypatch):
    from aimi.core.recovery.generations import Candidate

    selected = store.create("scope")["id"]
    original = Candidate.insert

    def fail_after_insert(self, db):
        original(self, db)
        raise ArchiveError("Injected write failure")

    monkeypatch.setattr(Candidate, "insert", fail_after_insert)
    operation = str(uuid4())
    with pytest.raises(ArchiveError, match="Injected"):
        restore(store, selected, operation, {"scope": "gen"})
    with closing(connect(store.path)) as db:
        assert db.execute("SELECT count(*) FROM dt_exercise").fetchone()[0] == 1
        assert (
            db.execute("SELECT count(*) FROM dt_activation WHERE operation_id=?", (operation,)).fetchone()[0]
            == 0
        )
        assert (
            db.execute("SELECT stage FROM core_recovery WHERE operation_id=?", (operation,)).fetchone()[0]
            == "discarded"
        )
        assert (
            db.execute("SELECT count(*) FROM core_audit_event WHERE action='generation.reload'").fetchone()[0]
            == 0
        )
        assert db.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"
    assert store.list()["total"] == 2
    for metadata in store.list()["items"]:
        assert store.verify(metadata["id"])["generations"] == {"scope": "gen"}


def test_damaged_archive_does_not_hide_valid_list_entries(store):
    good = store.create("scope")["id"]
    damaged = store.create("scope")["id"]
    with closing(connect(store.path)) as db:
        db.execute("UPDATE core_archive SET manifest_json='{}' WHERE id=?", (damaged,))
    page = store.list(limit=1)
    assert page["total"] == 1 and page["next_cursor"] is None
    assert page["items"][0]["id"] == good


def test_global_capture_rejects_tampered_scope_membership(store):
    archive = store.create()["id"]
    with closing(connect(store.path)) as db:
        db.execute(
            """UPDATE core_archive SET manifest_json=json_set(manifest_json,
            '$.generations',json('{}'),'$.packages',json('{}'),'$.evidence',json('{}')) WHERE id=?""",
            (archive,),
        )
    with pytest.raises(ArchiveError, match="generation mismatch"):
        store.verify(archive)


def test_access_change_after_staging_does_not_activate(store):
    archived = store.create("scope")["id"]
    with closing(connect(store.path)) as db:

        def revoke(stage):
            if stage == "before_activation":
                db.execute(
                    "UPDATE core_role_assignment SET revoked_at=88,revoke_reason='revoked' WHERE id='grant-admin'"
                )

        store.checkpoint = revoke
        with pytest.raises(ArchiveError, match="permission"):
            restore(store, archived, str(uuid4()), {"scope": "gen"})
        assert db.execute("SELECT count(*) FROM dt_exercise").fetchone()[0] == 1
        assert db.execute("SELECT active_id FROM dt_exercise_scope").fetchone()[0] == "gen"
        assert db.execute("SELECT count(*) FROM core_recovery WHERE stage='restoring'").fetchone()[0] == 0


def test_paging_skips_damaged_anchor_and_invalid_cursor(store):
    items = [store.create("scope") for _ in range(4)]
    expected = sorted(items, key=lambda row: (row["created_at"], row["id"]), reverse=True)
    with closing(connect(store.path)) as db:
        db.execute("UPDATE core_archive SET manifest_json='{}' WHERE id=?", (expected[1]["id"],))
    first = store.list(limit=2)
    assert [x["id"] for x in first["items"]] == [expected[0]["id"], expected[2]["id"]]
    assert first["next_cursor"] == expected[2]["id"]
    second = store.list(limit=2, cursor=first["next_cursor"])
    assert second["items"] == [expected[3]] and second["next_cursor"] is None
    assert first["total"] == second["total"] == 3
    with pytest.raises(ArchiveError, match="cursor"):
        store.list(cursor=expected[1]["id"])
