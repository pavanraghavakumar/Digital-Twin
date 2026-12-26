"""Offline fault trials for archive publication and activation on disposable WAL stores."""

import os
from contextlib import closing
from uuid import uuid4

import pytest
from argon2 import PasswordHasher
from test_archives import store as store
from test_wave45_recovery import disconnected as disconnected

from aimi.cli import backup
from aimi.core.archives.files import ArchiveError, digest
from aimi.core.archives.service import DB_KEY, active
from aimi.core.db import connect, initialize
from aimi.core.recovery import recover_pending
from aimi.core.recovery.activation import restore


@pytest.mark.parametrize("action", ["capture", "restore"])
def test_retention_keeps_newly_published_copy_after_clock_rollback(store, monkeypatch, action):
    previous = [store.create("scope")["id"] for _ in range(5)]
    monkeypatch.setattr("aimi.core.archives.service.now", lambda: 10_000)
    if action == "capture":
        published = store.create("scope")["id"]
    else:
        result = restore(store, previous[-1], str(uuid4()), {"scope": "gen"})
        published = result["rollback_id"]
    assert store.verify(published)["generations"] == {"scope": "gen"}
    assert {item["id"] for item in store.list()["items"]} == {*previous[1:], published}
    following = store.create("scope")["id"]
    assert {item["id"] for item in store.list()["items"]} == {*previous[2:], published, following}


@pytest.mark.parametrize("damage", ["rollback", "snapshot", "archived_model", "installed_model", "pins"])
def test_activation_fails_closed_if_evidence_changes_after_staging(store, damage):
    selected = store.create("scope")["id"]
    operation = str(uuid4())
    model = store.content / "pkg/model.glb"

    def damage_staged_copy(stage):
        if stage != "before_activation":
            return
        with closing(connect(store.path)) as db:
            if damage == "pins":
                db.execute(
                    "UPDATE core_archive_content SET byte_count=byte_count+1 WHERE archive_id=?",
                    (selected,),
                )
                return
            if damage == "installed_model":
                file = model
            elif damage == "archived_model":
                file = store.blobs.blob(digest(model))
            else:
                row = db.execute(
                    """SELECT content_digest FROM core_archive_content
                        WHERE file_key=? AND (archive_id=?)=?""",
                    (DB_KEY, selected, damage == "snapshot"),
                ).fetchone()
                file = store.blobs.blob(row[0])
            # A silent fault. The activation path itself must detect the change.
            original = file.read_bytes()
            file.write_bytes(bytes([original[0] ^ 1]) + original[1:])

    store.checkpoint = damage_staged_copy
    with pytest.raises(ArchiveError):
        restore(store, selected, operation, {"scope": "gen"})
    assert recover_pending(store.path) == 0
    with closing(initialize(store.path, create=False)) as db:
        assert active(db) == {"scope": "gen"}
        assert (
            db.execute("SELECT stage FROM core_recovery WHERE operation_id=?", (operation,)).fetchone()[0]
            == "discarded"
        )
        assert not db.execute("SELECT 1 FROM dt_activation WHERE operation_id=?", (operation,)).fetchone()
    if damage in ("rollback", "installed_model"):
        assert store.verify(selected)["id"] == selected


@pytest.mark.parametrize("alias", ["original", "blob"])
def test_package_and_archive_bytes_cannot_alias_other_files(store, alias):
    file = store.content / "pkg/model.glb"
    if alias == "blob":
        selected = store.create("scope")["id"]
        file = store.blobs.blob(digest(file))
    os.link(file, store.path.parent / "outside-copy")
    with pytest.raises(ArchiveError):
        if alias == "blob":
            store.verify(selected)
        else:
            store.create("scope")
    assert not store.list()["items"]


def test_unsafe_staging_alias_does_not_strand_capture_lock(store):
    outside = store.path.parent / "outside-copy"
    sha = digest(store.content / "pkg/model.glb")

    def alias(stage):
        if stage == "objects_staged":
            os.link(store.blobs.blob(sha), outside)

    store.checkpoint = alias
    with pytest.raises(ArchiveError):
        store.create("scope")
    assert digest(outside) == sha
    assert not store.list()["items"]
    outside.unlink()
    store.checkpoint = lambda stage: None
    assert store.create("scope")["verified_at"]


def test_late_rollback_failure_retains_older_copies_after_commit(store):
    previous = [store.create("scope")["id"] for _ in range(5)]
    operation = str(uuid4())

    def fail_after_commit(stage):
        if stage == "after_activation":
            with closing(connect(store.path)) as db:
                row = db.execute(
                    """SELECT c.content_digest FROM core_archive a JOIN core_archive_content c
                       ON a.id=c.archive_id WHERE c.file_key=? AND json_extract(a.manifest_json,
                       '$.operation_id')=?""",
                    (DB_KEY, operation),
                ).fetchone()
            store.blobs.blob(row[0]).unlink()

    store.checkpoint = fail_after_commit
    result = restore(store, previous[-1], operation, {"scope": "gen"})
    with pytest.raises(ArchiveError, match="snapshot.sqlite3"):
        store.verify(result["rollback_id"])
    assert {row["id"] for row in store.list()["items"]} == set(previous)
    assert restore(store, previous[-1], operation, {"scope": "gen"}) == result
    with closing(initialize(store.path, create=False)) as db:
        assert active(db) == result["generations"]


def test_offline_backup_revalidates_credentials_rotated_during_prompt(store, monkeypatch, capsys):
    secret = "disposable-operator-passphrase"
    with closing(connect(store.path)) as db:
        db.execute("UPDATE core_user SET password_hash=? WHERE id='admin'", (PasswordHasher().hash(secret),))

    def rotate_password(prompt):
        with closing(connect(store.path)) as db:
            db.execute("UPDATE core_user SET password_hash='!disabled' WHERE id='admin'")
        return secret

    monkeypatch.setattr(backup, "getpass", rotate_password)
    with pytest.raises(SystemExit) as denied:
        backup.main(["--actor", "admin", "--db", str(store.path), "--scope", "scope"])
    assert denied.value.code == 2
    output = capsys.readouterr()
    assert secret not in output.err + output.out
    assert "authentication failed" in output.err and not output.out
    assert not store.list()["items"]
