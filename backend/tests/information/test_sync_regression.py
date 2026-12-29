"""Exercise the interactive WAL policy on a disposable, file-backed journal."""

import sqlite3
from contextlib import closing, contextmanager
from types import SimpleNamespace

import pytest

from aimi.core.db import check_pragmas
from aimi.dt.information import connections, storage
from tests.information.test_batch_performance import NOW, report, source, submit

pytestmark = pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")


def busy_deadline(journal, monkeypatch):
    """Advance maintenance's clock only, as if each wait saw another small commit."""
    clock = [1.0]

    def more_data(delay):
        assert 0 < delay <= 0.151
        clock[0] += delay
        journal.last_commit = clock[0]

    with monkeypatch.context() as patch:
        patch.setattr(connections, "time", SimpleNamespace(monotonic=lambda: clock[0]))
        patch.setattr(journal.changed, "wait", more_data)
        previous = journal.pending
        journal.after_commit(16)
        assert journal.pending is not previous
        status = journal.pending.result(timeout=5)
    assert clock[0] == pytest.approx(2.0)
    return tuple(status)


def test_hot_small_journal_defers_copies_without_deferring_publication(tmp_path, monkeypatch):
    main = tmp_path / "main.sqlite3"
    with closing(connections.JournalConnections(storage.path_for(main))) as journal:
        with storage.opened(main, journal) as writer, storage.opened(main) as reader:
            source(writer, "office")
            writer.execute("PRAGMA wal_autocheckpoint=4000")
            writer.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
            previous = 0
            for i in range(2):
                row = report(f"row-{i}", at=NOW - 1 + i, status="available", area="DESK", x_m=i, y_m=20)
                submit(writer, [row])
                busy, frames, copied = busy_deadline(journal, monkeypatch)
                assert not busy and frames > previous and copied == 0
                previous = frames
                # Other connections must see each full receipt before any WAL copy.
                for table in ("info_report", "info_state_log", "info_audit", "info_change"):
                    assert reader.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == i + 1
            assert writer.execute("PRAGMA wal_autocheckpoint").fetchone()[0] == 4000
            check_pragmas(writer)
            # Even a single subsequent commit schedules a copy after quiet.
            pending = journal.pending
            journal.after_commit(1)
            assert journal.pending is not pending
            assert tuple(journal.pending.result(timeout=5)) == (0, previous, previous)
    with storage.opened(main) as reopened:
        assert reopened.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert reopened.execute("SELECT seq FROM info_head").fetchone()[0] == 2


def test_hot_journal_copies_at_pressure_and_respects_a_pinned_snapshot(tmp_path, monkeypatch):
    main = tmp_path / "main.sqlite3"
    with closing(connections.JournalConnections(storage.path_for(main))) as journal:
        with storage.opened(main, journal) as writer, storage.opened(main) as reader:
            source(writer, "office")
            reader.execute("BEGIN")
            assert not reader.execute("SELECT * FROM info_report").fetchall()
            submit(writer, [report("entry", status="limited")])
            # Exercise the pressure boundary with the actual number of frames.
            frames = writer.execute("PRAGMA wal_checkpoint(NOOP)").fetchone()[1]
            assert frames > 0
            monkeypatch.setattr(connections, "INTERACTIVE_CHECKPOINT_FRAMES", frames)
            busy, total, copied = busy_deadline(journal, monkeypatch)
            assert not busy and total == frames and 0 < copied < frames
            assert not reader.execute("SELECT * FROM info_report").fetchall()
            reader.rollback()
            assert busy_deadline(journal, monkeypatch) == (0, frames, frames)
            assert reader.execute("SELECT count(*) FROM info_report").fetchone()[0] == 1
            check_pragmas(writer)


@pytest.mark.parametrize("action", ["bulk", "shutdown", "quiet"])
def test_pressure_check_rechecks_activity_after_opening_the_store(tmp_path, monkeypatch, action):
    main = tmp_path / "main.sqlite3"
    with closing(connections.JournalConnections(storage.path_for(main))) as journal:
        with storage.opened(main, journal) as writer:
            source(writer, "office")
            submit(writer, [report("entry", status="available")])
            borrow = journal.maintenance.borrow

            @contextmanager
            def interrupt():
                with borrow() as db:
                    if action == "bulk":
                        journal.after_commit(1000)
                    elif action == "quiet":
                        with journal.lock:
                            journal.last_commit = 0
                    else:
                        # close() signals first, then waits for this worker.
                        with journal.changed:
                            journal.stopping = True
                            journal.changed.notify()
                    yield db

            monkeypatch.setattr(journal.maintenance, "borrow", interrupt)
            busy, frames, copied = busy_deadline(journal, monkeypatch)
            assert not busy and frames == copied > 0
            check_pragmas(writer)
