"""Keep live intake and early receipt replay independent of unrelated work."""

import sqlite3
from contextlib import closing
from types import SimpleNamespace

import pytest

from aimi.core.db import check_pragmas
from aimi.dt.information import queries, storage
from tests.information.test_batch_performance import NOW, report, source, submit


@pytest.mark.skipif(sqlite3.threadsafety != 3, reason="Serialized SQLite only")
def test_filtered_reads_do_not_take_or_shrink_the_bulk_writer(tmp_path):
    main = tmp_path / "exercise.sqlite"
    with closing(storage.JournalConnections(storage.path_for(main))) as pool:
        request = SimpleNamespace(
            scope={"state": {"information_journal": pool}},
            app=SimpleNamespace(state=SimpleNamespace(db_path=main)),
        )
        with storage.request_journal(request, bulk=True) as writer:
            source(writer, "office")
            submit(writer, [report("original", at=NOW - 1, area="West", status="limited")])
            assert writer.execute("PRAGMA cache_size").fetchone()[0] == -16384
        with storage.request_journal(request) as reader:
            assert reader is not writer
            assert reader.execute("PRAGMA cache_size").fetchone()[0] == -2000
            assert (
                reader.execute("SELECT status FROM info_record WHERE area='West'").fetchone()[0] == "limited"
            )
            assert writer.execute("PRAGMA cache_size").fetchone()[0] == -16384
            reader.execute("BEGIN")
            assert reader.execute("SELECT count(*) FROM info_report").fetchone()[0] == 1
            with storage.request_journal(request, bulk=True) as second:
                assert second is writer
                check_pragmas(second)
                submit(second, [report("update", status="available")])
            assert reader.execute("SELECT count(*) FROM info_report").fetchone()[0] == 1
            reader.rollback()
            assert reader.execute("SELECT status FROM info_record").fetchone()[0] == "available"
        with (
            pytest.raises(RuntimeError, match="aborted"),
            storage.request_journal(request, bulk=True) as failed,
        ):
            failed.execute("BEGIN IMMEDIATE")
            raise RuntimeError("aborted")
        with pytest.raises(sqlite3.ProgrammingError):
            failed.execute("SELECT 1")
        with storage.request_journal(request, bulk=True) as final:
            assert final.execute("SELECT count(*) FROM info_state_log").fetchone()[0] == 2
    for connection in (final, reader):
        with pytest.raises(sqlite3.ProgrammingError):
            connection.execute("SELECT 1")


def test_early_replay_does_not_scan_future_receipts(tmp_path):
    with storage.opened(tmp_path / "exercise.sqlite") as db:
        source(db, "office")
        _, first = submit(db, [report("early", at=NOW - 2, area="West", status="limited")])
        seq = first["items"][0]["seq"]
        j, _ = submit(db, [report("move", at=NOW - 1, area="East", status="available")])

        def replay():
            ticks = 0

            def watch():
                nonlocal ticks
                ticks += 1
                return 0

            db.set_progress_handler(watch, 10)
            try:
                view = queries.snapshot(j, (25, None), {"area": "West"}, as_of_seq=seq)
            finally:
                db.set_progress_handler(None, 0)
            assert view["total"] == 1 and view["items"][0]["status"] == "limited"
            return view, ticks

        original, initial = replay()
        j, _ = submit(
            db, [report(f"late-{i}", f"OTHER-{i}", area="West", status="available") for i in range(512)]
        )
        reopened, after = replay()
        assert reopened == original
        assert after <= initial + 20, (initial, after)
        assert queries.snapshot(j, (25, None), {"area": "West"}, as_of_seq=2)["total"] == 0
        assert queries.snapshot(j, (25, None), {"area": "West"})["total"] == 512
