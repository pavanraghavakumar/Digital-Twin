"""Disposable journal checks. Use pytest -q -s on this file to print the commit measurements."""

import json
import sqlite3
from statistics import median
from time import perf_counter_ns

import pytest

from aimi.dt.information import fusion, storage
from aimi.dt.picture.common import encoded
from tests.information.test_batch_performance import NOW, assert_replay, report, source, submit
from tests.information.test_batch_performance import journal as journal


def test_repeated_claims_preserve_canonical_values_and_signed_coordinates(journal, monkeypatch):
    calls = []

    def observe(value):
        if isinstance(value, dict):
            calls.append(value)
        return encoded(value)

    inputs = [
        dict(area="North", status="available"),
        dict(area="South", status="limited"),
        dict(area="West", x_m=-0.0, y_m=0.0),
        dict(area="West", x_m=0.0, y_m=-0.0),
    ]
    rows = [report(f"n-{i}", f"K-{i}", **inputs[i % 4]) for i in range(32)]
    with monkeypatch.context() as patch:
        patch.setattr(fusion, "encoded", observe)
        _, result = submit(journal, rows)
    assert [item for item in calls if "status" in item] == inputs[:2]
    assert [r[0] for r in journal.execute("SELECT claims_json FROM info_report ORDER BY seq")] == [
        encoded(row["values"]) for row in rows
    ]
    assert_replay(journal, result["items"])


def watch_winners(db):
    db.execute("CREATE TEMP TABLE mutations(action TEXT,field TEXT)")
    for action, row in (("INSERT", "NEW"), ("UPDATE", "NEW"), ("DELETE", "OLD")):
        db.execute(f"""CREATE TEMP TRIGGER watch_{action} AFTER {action} ON info_winner
                    BEGIN INSERT INTO mutations VALUES ('{action}',{row}.field); END""")


@pytest.mark.parametrize("other", [False, True])
def test_partial_and_late_reports_preserve_winners_but_publish_every_change(journal, other):
    db = journal
    _, initial = submit(db, [report("base", at=NOW - 5, status="available", area="A", capacity=20)])
    if other:
        source(db, "partner")
    watch_winners(db)
    _, changed = submit(db, [report("fresh", at=NOW - 1, status="limited")])
    late = report("late", at=NOW - 2, sid="partner" if other else "office", status="unavailable")
    _, arrived = submit(db, [late, late])
    assert arrived["accepted"] == arrived["duplicated"] == 1
    assert [tuple(r) for r in db.execute("SELECT * FROM mutations")] == [("UPDATE", "status")]
    assert dict(db.execute("SELECT field,report_id FROM info_winner")) == {
        "area": initial["items"][0]["id"],
        "capacity": initial["items"][0]["id"],
        "status": changed["items"][0]["id"],
    }
    record = db.execute("SELECT * FROM info_record").fetchone()
    assert record["version"] == 3 and record["has_conflict"] == other
    assert [r[0] for r in db.execute("SELECT seq FROM info_change ORDER BY seq")] == [1, 2, 3]
    audit = db.execute("SELECT details FROM info_audit WHERE seq=3").fetchone()
    assert json.loads(audit["details"])["duplicated"] == 1
    assert_replay(db, initial["items"] + changed["items"] + arrived["items"])


def test_withdrawal_and_detached_points_are_atomic(journal):
    db = journal
    base = report("base", at=NOW - 5, area="A", x_m=2, y_m=3, capacity=10, status="limited")
    _, initial = submit(db, [base])
    watch_winners(db)
    move = report("move", at=NOW - 2, area="B")
    db.execute("""CREATE TEMP TRIGGER fail_publish BEFORE INSERT ON info_audit
                BEGIN SELECT RAISE(ABORT,'audit interrupted'); END""")
    with pytest.raises(sqlite3.IntegrityError, match="audit interrupted"):
        submit(db, [move])
    assert not db.execute("SELECT * FROM mutations").fetchall()
    assert db.execute("SELECT count(*) FROM info_winner").fetchone()[0] == 5
    assert db.execute("SELECT count(*) FROM info_report").fetchone()[0] == 1
    assert db.execute("SELECT seq FROM info_head").fetchone()[0] == 1
    db.execute("DROP TRIGGER fail_publish")
    _, moved = submit(db, [move])
    _, amended = submit(db, [report("fix", correction=initial["items"][0]["id"], status="available")])
    assert sorted(tuple(r) for r in db.execute("SELECT * FROM mutations")) == [
        ("DELETE", "capacity"),
        ("DELETE", "x_m"),
        ("DELETE", "y_m"),
        ("UPDATE", "area"),
        ("UPDATE", "status"),
    ]
    assert dict(db.execute("SELECT field,report_id FROM info_winner")) == {
        "area": moved["items"][0]["id"],
        "status": amended["items"][0]["id"],
    }
    assert_replay(db, initial["items"] + moved["items"] + amended["items"])
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


@pytest.mark.parametrize("mode", ["full", "partial", "alternating"])
def test_commit_probe(tmp_path, mode):
    """Count SQLite work over four commits. Wall time and WAL size are observations only."""
    width = 192

    def rows(turn):
        for i in range(width):
            values = {"status": ("available", "limited", "unavailable")[i % 3]}
            if not turn or mode == "full":
                values["area"] = ("A", "B", "C")[i % 3]
            if not turn and mode != "full":
                values.update(name="West", capacity=10, work_minutes=45, x_m=1.0, y_m=0.0)
            sid = "other" if turn % 2 and mode == "alternating" else "office"
            yield report(f"n-{turn}-{i}", f"CASE-{i:05}", at=NOW - 200 + turn, sid=sid, **values)

    with storage.opened(tmp_path / "qa.sqlite3", bulk=True) as db:
        source(db, "office")
        if mode == "alternating":
            source(db, "other")
        assert submit(db, list(rows(0)))[1]["accepted"] == width
        assert db.execute("PRAGMA synchronous").fetchone()[0] == 2
        db.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()
        start = db.total_changes
        times, samples = [], []
        frames = 0
        for turn in range(1, 5):
            batch = list(rows(turn))
            began = perf_counter_ns()
            _, result = submit(db, batch)
            times.append((perf_counter_ns() - began) / 1e6)
            assert result["accepted"] == width
            frames += db.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()[1]
            samples.extend(result["items"][:: width // 3])
        changes = db.total_changes - start
        print(f"{mode} rows={4 * width} changes={changes} frames={frames} median_ms={median(times):.2f}")
        assert_replay(db, samples)
        assert db.execute("SELECT count(*) FROM info_state_log").fetchone()[0] == 5 * width
        assert db.execute("SELECT count(*) FROM info_audit").fetchone()[0] == 5
        assert db.execute("SELECT count(*) FROM info_change").fetchone()[0] == 5
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
