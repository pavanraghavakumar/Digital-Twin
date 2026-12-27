"""Exercise the actual envelope, signed release and a legacy store on disposable disks."""

import hashlib
import importlib.util
import io
import json
import os
import sqlite3
import subprocess
import sys
import time
import zipfile
from contextlib import closing
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from aimi.core import offline
from aimi.core.archives.files import digest, readonly
from aimi.core.archives.service import ArchiveStore
from aimi.core.db import initialize
from aimi.core.db.connection import PREVIOUS, REVISION, _declared_objects
from aimi.core.offline import BLOCK, private, protect, recover
from aimi.dt.information.storage import opened


@pytest.fixture
def setup(tmp_path):
    home = tmp_path / "source"
    home.mkdir()
    with closing(initialize(home / "aimi.sqlite")) as db:
        db.executescript((Path(__file__).parents[2] / "fixtures/db/evidence.sql").read_text("utf8"))
    with opened(home / "aimi.sqlite") as db:
        db.execute("INSERT INTO info_head(generation,scope_id,seq) VALUES('gen','scope',17)")
    (home / "content").mkdir()
    (home / "content" / "bytes").write_bytes(os.urandom(BLOCK + 10))
    (home / "service-credentials.json").write_bytes(b"disposable service material")
    (home / "credentials.json").write_bytes(b"excluded demo passwords")
    keys = tmp_path / "keys"
    keys.mkdir()
    private(keys / "recovery", os.urandom(32))
    media = tmp_path / "media"
    media.mkdir()
    return home, media / "copy", keys / "recovery"


def test_offline_round_trip_and_rotation(setup, tmp_path):
    home, media, key = setup
    assert protect(home, media, key) == 4
    assert b"disposable service material" not in media.read_bytes()
    restored = tmp_path / "other"
    assert recover(media, restored, key) == 4
    assert not (restored / "credentials.json").exists()
    assert (restored / "service-credentials.json").read_bytes() == (
        home / "service-credentials.json"
    ).read_bytes()
    assert (restored / "content" / "bytes").read_bytes() == (home / "content" / "bytes").read_bytes()
    with closing(initialize(restored / "aimi.sqlite", create=False)) as db:
        assert db.execute("SELECT id FROM dt_decision").fetchone()[0] == "decision"
    with opened(restored / "aimi.sqlite") as db:
        assert db.execute("SELECT seq FROM info_head").fetchone()[0] == 17
    with pytest.raises(ValueError):
        recover(media, home, key)
    new = key.with_name("rotated")
    private(new, os.urandom(32))
    second = media.with_name("second")
    protect(restored, second, new)
    with pytest.raises(ValueError):
        recover(second, tmp_path / "denied", key)
    assert recover(second, tmp_path / "verified", new) == 4


def test_recovery_never_stages_plaintext_on_backup_media(setup, monkeypatch):
    home, media, key = setup
    protect(home, media, key)
    sealed = digest(media)
    nested = media.parent / "inside"
    nested.mkdir()
    monkeypatch.setattr(offline, "transform", lambda *a, **kw: pytest.fail("decrypted on backup media"))
    for folder in (media.parent, nested):
        with pytest.raises(ValueError, match="backup media"):
            recover(media, folder / "restored", key)
        assert not (folder / "restored").exists()
    assert digest(media) == sealed and not list(nested.iterdir())


def test_generated_keys_and_recovered_service_file_are_private(setup, tmp_path):
    home, media, key = setup
    restored = tmp_path / "private-copy"
    protect(home, media, key)
    recover(media, restored, key)
    for item in (key, restored / "service-credentials.json"):
        if os.name == "nt":
            acl = subprocess.run(["icacls", str(item)], check=True, capture_output=True).stdout
            single_private_rule = b"(I)" not in acl and acl.count(b"(F)") == 1
            assert single_private_rule
        else:
            assert item.stat().st_mode & 0o777 == 0o600


def test_restored_sessions_require_fresh_sign_in_and_original_is_unchanged(setup, tmp_path):
    from fastapi.testclient import TestClient

    from aimi.app import create_app
    from aimi.core.auth.session import SESSION, csrf_for
    from aimi.core.http import digest as hash_string

    home, media, key = setup
    now = time.time_ns() // 1_000_000
    path = home / offline.STORES[0]
    restored = tmp_path / "recovered"
    with closing(initialize(path)) as db:
        db.executemany(
            """INSERT INTO core_session(token_hash,user_id,csrf_hash,created_at,last_seen_at,expires_at,revoked_at)
               VALUES(?,?,?,?,?,?,?)""",
            [
                (hash_string(value), user, hash_string(csrf_for(value)), now, now, now + 60_000, revoked)
                for value, user, revoked in (
                    ("one", "owner", None),
                    ("two", "author", None),
                    ("old", "owner", now - 1),
                )
            ],
        )

    def identity(directory):
        app = create_app(directory / offline.STORES[0], now=lambda: now, log_dir=directory)
        try:
            with TestClient(app, base_url="http://127.0.0.1") as client:
                client.cookies.set(SESSION, "one")
                return client.get("/api/v1/auth/me")
        finally:
            for handler in app.state.logger.handlers:
                handler.close()

    assert identity(home).status_code == 200
    protect(home, media, key)
    source, sealed = digest(path), digest(media)
    recover(media, restored, key)
    assert digest(path) == source and digest(media) == sealed
    response = identity(restored)
    assert response.status_code == 401 and response.json()["code"] == "SESSION_EXPIRED"
    with closing(readonly(restored / offline.STORES[0])) as db:
        sessions = dict(db.execute("SELECT token_hash,revoked_at FROM core_session"))
        assert sessions[hash_string("old")] == now - 1
        assert sessions[hash_string("one")] == sessions[hash_string("two")] >= now
    assert identity(home).status_code == 200


@pytest.mark.parametrize("failure", ["changed", "truncated", "append", "header", "wrong_key"])
def test_reject_incomplete_or_changed_media(setup, tmp_path, failure):
    home, media, key = setup
    protect(home, media, key)
    data = bytearray(media.read_bytes())
    if failure == "changed":
        data[100] ^= 1
    elif failure == "truncated":
        del data[-20:]
    elif failure == "append":
        data.extend(b"extra")
    elif failure == "header":
        data[2] ^= 1
    else:
        key.write_bytes(os.urandom(32))
    media.write_bytes(data)
    with pytest.raises(ValueError):
        recover(media, tmp_path / "failed", key)
    assert not (tmp_path / "failed").exists()
    assert (home / "aimi.sqlite").is_file()


def test_reject_running_and_misplaced_key(setup):
    home, media, key = setup
    unsafe = home / "insecure"
    private(unsafe, os.urandom(32))
    with pytest.raises(ValueError):
        protect(home, media, unsafe)
    (home / "processes.json").touch()
    with pytest.raises(ValueError):
        protect(home, media, key)
    assert not media.exists()


def _tools():
    spec = importlib.util.spec_from_file_location("offline", Path(__file__).parents[2] / "tools/offline.py")
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    return tool


def test_release_signature_and_copy_verification(tmp_path):
    tool = _tools()
    private_key = Ed25519PrivateKey.generate()
    secret, public = tmp_path / "secret", tmp_path / "trust"
    private(secret, private_key.private_bytes_raw())
    private(public, private_key.public_key().public_bytes_raw())
    release = tmp_path / "release"
    release.mkdir()
    (release / "code").write_bytes(b"approved local code")
    tool.sign(release, secret)
    assert tool.install(release, tmp_path / "copy", public) == 1
    (release / "code").write_bytes(b"changed")
    with pytest.raises(ValueError):
        tool.install(release, tmp_path / "changed", public)
    assert not (tmp_path / "changed").exists()
    public.write_bytes(Ed25519PrivateKey.generate().public_key().public_bytes_raw())
    with pytest.raises(ValueError, match="signature"):
        tool.verify(release, public)


def test_install_pins_the_first_signed_release_and_preserves_a_competing_destination(tmp_path, monkeypatch):
    tool = _tools()
    pair = Ed25519PrivateKey.generate()
    private(tmp_path / "signing", pair.private_bytes_raw())
    trust = tmp_path / "trust"
    private(trust, pair.public_key().public_bytes_raw())
    release, other = tmp_path / "first", tmp_path / "second"
    for folder in (release, other):
        folder.mkdir()
        (folder / "code").write_text(folder.name, encoding="utf8")
        tool.sign(folder, tmp_path / "signing")
        assert tool.verify(folder, trust) == 1
    target = tmp_path / "installed"
    copy = tool.shutil.copytree

    def swap(_source, stage, **kwargs):
        return copy(other, stage, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(tool.shutil, "copytree", swap)
        with pytest.raises(ValueError, match="release changed"):
            tool.install(release, target, trust)
    assert not target.exists()

    def compete(source, stage, **kwargs):
        target.mkdir()
        (target / "keep").write_bytes(b"independent")
        return copy(source, stage, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(tool.shutil, "copytree", compete)
        with pytest.raises(ValueError, match="destination"):
            tool.install(release, target, trust)
    assert list(target.iterdir()) == [target / "keep"]
    assert (target / "keep").read_bytes() == b"independent"

    def no_space(parent, size):
        assert parent == tmp_path
        assert size == sum(f.stat().st_size for f in release.iterdir())
        raise offline.ArchiveError("private volume", 507, "INSUFFICIENT_STORAGE")

    with monkeypatch.context() as patch:
        patch.setattr(tool, "check_space", no_space)
        with pytest.raises(ValueError, match="Insufficient space") as failed:
            tool.install(release, tmp_path / "no-space", trust)
        assert "private volume" not in str(failed.value)
    assert not (tmp_path / "no-space").exists()


def test_verify_backup_rehearses_both_stores_without_publishing_a_home(tmp_path, monkeypatch, capsys):
    tool = _tools()
    home, media, scratch = (tmp_path / name for name in ("sample", "media", "temporary"))
    for folder in (home, media, scratch):
        folder.mkdir(mode=0o700)
    with closing(initialize(home / "aimi.sqlite")) as db:
        db.executescript((Path(__file__).parents[2] / "fixtures/db/evidence.sql").read_text("utf8"))
    with opened(home / "aimi.sqlite") as db:
        db.execute("INSERT INTO info_head(generation,scope_id,seq) VALUES('gen','scope',17)")
    key, wrong = tmp_path / "approved", tmp_path / "unrelated"
    private(key, os.urandom(32))
    private(wrong, os.urandom(32))
    volume = media / "copy"
    assert protect(home, volume, key) == 2
    before = [digest(home / name) for name in offline.STORES]
    sealed = digest(volume)
    monkeypatch.setattr(sys, "argv", ["offline", "verify-backup", str(volume), str(scratch), str(key)])
    capsys.readouterr()
    tool.main()
    assert capsys.readouterr().out.strip() == "2 files verified by a temporary restore. No home activated."
    assert not list(scratch.iterdir())
    with pytest.raises(ValueError, match="Wrong key"):
        tool.verify_backup(volume, scratch, wrong)
    assert not list(scratch.iterdir())
    assert digest(volume) == sealed
    with pytest.raises(ValueError, match="scratch"):
        tool.verify_backup(volume, home, key)
    unsafe = media / "staging"
    unsafe.mkdir()
    with pytest.raises(ValueError, match="scratch"):
        tool.verify_backup(volume, unsafe, key)
    # An intact encrypted envelope still has to pass the full schema check.
    _edited(volume, key, lambda items: items.update({"aimi.information.sqlite3": b"invalid database"}))
    with pytest.raises(ValueError, match="integrity or schema"):
        tool.verify_backup(volume, scratch, key)
    assert not list(scratch.iterdir())
    assert [digest(home / name) for name in offline.STORES] == before


def test_verified_v24_store_upgrades_without_recreating_evidence(tmp_path):
    path = tmp_path / "legacy.sqlite"
    src = Path(__file__).parents[1] / "migrations/v24_initial.sql"
    with closing(sqlite3.connect(path, isolation_level=None)) as db:
        db.executescript(src.read_text("utf8"))
        db.executescript(
            "CREATE TABLE alembic_version(version_num VARCHAR(32) PRIMARY KEY);INSERT INTO alembic_version VALUES('v24_initial');"
        )
        db.executescript((Path(__file__).parents[2] / "fixtures/db/evidence.sql").read_text("utf8"))
        assert len(_declared_objects(PREVIOUS)) == 168
    for _ in range(2):
        with closing(initialize(path, create=False)) as db:
            assert db.execute("SELECT version_num FROM alembic_version").fetchone()[0] == REVISION
            assert db.execute("SELECT id FROM dt_decision").fetchone()[0] == "decision"
            assert db.execute("SELECT COUNT(*) FROM dt_adversary_run").fetchone()[0] == 0


@pytest.fixture
def archived(setup):
    home, volume, key = setup
    art = home / "content/pkg/model.glb"
    art.parent.mkdir()
    art.write_bytes(b"synthetic local model")
    with closing(initialize(home / "aimi.sqlite")) as db:
        db.executescript("""
          INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
             VALUES('admin','admin','Admin','!disabled',0,0);
          INSERT INTO core_role VALUES('PLATFORM_ADMIN','Admin','global');
          INSERT INTO core_permission VALUES('core.archive.manage','Manage archives');
          INSERT INTO core_role_permission VALUES('PLATFORM_ADMIN','core.archive.manage');
          INSERT INTO core_role_assignment(id,user_id,role_code,granted_at)
             VALUES('grant-admin','admin','PLATFORM_ADMIN',0);
        """)
        db.execute(
            """INSERT INTO dt_asset VALUES ('pkg','model','example','model.glb',?,
                      'tester','local','pending','{}','{}','model')""",
            (digest(art),),
        )
    store = ArchiveStore(home / "aimi.sqlite", "admin")
    archive = store.create("scope")["id"]
    with closing(readonly(home / "aimi.sqlite")) as db:
        snapshot = db.execute(
            "SELECT content_digest FROM core_archive_content WHERE archive_id=? AND file_key='snapshot.sqlite3'",
            (archive,),
        ).fetchone()[0]
    return home, volume, key, art, store.blobs.blob(snapshot), archive


def _edited(volume, key, edit, *, inventory=None):
    """Build a valid disposable volume containing an inconsistent application snapshot."""
    decrypted = io.BytesIO()
    with volume.open("rb") as src:
        offline.transform(src, decrypted, key.read_bytes(), encrypt=False)
    with zipfile.ZipFile(decrypted) as archive:
        items = {name: archive.read(name) for name in archive.namelist() if name != offline.CATALOGUE}
    edit(items)
    catalogue = {k: hashlib.sha256(v).hexdigest() for k, v in items.items()}
    plain = io.BytesIO()
    with zipfile.ZipFile(plain, "w") as archive:
        for name, content in items.items():
            archive.writestr(name, content)
        archive.writestr(offline.CATALOGUE, inventory(catalogue) if inventory else json.dumps(catalogue))
    plain.seek(0)
    with volume.open("wb") as out:
        offline.transform(plain, out, key.read_bytes(), encrypt=True)


def test_round_trip_verifies_noninitial_archive_and_all_pins(archived, tmp_path):
    home, volume, key, art, blob, archive = archived
    count = protect(home, volume, key)
    restored = tmp_path / "verified"
    assert recover(volume, restored, key) == count
    assert digest(restored / art.relative_to(home)) == digest(art)
    assert digest(restored / blob.relative_to(home)) == digest(blob)
    assert ArchiveStore(restored / "aimi.sqlite", "admin").verify(archive)["id"] == archive


@pytest.mark.parametrize(
    "change", ["missing_art", "changed_art", "extra_file", "missing_blob", "changed_blob", "orphan_blob"]
)
def test_reject_inconsistent_pins_before_publication(archived, tmp_path, change):
    home, volume, key, art, blob, _ = archived
    protect(home, volume, key)
    original = volume.read_bytes()
    which = art if change.endswith("art") else blob
    if change == "extra_file":
        which = art.with_name("unregistered.glb")
    elif change == "orphan_blob":
        which = blob.with_name("b" * 64)
    member = which.relative_to(home).as_posix()

    def edit(files):
        if change.startswith("missing"):
            del files[member]
        else:
            files[member] = b"unregistered content"

    _edited(volume, key, edit)
    candidate = tmp_path / "candidate"
    with pytest.raises(ValueError):
        recover(volume, candidate, key)
    assert not candidate.exists()
    if change.startswith("missing"):
        which.unlink()
    else:
        which.write_bytes(b"unregistered content")
    volume.write_bytes(original)
    fresh = volume.with_name("new")
    with pytest.raises(ValueError):
        protect(home, fresh, key)
    assert not fresh.exists() and volume.read_bytes() == original
    assert (home / "aimi.sqlite").is_file()


@pytest.mark.parametrize(
    "mutation",
    [
        "DROP TRIGGER info_rollup",
        "DROP INDEX info_order; CREATE INDEX info_order ON info_record(generation)",
        "ALTER TABLE info_record ADD COLUMN extra TEXT",
        "INSERT INTO info_bucket VALUES('gen','A','active',0,1,3)",
        "UPDATE info_head SET scope_id='wrong'",
        "PRAGMA user_version=99",
    ],
)
def test_reject_companion_schema_rollup_or_scope_drift(setup, mutation):
    home, volume, key = setup
    with closing(sqlite3.connect(home / offline.STORES[1], isolation_level=None)) as db:
        db.executescript(mutation)
    with pytest.raises(ValueError, match="information store|Information store"):
        protect(home, volume, key)
    assert not volume.exists()


def test_legacy_companion_is_verified_without_upgrading_the_original(setup, tmp_path):
    home, volume, key = setup
    with closing(sqlite3.connect(home / offline.STORES[1], isolation_level=None)) as db:
        db.executescript(
            "DROP TRIGGER info_rollup; DROP TABLE info_bucket; DROP INDEX info_window; PRAGMA user_version=1;"
        )
    protect(home, volume, key)
    restored = tmp_path / "copy"
    recover(volume, restored, key)
    with closing(readonly(home / offline.STORES[1])) as old:
        assert old.execute("PRAGMA user_version").fetchone()[0] == 1
    with opened(restored / offline.STORES[0]) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT seq FROM info_head").fetchone()[0] == 17


def test_companion_restore_rejects_equivalent_name_with_missing_constraints(setup, tmp_path):
    home, volume, key = setup
    protect(home, volume, key)
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript("CREATE TABLE info_head(generation TEXT); PRAGMA user_version=2;")
        fake = db.serialize()
    _edited(volume, key, lambda items: items.update({offline.STORES[1]: fake}))
    with pytest.raises(ValueError, match="information store schema"):
        recover(volume, tmp_path / "invalid", key)
    assert not (tmp_path / "invalid").exists()


def test_duplicate_inventory_and_nonportable_names(setup, tmp_path):
    home, volume, key = setup
    protect(home, volume, key)
    original = volume.read_bytes()
    _edited(
        volume,
        key,
        lambda items: None,
        inventory=lambda data: '{"aimi.sqlite":"duplicate",' + json.dumps(data)[1:],
    )
    with pytest.raises(ValueError, match="Duplicate"):
        recover(volume, tmp_path / "failed", key)
    for name in ("content/CON.txt", "archives", "content/../outside", "content//alias"):
        volume.write_bytes(original)
        _edited(volume, key, lambda items: items.update({name: b"bad"}))
        with pytest.raises(ValueError, match="member"):
            recover(volume, tmp_path / "failed", key)
    assert not (tmp_path / "failed").exists() and not (tmp_path / "outside").exists()


def test_failures_leave_original_and_last_verified_copy_untouched(setup, tmp_path, monkeypatch):
    home, volume, key = setup
    protect(home, volume, key)
    original = volume.read_bytes()
    old = digest(home / offline.STORES[0])
    before = set(tmp_path.iterdir())
    fresh = volume.with_name("failed")
    candidate = tmp_path / "restore"

    def failure(*args, **kwargs):
        raise OSError("injected storage failure")

    for module, name in [(offline, "check_space"), (offline, "online_backup"), (os, "link")]:
        with monkeypatch.context() as patch:
            patch.setattr(module, name, failure)
            with pytest.raises(OSError, match="injected"):
                protect(home, fresh, key)
        assert not fresh.exists() and list(volume.parent.iterdir()) == [volume]
    for module, name in [
        (offline, "check_space"),
        (offline, "_validate"),
        (offline, "_end_recovered_sessions"),
        (Path, "rename"),
    ]:
        with monkeypatch.context() as patch:
            patch.setattr(module, name, failure)
            with pytest.raises(OSError, match="injected"):
                recover(volume, candidate, key)
        assert not candidate.exists() and set(tmp_path.iterdir()) == before
    assert digest(home / offline.STORES[0]) == old and volume.read_bytes() == original
    assert recover(volume, candidate, key) == 4


def test_concurrent_change_or_destination_creation_never_overwrites(setup, tmp_path, monkeypatch):
    home, volume, key = setup
    real = offline._validate
    art = home / "content/bytes"

    def change(*args):
        real(*args)
        art.write_bytes(b"changed during backup")

    with monkeypatch.context() as patch:
        patch.setattr(offline, "_validate", change)
        with pytest.raises(ValueError, match="changed during backup"):
            protect(home, volume, key)
    assert not volume.exists()
    protect(home, volume, key)
    target = tmp_path / "concurrent"

    def compete(*args):
        real(*args)
        target.mkdir()
        (target / "keep").write_bytes(b"other operation")

    monkeypatch.setattr(offline, "_validate", compete)
    with pytest.raises(ValueError, match="destination"):
        recover(volume, target, key)
    assert (target / "keep").read_bytes() == b"other operation"
    assert not (target / "aimi.sqlite").exists()


def test_safe_operational_errors_and_orphaned_sidecars(setup, tmp_path, monkeypatch):
    home, volume, key = setup

    def no_space(*args):
        raise offline.ArchiveError("sensitive catalogue entry", 507, "INSUFFICIENT_STORAGE")

    with monkeypatch.context() as patch:
        patch.setattr(offline, "check_space", no_space)
        with pytest.raises(ValueError, match="Insufficient space") as failure:
            protect(home, volume, key)
        assert "sensitive" not in str(failure.value)
    assert not volume.exists()
    with volume.open("wb") as dst:
        offline.transform(io.BytesIO(b"wrong archive format"), dst, key.read_bytes(), encrypt=True)
    with pytest.raises(ValueError, match="damaged recovery archive"):
        recover(volume, tmp_path / "failed", key)
    assert not (tmp_path / "failed").exists()
    (home / offline.STORES[1]).unlink()
    (home / (offline.STORES[1] + "-wal")).write_bytes(b"retained sidecar")
    with pytest.raises(ValueError, match="missing"):
        protect(home, volume.with_name("retry"), key)


def test_archive_manifest_pins_must_agree_with_the_frozen_snapshot(archived):
    home, volume, key, _, _, archive = archived
    with closing(initialize(home / offline.STORES[0])) as db:
        db.execute(
            """UPDATE core_archive SET manifest_json=json_set(manifest_json,'$.evidence',json('{}'))
            WHERE id=?""",
            (archive,),
        )
    with pytest.raises(ValueError, match="archive evidence"):
        protect(home, volume, key)
    assert not volume.exists()
