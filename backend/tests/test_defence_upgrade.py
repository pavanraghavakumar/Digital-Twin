"""Offline upgrades use disposable, real stores. No live services or source-control access."""

import json
import secrets
import shutil
import sqlite3
from contextlib import closing
from uuid import uuid4

import pytest

from aimi.cli import defence
from aimi.core.admin.provision import seed
from aimi.core.archives.files import ArchiveError
from aimi.core.archives.service import ArchiveStore
from aimi.core.auth import hash_password
from aimi.core.db import connect, immediate, initialize
from aimi.core.db.transaction import utc_ms
from aimi.core.permissions import migrate
from aimi.dt import packages
from aimi.dt.information.connections import path_for

CODE = "EX-TRAIL-01"


def test_every_shipped_replacement_matches_the_reviewed_pins():
    assert len(defence.PINS) == 15
    for code in defence.PINS:
        assert defence._replacement(code).code == code


@pytest.fixture(scope="module")
def password():
    secret = secrets.token_urlsafe()
    return secret, hash_password(secret)


@pytest.fixture(scope="module")
def two_scope_demo(tmp_path_factory, password):
    home = tmp_path_factory.mktemp("demo-source")
    path = home / "aimi.sqlite"
    packages.seed_examples(path)
    assert seed(home)
    with closing(connect(path)) as db:
        db.execute(
            "UPDATE core_user SET must_change_password=0,password_hash=? WHERE username='admin'",
            (password[1],),
        )
    return home


@pytest.fixture
def demo(two_scope_demo, tmp_path, password, monkeypatch):
    path = tmp_path / "aimi.sqlite"
    shutil.copyfile(two_scope_demo / path.name, path)
    shutil.copytree(two_scope_demo / "content", tmp_path / "content")
    monkeypatch.setattr(defence, "getpass", lambda _: password[0])
    with closing(connect(path)) as db:
        actor = db.execute("SELECT id FROM core_user WHERE username='admin'").fetchone()[0]
        yield path, db, actor


def test_only_explicit_missing_flag_adds_scopes_and_original_grants(demo, capsys):
    path, db, actor = demo
    original = dict(db.execute("SELECT id,active_id FROM dt_exercise_scope"))
    grants = db.execute("SELECT * FROM core_role_assignment ORDER BY id").fetchall()
    assert not defence.upgrade(path, apply=True, actor=actor)["updated"]
    assert defence.main(["--db", str(path), "--include-missing"]) == 0
    preview = json.loads(capsys.readouterr().out)
    targets = {"EX-AIR-01", "EX-PORT-01", "EX-LANTERN-01"}
    assert set(preview["new_scopes"]) == targets
    assert preview["new_grants"] == 15 and not preview["updated"]
    assert dict(db.execute("SELECT id,active_id FROM dt_exercise_scope")) == original
    assert defence.main(["--db", str(path), "--include-missing", "--actor", actor, "--apply"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert set(result["updated"]) == targets
    _, manifest, _ = ArchiveStore(path, actor).inspect(db, result["archive_id"])
    assert manifest["generations"] == original
    scopes = dict(db.execute("SELECT code,id FROM dt_exercise_scope"))
    assert scopes.keys() == targets | {"EX-NORTH-01", "EX-YARD-01"}
    existing = db.execute(
        "SELECT * FROM core_role_assignment WHERE granted_by IS NULL ORDER BY id"
    ).fetchall()
    assert existing == grants
    for code in targets:
        assert dict(
            db.execute(
                """SELECT a.user_id, a.role_code FROM core_role_assignment a
               JOIN core_audit_event e ON e.object_id=a.id AND e.action='role.granted'
               WHERE a.scope_id=? AND a.granted_by=? AND e.actor_user_id=? AND e.scope_id=a.scope_id""",
                (scopes[code], actor, actor),
            )
        ) == {r["user_id"]: r["role_code"] for r in grants if r["scope_id"]}
    assert (
        db.execute("SELECT count(*) FROM core_audit_event WHERE action='dt.package.added'").fetchone()[0] == 3
    )
    assert not defence.upgrade(path, apply=True, actor=actor, include_missing=True)["updated"]
    assert db.execute("SELECT count(*) FROM core_role_assignment").fetchone()[0] == len(grants) + 15
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_explicit_extension_excludes_changed_restricted_and_inactive_seats(demo):
    path, db, actor = demo
    db.execute("UPDATE core_user SET status='disabled' WHERE username='viewer'")
    db.execute("UPDATE core_user SET username='former-owner' WHERE username='demo-owner'")
    db.execute(
        """UPDATE core_role_assignment SET revoked_at=?, revoke_reason='withdrawn'
                WHERE role_code='DT_REVIEWER' AND scope_id=(SELECT id FROM dt_exercise_scope WHERE code='EX-YARD-01')""",
        (utc_ms(),),
    )
    result = defence.upgrade(path, actor=actor, apply=True, include_missing=True, codes=["EX-AIR-01"])
    assert result["updated"] == ["EX-AIR-01"] and result["new_grants"] == 2
    assert set(result["roles_per_new_scope"]) == {"DT_PLANNER", "INGEST_SERVICE"}
    assert {
        r[0] for r in db.execute("SELECT role_code FROM core_role_assignment WHERE granted_by=?", (actor,))
    } == {"DT_PLANNER", "INGEST_SERVICE"}


def test_missing_requires_authentic_original_unrestricted_provisioning(tmp_path):
    path = tmp_path / "aimi.sqlite"
    north, _ = packages.seed_examples(path)
    with pytest.raises(defence.Refused, match="original bundled"):
        defence.upgrade(path, include_missing=True)
    assert seed(tmp_path, scope_ids=(north["id"],))
    with pytest.raises(defence.Refused, match="scope limits"):
        defence.upgrade(path, include_missing=True)
    with closing(connect(path)) as db:
        assert db.execute("SELECT count(*) FROM dt_exercise_scope").fetchone()[0] == 2
        assert {
            r[0]
            for r in db.execute(
                "SELECT DISTINCT scope_id FROM core_role_assignment WHERE scope_id IS NOT NULL"
            )
        } == {north["id"]}


@pytest.mark.parametrize("condition", ["denied", "revoked_during_backup", "interrupted_grant"])
def test_explicit_extension_requirements_survive_races_and_roll_back_together(demo, monkeypatch, condition):
    path, db, actor = demo
    original_snapshot = ArchiveStore.snapshot
    original_grant = defence._grant_seats

    def snapshot(*args):
        result = original_snapshot(*args)
        if condition == "revoked_during_backup":
            db.execute("UPDATE core_user SET status='disabled' WHERE username='viewer'")
        return result

    def interrupt(*args):
        original_grant(*args)
        if condition == "interrupted_grant":
            raise defence.Refused("Interrupted after creating assignments")

    if condition == "denied":
        db.execute(
            "DELETE FROM core_role_permission WHERE role_code='PLATFORM_ADMIN' AND permission_code='core.role.manage'"
        )
    monkeypatch.setattr(ArchiveStore, "snapshot", snapshot)
    monkeypatch.setattr(defence, "_grant_seats", interrupt)
    with pytest.raises(defence.Refused):
        defence.upgrade(path, actor=actor, apply=True, include_missing=True, codes=["EX-AIR-01"])
    assert db.execute("SELECT count(*) FROM dt_exercise_scope").fetchone()[0] == 2
    assert not db.execute("SELECT 1 FROM core_role_assignment WHERE granted_by=?", (actor,)).fetchone()
    assert not db.execute("SELECT 1 FROM core_audit_event WHERE action='dt.package.added'").fetchone()
    assert not db.execute("SELECT 1 FROM core_recovery WHERE stage='capturing'").fetchone()


@pytest.fixture
def prior(tmp_path, monkeypatch, password):
    path = tmp_path / "sandbox.sqlite"
    secret, encoded = password
    monkeypatch.setattr(defence, "getpass", lambda prompt: secret)
    stamp = utc_ms()
    with closing(initialize(path)) as db:
        migrate(db)
        db.executemany(
            """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
               VALUES(?,?,?, ?,0,?)""",
            [(name, name, name, encoded, stamp) for name in ("admin", "planner")],
        )
        db.execute(
            """INSERT INTO core_role_assignment(id,user_id,role_code,granted_at)
                 VALUES ('a','admin','PLATFORM_ADMIN',?)""",
            (stamp,),
        )
        # Simulate the old package without permanently bundling obsolete content. Only the
        # fixture source pins change. The authentic replacement still uses the shipped pins.
        old = {}
        for code in (CODE, "EX-LIFT-01"):
            source = tmp_path / code
            shutil.copytree(packages.ROOT / code, source)
            exercise = source / "exercise.json"
            ex = json.loads(exercise.read_bytes())
            ex["version"] = "1.0.0"
            ex["name"] = "Prior " + ex["name"]
            exercise.write_text(json.dumps(ex), encoding="utf8")
            pkg = packages.unpack(packages.build_package(source))
            monkeypatch.setitem(
                defence.PINS,
                code,
                (pkg.version, pkg.checksum, defence._manifest_hash(pkg.manifest), *defence.PINS[code][3:]),
            )
            packages.staged(path, pkg)
            old[code] = immediate(
                db,
                lambda c: packages.publish(
                    c, pkg, "admin", "PLATFORM_ADMIN", stamp, str(uuid4()), str(uuid4()), opened=code == CODE
                ),
            )
        db.execute(
            """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
                 VALUES ('b','planner','DT_PLANNER',?,?)""",
            (old[CODE]["id"], stamp),
        )
        yield path, db, old


def test_default_read_only_missing_file_and_explicit_apply(prior, monkeypatch, capsys):
    path, db, old = prior
    missing = path.parent / "absent.sqlite"
    with pytest.raises(defence.Refused):
        defence.upgrade(missing)
    assert not missing.exists()
    with pytest.raises(defence.Refused):
        defence.upgrade(path, apply=True)
    with pytest.raises(SystemExit):
        defence.main(["--db", str(path), "--app"])
    before = db.execute("PRAGMA data_version").fetchone()[0]
    monkeypatch.setattr(defence, "getpass", lambda _: pytest.fail("No credentials on preview"))
    assert defence.main(["--database", str(path), "--code", CODE]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["mode"] == "dry-run" and report["exercises"] == {CODE: "eligible"}
    assert report["blockers"] == [] and not report["updated"]
    assert db.execute("PRAGMA data_version").fetchone()[0] == before
    assert not (path.parent / "archives").exists()


def test_apply_preserves_assignments_history_archives_and_status(prior, capsys):
    path, db, old = prior
    initial = ArchiveStore(path, "admin").create()
    grants = db.execute("SELECT * FROM core_role_assignment ORDER BY id").fetchall()
    generations = db.execute("SELECT * FROM dt_exercise ORDER BY id").fetchall()
    assert defence.main(["--db", str(path), "--actor", "admin", "--apply"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert set(result["updated"]) == old.keys()
    backup = result["archive_id"]
    assert initial["id"] != backup
    for archive_id in (initial["id"], backup):
        _, manifest, _ = ArchiveStore(path, "admin").inspect(db, archive_id)
        assert manifest["generations"] == {r["id"]: r["generation"] for r in old.values()}
    assert db.execute("SELECT * FROM core_role_assignment ORDER BY id").fetchall() == grants
    assert db.execute("SELECT * FROM dt_exercise WHERE generation_no=1 ORDER BY id").fetchall() == generations
    for row in db.execute("""SELECT s.code,s.id,e.id gen,p.package_version,e.status
             FROM dt_exercise_scope s JOIN dt_exercise e ON s.active_id=e.id JOIN dt_package p ON p.id=e.package_id"""):
        original = old[row["code"]]
        assert row["id"] == original["id"] and row["gen"] != original["generation"]
        assert row["status"] == original["status"] and row["package_version"] == "1.1.0"
    assert (
        db.execute("SELECT count(*) FROM core_audit_event WHERE action='dt.package.upgraded'").fetchone()[0]
        == 2
    )
    assert defence.upgrade(path, actor="admin", apply=True)["updated"] == []
    assert db.execute("SELECT count(*) FROM core_archive").fetchone()[0] == 2
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_reject_wrong_or_ineligible_login(prior, monkeypatch):
    path, db, _ = prior
    with pytest.raises(defence.Refused):
        defence.upgrade(path, actor="planner", apply=True)
    monkeypatch.setattr(defence, "getpass", lambda _: "invalid-example")
    with pytest.raises(defence.Refused):
        defence.upgrade(path, actor="admin", apply=True)
    assert db.execute("SELECT failed_login_count FROM core_user WHERE id='admin'").fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM core_audit_event WHERE action='auth.failed'").fetchone()[0] == 2
    assert not db.execute("SELECT 1 FROM core_archive").fetchone()


def test_busy_session_queued_work_and_feed_are_never_cancelled(prior):
    path, db, old = prior
    now = utc_ms()
    db.execute(
        """INSERT INTO core_session(token_hash, user_id, csrf_hash,created_at,last_seen_at,expires_at)
        VALUES ('session','planner','csrf',?,?,?)""",
        (now, now, now + 60000),
    )
    db.execute("UPDATE core_feed SET state='running' WHERE exercise_id=?", (old[CODE]["generation"],))
    db.execute(
        """INSERT INTO core_task(id,kind,payload_json,exercise_id,dedupe_key,not_before_at,created_at)
        VALUES ('task','test','{}',?,'work',?,?)""",
        (old[CODE]["generation"], now, now),
    )
    assert set(defence.upgrade(path)["blockers"]) == {"feed", "active sessions", "background work"}
    with pytest.raises(defence.Refused):
        defence.upgrade(path, apply=True, actor="admin")
    assert db.execute("SELECT revoked_at FROM core_session").fetchone()[0] is None
    assert db.execute("SELECT status FROM core_task").fetchone()[0] == "queued"
    assert db.execute("SELECT 1 FROM core_feed WHERE state='running'").fetchone()


def test_noncanonical_source_and_business_records_are_protected(prior, monkeypatch):
    path, db, old = prior
    monkeypatch.setitem(defence.PINS, CODE, ("1.0.0", "0" * 64, *defence.PINS[CODE][2:]))
    with closing(sqlite3.connect(path_for(path))) as journal:
        journal.executescript(
            "CREATE TABLE info_head(generation TEXT); CREATE TABLE info_source(generation TEXT);"
        )
        journal.execute("INSERT INTO info_source VALUES (?)", (old["EX-LIFT-01"]["generation"],))
        journal.commit()
    result = defence.upgrade(path, apply=True, actor="admin")
    assert result["exercises"][CODE] == "custom"
    assert result["exercises"]["EX-LIFT-01"] == "protected business records"
    assert not result["updated"] and not db.execute("SELECT 1 FROM core_archive").fetchone()


def test_changed_replacement_and_changed_installed_bytes_fail_closed(prior, monkeypatch):
    path, db, old = prior
    monkeypatch.setitem(defence.PINS, CODE, (*defence.PINS[CODE][:3], "0" * 64, defence.PINS[CODE][4]))
    with pytest.raises(defence.Refused, match="Unrecognised replacement"):
        defence.upgrade(path, codes=[CODE])
    folder = db.execute(
        "SELECT package_id FROM dt_exercise WHERE id=?", (old[CODE]["generation"],)
    ).fetchone()[0]
    (path.parent / "content" / folder / "exercise.json").write_bytes(b"{}")
    with pytest.raises(OSError):
        defence.upgrade(path, codes=[CODE], actor="admin", apply=True)
    assert not db.execute("SELECT 1 FROM core_archive").fetchone()


@pytest.mark.parametrize("failure", ["capture", "late_work", "password_rotation", "second_package"])
def test_capture_failure_or_late_interruption_never_leaves_partial_activation(prior, monkeypatch, failure):
    path, db, old = prior
    original = packages.publish
    snapshot = ArchiveStore.snapshot

    def interrupt_capture(*args):
        if failure == "capture":
            raise ArchiveError("Media unavailable")
        result = snapshot(*args)
        if failure == "late_work":
            db.execute("UPDATE core_feed SET state='running' WHERE exercise_id=?", (old[CODE]["generation"],))
        if failure == "password_rotation":
            db.execute("UPDATE core_user SET must_change_password=1, version=version+1 WHERE id='admin'")
        return result

    def interrupt_publish(conn, package, *args, **kwargs):
        result = original(conn, package, *args, **kwargs)
        if failure == "second_package" and package.code == sorted(old)[-1]:
            raise defence.Refused("Failed second publication")
        return result

    monkeypatch.setattr(ArchiveStore, "snapshot", interrupt_capture)
    monkeypatch.setattr(packages, "publish", interrupt_publish)
    with pytest.raises(ArchiveError if failure == "capture" else defence.Refused):
        defence.upgrade(path, apply=True, actor="admin")
    assert dict(db.execute("SELECT code,active_id FROM dt_exercise_scope")) == {
        k: v["generation"] for k, v in old.items()
    }
    assert db.execute("SELECT count(*) FROM dt_package").fetchone()[0] == 2
    assert not db.execute("SELECT 1 FROM core_recovery WHERE stage='capturing'").fetchone()
    assert db.execute("SELECT count(*) FROM core_archive").fetchone()[0] == (0 if failure == "capture" else 1)
