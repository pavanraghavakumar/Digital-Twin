"""Concurrent first access to a new information store, including WAL negotiation."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace

import pytest

from aimi.core.http import Problem
from aimi.dt.information import storage


def test_first_readers_share_one_complete_schema(tmp_path):
    barrier = Barrier(6, timeout=30)

    def read(path):
        barrier.wait()
        with storage.opened(path) as db:
            assert db.execute("PRAGMA user_version").fetchone()[0] == 2
            assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
            assert db.execute("SELECT * FROM info_source").fetchall() == []
            assert db.execute("PRAGMA quick_check").fetchone()[0] == "ok"

    with ThreadPoolExecutor(6) as pool:
        for attempt in range(4):
            list(pool.map(read, [tmp_path / f"main-{attempt}.sqlite"] * 6))


def busy():
    error = sqlite3.OperationalError("busy")
    error.sqlite_errorcode = sqlite3.SQLITE_BUSY_RECOVERY
    return error


def test_busy_during_setup_retries_but_caller_errors_are_never_replayed(tmp_path, monkeypatch):
    original = storage.connect
    calls = []

    def connect(path):
        calls.append(path)
        if len(calls) == 1:
            raise busy()
        return original(path)

    monkeypatch.setattr(storage, "connect", connect)
    failure = busy()
    with pytest.raises(sqlite3.OperationalError) as error, storage.opened(tmp_path / "main.sqlite") as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        raise failure
    assert error.value is failure
    assert len(calls) == 2
    with pytest.raises(sqlite3.ProgrammingError):
        db.execute("SELECT 1")


def test_persistent_busy_is_bounded_and_other_errors_are_not_retried(tmp_path, monkeypatch):
    path = tmp_path / "main.sqlite"
    clock = iter((0, 6, 7))
    monkeypatch.setattr(storage, "time", SimpleNamespace(monotonic=lambda: next(clock)))
    failure = busy()

    def unavailable(_):
        raise failure

    monkeypatch.setattr(storage, "connect", unavailable)
    with pytest.raises(Problem) as error, storage.opened(path):
        pytest.fail("A busy journal must not be exposed")
    assert error.value.status == 503 and error.value.code == "INFORMATION_BUSY"
    failure = sqlite3.OperationalError("unrelated")
    with pytest.raises(sqlite3.OperationalError) as original, storage.opened(path):
        pytest.fail("An invalid journal must not be exposed")
    assert original.value is failure
