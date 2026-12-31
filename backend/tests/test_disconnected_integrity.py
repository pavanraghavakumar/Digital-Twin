"""Guard the disconnected rehearsal's evidence and build selection on local fixtures."""

import os
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from aimi.core.db import initialize
from aimi.core.offline import private, protect, recover
from aimi.dt.information.storage import opened


@pytest.fixture
def drill(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).parents[2] / "tools"))
    import rehearse_disconnected

    return rehearse_disconnected


def test_browser_input_excludes_unrelated_and_changed_files(drill, tmp_path, monkeypatch):
    web = tmp_path / "candidate"
    web.mkdir()
    public = tmp_path / "frontend" / "public"
    public.mkdir(parents=True)
    monkeypatch.setattr(drill.offline, "ROOT", tmp_path)
    (web / "index.html").write_text('<app-root></app-root><script src="main-aBc_D-E.js"></script>', "utf8")
    (web / "main-aBc_D-E.js").write_text('import "./chunk-C1.js"', "utf8")
    with pytest.raises(ValueError, match="unavailable"):
        drill.offline.check_browser_input(web)
    (web / "chunk-C1.js").write_text("export const count = 1", "utf8")
    (web / "preview.txt").write_text("training", "utf8")
    (public / "preview.txt").write_text("training", "utf8")
    drill.offline.check_browser_input(web)
    (web / "credentials.json").write_text("{}", "utf8")
    with pytest.raises(ValueError, match="Unexpected browser content"):
        drill.offline.check_browser_input(web)
    (web / "credentials.json").unlink()
    (web / "preview.txt").write_text("changed", "utf8")
    with pytest.raises(ValueError, match="Unexpected browser content"):
        drill.offline.check_browser_input(web)
    key = web / "signing"
    private(key, os.urandom(32))
    with pytest.raises(ValueError, match="Keep keys outside"):
        drill.offline.prepare(tmp_path / "media", key, web=web)
    assert not (tmp_path / "media").exists()


@pytest.mark.parametrize("store", [0, 1])
def test_recovery_comparison_catches_changed_text_after_embedded_nul(drill, tmp_path, store):
    for name in drill.STORES:
        with closing(sqlite3.connect(tmp_path / name, isolation_level=None)) as db:
            db.execute('CREATE TABLE "records" (id INTEGER PRIMARY KEY, note TEXT) STRICT')
            db.execute("INSERT INTO records VALUES(1, ?)", ("observed\0first",))
            db.execute("CREATE TABLE totals (id TEXT PRIMARY KEY, v BLOB) WITHOUT ROWID")
            db.execute("INSERT INTO totals VALUES('one', ?)", (b"\x00\xff",))
    initial = drill.store_content(tmp_path)
    with closing(sqlite3.connect(tmp_path / drill.STORES[store], isolation_level=None)) as db:
        db.execute("UPDATE records SET note=?", ("observed\0second",))
        assert drill.store_content(tmp_path) != initial
        db.execute("UPDATE records SET note=?", ("observed\0first",))
        assert drill.store_content(tmp_path) == initial
        db.execute("UPDATE totals SET v=?", (b"\x00\x01",))
        assert drill.store_content(tmp_path) != initial


def test_rehearsal_checks_key_rotation_and_keeps_previous_backup(drill, tmp_path):
    home = tmp_path / "source"
    restored = tmp_path / "restored"
    scratch = tmp_path / "scratch"
    backup = tmp_path / "copies" / "one.enc"
    key = tmp_path / "keys" / "first"
    for folder in (home, scratch, backup.parent, key.parent):
        folder.mkdir()
    private(key, os.urandom(32))
    with closing(initialize(home / drill.STORES[0])) as db:
        db.executescript((drill.offline.ROOT / "fixtures/db/evidence.sql").read_text("utf8"))
    with opened(home / drill.STORES[0]) as db:
        db.execute("INSERT INTO info_head(generation,scope_id,seq) VALUES('gen','scope',17)")
    protect(home, backup, key)
    recover(backup, restored, key)
    sealed = backup.read_bytes()
    expected = drill.store_content(restored)
    drill.check_rotation(tmp_path, restored, backup, key, scratch)
    assert drill.store_content(restored) == expected
    assert backup.read_bytes() == sealed
    assert not list(scratch.iterdir())
    assert drill.offline.verify_backup(backup, scratch, key) == 2


def test_rotation_fails_if_denial_is_ambiguous_or_scratch_is_dirty(drill, tmp_path, monkeypatch):
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(drill.offline, "verify_backup", lambda *args: 2)
    with pytest.raises(RuntimeError, match="accepted"):
        drill.check_wrong_key(tmp_path / "backup", scratch, tmp_path / "key")

    def fail(*args):
        raise ValueError("Insufficient space")

    monkeypatch.setattr(drill.offline, "verify_backup", fail)
    with pytest.raises(ValueError, match="Insufficient space"):
        drill.check_wrong_key(tmp_path / "backup", scratch, tmp_path / "key")

    def leak(*args):
        (scratch / "unexpected").touch()
        raise ValueError("Wrong key or altered recovery volume.")

    monkeypatch.setattr(drill.offline, "verify_backup", leak)
    with pytest.raises(RuntimeError, match="retained"):
        drill.check_wrong_key(tmp_path / "backup", scratch, tmp_path / "key")
