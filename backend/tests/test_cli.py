"""Exercise command dispatch with real files and no operator home or accounts."""

import json
import shutil
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

import pytest

from aimi.cli import backup, main
from aimi.core.verification.__main__ import main as verify_round


@pytest.mark.parametrize("kind", ["empty", "blank_database", "foreign", "corrupt", "absent"])
def test_backup_requires_an_existing_admitted_store(tmp_path, monkeypatch, capsys, kind):
    db = tmp_path / "other.sqlite"
    if kind == "empty":
        db.touch()
    elif kind == "corrupt":
        db.write_bytes(b"not a SQLite store")
    elif kind != "absent":
        with closing(sqlite3.connect(db)) as conn:
            conn.execute("PRAGMA user_version=20300")
            if kind == "foreign":
                conn.execute("CREATE TABLE unrelated(id INTEGER PRIMARY KEY)")
    original = db.read_bytes() if db.exists() else None
    monkeypatch.setattr(
        backup, "getpass", lambda _: pytest.fail("No account query before database admission")
    )
    with pytest.raises(SystemExit) as rejected:
        main(["backup", "--db", str(db), "--actor", "admin"])
    assert rejected.value.code == 2
    error = capsys.readouterr().err
    assert "database" in error.lower() and "Traceback" not in error
    assert (db.read_bytes() if db.exists() else None) == original
    assert not (tmp_path / "archives").exists()


def test_migration_command_safe_retry_and_output(tmp_path, capsys):
    template = Path(__file__).parents[2] / "fixtures" / "legacy"
    source = tmp_path / "legacy source.sqlite"
    target = tmp_path / "demo result" / "aimi.sqlite"
    shutil.copytree(template / "content", tmp_path / "content")
    with closing(sqlite3.connect(source)) as db:
        db.executescript((template / "v23.sql").read_text(encoding="utf8"))
    prior = source.read_bytes()
    command = ["migrate", "--source", str(source), "--target", str(target)]
    assert main(command) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["data_origin"] == "synthetic" and len(report["scope_generations"]) == 2
    assert report["source_counts"]["dt_outcome"] == 3 and report["counts"]["dt_outcome"] == 2
    converted = target.read_bytes()
    with pytest.raises(SystemExit) as refusal:
        main(command)
    assert refusal.value.code == 2 and "unused target" in capsys.readouterr().err
    assert source.read_bytes() == prior and target.read_bytes() == converted


def test_verifier_command_refuses_unreadable_or_malformed_packets(tmp_path, monkeypatch, capsys):
    report = tmp_path / "round.json"
    for value in (None, "{", "[]", '{"build":"a","build":"b"}'):
        if value is not None:
            report.write_text(value)
        monkeypatch.setattr(sys, "argv", ["review", str(report)])
        with pytest.raises(SystemExit) as refusal:
            verify_round()
        message = capsys.readouterr()
        assert refusal.value.code == 2 and message.err and not message.out
