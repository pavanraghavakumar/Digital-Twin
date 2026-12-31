"""Exercise live reads against the independent full receipt replay."""

from aimi.dt.information import fusion, queries
from tests.information.test_batch_performance import NOW, assert_replay, report, source, submit
from tests.information.test_batch_performance import journal as journal


def track_decodes(monkeypatch):
    seen = []
    decode = fusion._claim

    def count(row):
        seen.append(row["native_id"])
        return decode(row)

    monkeypatch.setattr(fusion, "_claim", count)
    return seen


def test_inactive_directory_entries_do_not_force_history_decoding(journal, monkeypatch):
    source(journal, "other")
    _, receipts = submit(journal, [report(f"S-{n}", capacity=n, at=NOW - 100 + n) for n in range(100)])
    seen = track_decodes(monkeypatch)
    _, partial = submit(journal, [report("patch", area="Dock")])
    assert seen == ["S-99"]
    assert_replay(journal, [receipts["items"][-1], partial["items"][0]])


def test_latest_claims_are_bounded_per_source_and_field_through_corrections(journal, monkeypatch):
    source(journal, "other")
    _, original = submit(
        journal,
        [report(f"entry-{n:03}", at=NOW - 110 + n, capacity=n) for n in range(100)]
        + [report("point", at=NOW - 8, area="Pier", x_m=1, y_m=2)],
    )
    _, second = submit(
        journal,
        [
            report("z", sid="other", at=NOW - 5, area="Stores", capacity=105),
            report("a", sid="other", at=NOW - 5, area="Base", capacity=110),
        ],
    )
    # Equal observation and arrival instants must use the native key. A
    # suspended source remains part of the history and can still disagree.
    journal.execute("UPDATE info_source SET enabled=0 WHERE id='other'")
    seen = track_decodes(monkeypatch)
    _, changed = submit(journal, [report("current", status="limited")])
    assert sorted(seen) == ["entry-099", "point", "z"]
    assert_replay(journal, changed["items"])
    seen.clear()
    # Removing the latest capacity must reveal the previous claim even
    # though the replacement supplies only a different field.
    _, correction = submit(
        journal,
        [
            report("revision", correction=original["items"][99]["id"], work_minutes=3),
            report("move", area="North"),
        ],
    )
    assert sorted(seen) == ["current", "entry-098", "point", "z"]
    assert_replay(journal, second["items"] + correction["items"])
    assert not journal.execute("PRAGMA foreign_key_check").fetchall()


def test_multiple_source_heads_span_sql_batches_without_mixing_records(journal, monkeypatch):
    source(journal, "other")
    # Two active heads per record span the 900-parameter locator boundary.
    # A third, partial update must retain both the point and the conflicting area.
    for sid in ("office", "other"):
        submit(
            journal,
            [
                report(
                    f"original-{n}",
                    f"Item-{n}",
                    sid=sid,
                    at=NOW - 1 if sid == "office" else NOW - 3,
                    area="Pier" if sid == "office" else "Stores",
                    x_m=n,
                    y_m=-n,
                )
                for n in range(905)
            ],
        )
    seen = track_decodes(monkeypatch)
    j, result = submit(journal, [report(f"new-{n}", f"Item-{n}", capacity=n) for n in range(905)])
    assert len(seen) == 1810
    assert max(statement.count("?") for statement in j.db.statements) <= 999
    assert len([s for s in j.db.statements if "r.rowid IN (" in s]) == 3
    assert journal.execute("SELECT count(*) FROM info_record WHERE has_conflict=1").fetchone()[0] == 905
    assert_replay(journal, [result["items"][n] for n in (0, 449, 450, 899, 900, 904)])
    assert not journal.execute("PRAGMA foreign_key_check").fetchall()


def test_large_live_stream_never_walks_the_whole_register(journal):
    j, _ = submit(journal, [report(f"N-{n}", f"Case-{n}", area="QA") for n in range(1000)])
    ticks = 0

    def count():
        nonlocal ticks
        ticks += 1
        return 0

    journal.set_progress_handler(count, 100)
    try:
        assert queries.compact_snapshot(j, None) is None
    finally:
        journal.set_progress_handler(None, 0)
    assert ticks < 10
