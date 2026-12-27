"""Use a controlled clock to distinguish late acknowledgements from lost work."""

import sqlite3
import sys
from concurrent.futures import Future
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import scale_information as scale  # noqa: E402
import soak_information as soak  # noqa: E402


def test_capacity_reconciles_out_of_order_receipts_and_rejects_same_count_substitution(tmp_path):
    path = scale.path_for(tmp_path / "aimi.sqlite")
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE info_report(generation,seq,native_id,id,record_id,source_id);
            CREATE TABLE info_record(generation,id);
            INSERT INTO info_record VALUES('g','rec1'),('g','rec2');
            INSERT INTO info_report VALUES
                ('g',2,'e1','a','rec1','s'), ('g',3,'e2','b','rec2','s'), ('g',4,'e3','c','rec2','s');
        """)
        ledger = scale.Receipts()
        db.row_factory = sqlite3.Row
        items = db.execute("SELECT * FROM info_report ORDER BY seq").fetchall()
        ledger.remember(dict(seq=4, accepted=1, items=items[2:]))
        ledger.remember(dict(seq=3, accepted=2, items=items[:2]))
        assert ledger.verify(tmp_path, "g", "s", 2) == dict(receipts=3, batches=2, entities=2, integrity=True)
        with pytest.raises(AssertionError):
            ledger.verify(tmp_path, "g", "other", 2)
        db.execute("UPDATE info_report SET id='unexpected' WHERE seq=3")
        db.commit()
        with pytest.raises(AssertionError):
            ledger.verify(tmp_path, "g", "s", 2)


def test_resource_floor_stops_capacity_runs(tmp_path, monkeypatch):
    monkeypatch.setattr(scale.shutil, "disk_usage", lambda home: SimpleNamespace(free=1024**3 - 1))
    with pytest.raises(RuntimeError, match="headroom"):
        scale.check_headroom(tmp_path)
    monkeypatch.setattr(scale.shutil, "disk_usage", lambda home: SimpleNamespace(free=1024**3))
    monkeypatch.setattr(scale.psutil, "virtual_memory", lambda: SimpleNamespace(available=220 * 1024**2 - 1))
    with pytest.raises(RuntimeError, match="headroom"):
        scale.check_headroom(tmp_path)


def test_change_and_audit_reconciliation_detects_substitution_and_keeps_the_bounded_tail(tmp_path, monkeypatch):
    monkeypatch.setattr(scale, "MAX_BACKLOG", 1)
    ledger = scale.Receipts()
    for seq in (3, 2):
        item = dict(seq=seq, native_id=f"input-{seq}", id=f"report-{seq}", record_id=f"r{seq}")
        ledger.remember(dict(seq=seq, accepted=1, items=[item], operation_id=f"write-{seq}"))
    with closing(sqlite3.connect(scale.path_for(tmp_path / "aimi.sqlite"), isolation_level=None)) as db:
        db.executescript("""
            CREATE TABLE info_change(generation,seq,operation_id,predecessor,ids_json,topic);
            CREATE TABLE info_audit(generation,seq,operation_id,details,action);
            CREATE TABLE info_state_log(generation);
            INSERT INTO info_change VALUES ('g',3,'write-3',2,'["r3"]','information.reports.received');
            INSERT INTO info_audit VALUES
                ('g',2,'write-2','{"accepted":1}','information.reports.received'),
                ('g',2,'retry','{"accepted":0}','information.reports.received'),
                ('g',3,'write-3','{"accepted":1}','information.reports.received');
            INSERT INTO info_state_log VALUES ('g'),('g'),('other');
        """)
        assert ledger.verify_publications(tmp_path, "g") == dict(
            audited_batches=2, retained_changes=1, history_rows=2
        )
        for sql in (
            "UPDATE info_audit SET operation_id='wrong'",
            "UPDATE info_change SET predecessor=1",
            """UPDATE info_change SET ids_json='["r2"]'""",
            "DELETE FROM info_change",
            "DELETE FROM info_state_log",
        ):
            with closing(sqlite3.connect(":memory:")) as original:
                db.backup(original)
                db.execute(sql)
                with pytest.raises((AssertionError, ValueError)):
                    ledger.verify_publications(tmp_path, "g")
                original.backup(db)


def test_load_sample_counts_only_pending_requests_and_the_operational_store(tmp_path):
    active, complete = Future(), Future()
    complete.set_result(None)
    (tmp_path / "aimi.sqlite").write_bytes(b"other")
    (tmp_path / "aimi.information.sqlite3").write_bytes(b"123")
    (tmp_path / "aimi.information.sqlite3-wal").write_bytes(b"45")
    row = scale.resource_sample(tmp_path, [scale.psutil.Process()], 0.5, {active, complete})
    assert row["elapsed_s"] == 0.5 and row["unfinished_batches"] == 1
    assert row["information_bytes"] == 5
    assert row["service_rss_bytes"] > 0 and row["service_cpu_seconds"] >= 0
    assert row["available_memory_bytes"] > 0


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE info_report SET native_id='other' WHERE seq=7",
        "UPDATE info_report SET record_id=23 WHERE seq=3",
        "UPDATE info_report SET source_id='other' WHERE seq=12",
        "UPDATE info_report SET id='wrong' WHERE seq=12",
        "UPDATE info_report SET seq=30 WHERE seq=13",
        "UPDATE info_audit SET operation_id='other'",
        "DELETE FROM info_state_log WHERE rowid=(SELECT min(rowid) FROM info_state_log WHERE generation=1)",
        "INSERT INTO info_report SELECT * FROM info_report WHERE seq=25",
        "INSERT INTO info_audit SELECT * FROM info_audit",
    ],
)
def test_soak_rejects_unreconciled_receipts_and_audit(change):
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript("""
            CREATE TABLE info_report(generation,seq,native_id,id,record_id,source_id);
            CREATE TABLE info_audit(generation,seq,operation_id,action);
            CREATE TABLE info_state_log(generation);
            INSERT INTO info_audit VALUES(1,27,'batch','information.reports.received');
            INSERT INTO info_report VALUES(2,3,'other','id',2,'other');
        """)
        items = [
            dict(seq=i, native_id=f"event-{i}", id=f"report-{i}", record_id=i)
            for i in range(3, 28)
        ]
        db.executemany(
            "INSERT INTO info_report VALUES(1,:seq,:native_id,:id,:record_id,'office')", items
        )
        db.execute("INSERT INTO info_state_log SELECT generation FROM info_report")
        expected = [(27, "office", "batch", soak.receipt_hash(items))]
        assert soak.verify_receipts(db, 1, expected) == 25
        db.execute(change)
        with pytest.raises(AssertionError):
            soak.verify_receipts(db, 1, expected)


class ImmediateWriters:
    def __init__(self, max_workers):
        assert max_workers == 4

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def submit(self, send, batch):
        reply = Future()
        try:
            reply.set_result(send(batch))
        except RuntimeError as exc:
            reply.set_exception(exc)
        return reply


def test_rate_window_preserves_late_failure_and_unsent_counts(monkeypatch):
    now = 0.0

    def advance(seconds):
        nonlocal now
        now += seconds

    def reply(actor, route, batch, version, retries):
        if batch["reports"] == "RATE-0":
            advance(0.045)
            raise RuntimeError("reports returned 429 INFORMATION_BUSY")
        if batch["reports"] == "RATE-99":
            advance(0.51)
        return dict(accepted=1000, duplicated=0, quarantined=0), {}

    monkeypatch.setattr(scale, "ThreadPoolExecutor", ImmediateWriters)
    monkeypatch.setattr(scale, "time", SimpleNamespace(perf_counter=lambda: now, sleep=advance))
    monkeypatch.setattr(scale, "timed", reply)
    monkeypatch.setattr(scale, "rows", lambda source, offset, count, prefix: prefix)
    trial = scale.offered_load(None, "office", 1000, 1)
    assert trial["scheduled"] == 100000
    assert trial["submitted"] == 97000
    assert trial["client_backpressure"] == 3000
    assert trial["errors"] == 1000
    assert trial["acknowledged_in_window"] == 95000
    assert trial["acknowledged_after_window"] == 1000
    assert trial["durable"] == 96000
    assert trial["drain_seconds"] == pytest.approx(0.5)
    assert trial["durable_per_second"] == pytest.approx(64000)
    assert not trial["met_offered_rate"]
