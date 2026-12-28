"""Bound database work, not wall-clock timings. Each journal is disposable synthetic QA data."""

import json
import sqlite3
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from starlette.datastructures import QueryParams

from aimi.core.http.operations import utc_iso
from aimi.dt.information import fusion, queries, storage
from aimi.dt.information.models import BusinessBatch
from aimi.dt.picture.common import checksum, encoded

NOW = 1_760_000_000_000


class Calls:
    """Observe Python-to-SQLite dispatches without counting SQLite's internal trigger steps."""

    def __init__(self, db):
        self.db = db
        self.statements = []

    def execute(self, sql, params=()):
        self.statements.append(sql)
        return self.db.execute(sql, params)

    def executemany(self, sql, rows):
        self.statements.append(sql)
        return self.db.executemany(sql, rows)


@pytest.fixture
def journal(tmp_path):
    with storage.opened(tmp_path / "qa.sqlite3") as db:
        source(db, "office")
        yield db


def source(db, sid):
    db.execute(
        "INSERT INTO info_source VALUES('qa',?,?,'QA office','business_v1','writer',90,5,1,1,'writer',?)",
        (sid, sid, NOW),
    )


def report(native, key="CASE", *, sid="office", at=NOW, aliases=(), correction=None, **values):
    return dict(
        source_id=sid,
        native_id=native,
        business_key=key,
        aliases=list(aliases),
        observed_at=utc_iso(at),
        quality=83,
        values=values,
        corrects_id=correction,
    )


def submit(db, reports):
    batch = BusinessBatch(reports=reports)
    request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(now=lambda: NOW, cursor_key=b"qa")),
        headers={"If-Match": '"1"'},
        query_params=QueryParams("limit=200"),
        url=SimpleNamespace(path="/snapshot"),
    )
    scope = SimpleNamespace(
        generation="qa",
        scope_id="qa-scope",
        actor="writer",
        role="DT_PLANNER",
        operation_id=str(uuid4()),
        correlation_id="qa-correlation",
    )
    with db:
        db.execute("BEGIN IMMEDIATE")
        j = storage.Journal(Calls(db), None, request, scope)
        result = fusion.submit(j, batch)
        digest = checksum(dict(body=batch.model_dump(exclude_none=True), version='"1"'))
        j.publish("information.reports.received", "qa-scope", digest)
    return j, result


def assert_replay(db, receipts):
    for receipt in receipts:
        rid, seq = receipt["record_id"], receipt["seq"]
        fields = fusion.derive(fusion.claims(db, "qa", rid, seq), fusion.heads(db, "qa", rid, seq))
        state = db.execute("SELECT * FROM info_state_log WHERE id=? AND seq=?", (rid, seq)).fetchone()
        assert state["state_json"] == encoded(list(fields.values()))
        assert state["has_conflict"] == any(f["conflict"] for f in fields.values())
        assert state["stale_at"] == fields.get("status", {}).get("stale_at")


def test_legacy_record_receipts_stay_addressable_after_ordered_inserts(journal, monkeypatch):
    db = journal
    with monkeypatch.context() as old:
        old.setattr(fusion, "uuid7", uuid4)
        prior = report("legacy", "Case1", aliases=["alias"], at=NOW - 20, status="limited")
        _, seeded = submit(db, [prior])
    original = seeded["items"][0]
    assert all(UUID(original[field]).version == 4 for field in ("id", "record_id"))
    _, revised = submit(
        db,
        [
            prior,
            report("revision", "alias", correction=original["id"], status="available"),
            report("new", "Case2", area="Office"),
        ],
    )
    duplicate, revision, created = revised["items"]
    assert duplicate == dict(original, result="duplicate")
    assert revision["record_id"] == original["record_id"]
    assert UUID(revision["id"]).version == 7
    assert all(UUID(created[field]).version == 7 for field in ("id", "record_id"))
    assert [row["seq"] for row in revised["items"]] == [1, 2, 3]
    assert_replay(db, [original, revision, created])
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_full_batches_have_bounded_dispatch_and_exact_canonical_receipts(journal, monkeypatch):
    db = journal
    for turn in (0, 1):
        rows = [
            report(
                f"N-{turn}-{i}",
                f"Q-{i:04}",
                aliases=[f"ALT-{i}"],
                at=NOW - 10 + turn,
                status="limited" if (i + turn) % 2 else "available",
                area="West" if i % 4 else "East",
            )
            for i in range(1000)
        ]
        j, result = submit(db, rows)
        assert result["accepted"] == 1000
        assert [r["seq"] for r in result["items"]] == list(range(turn * 1000 + 1, (turn + 1) * 1000 + 1))
        assert len(j.db.statements) < 150
        assert max(sql.count("?") for sql in j.db.statements) <= 999
        assert len([s for s in j.db.statements if "FROM info_report r" in s]) <= 2
        stored = db.execute("SELECT digest FROM info_report WHERE seq>? ORDER BY seq", (turn * 1000,))
        canonical = BusinessBatch(reports=rows).model_dump(exclude_none=True)
        assert [r[0] for r in stored] == [checksum(r) for r in canonical["reports"]]
        audit = db.execute("SELECT * FROM info_audit WHERE seq=?", (j.seq,)).fetchone()
        assert audit["digest"] == checksum(dict(body=canonical, version='"1"'))
        assert json.loads(audit["details"])["accepted"] == 1000
        outbox = db.execute("SELECT * FROM info_change WHERE seq=?", (j.seq,)).fetchone()
        assert outbox["predecessor"] == turn * 1000
        assert json.loads(outbox["ids_json"]) == sorted(r["record_id"] for r in result["items"])
        assert_replay(db, [result["items"][n] for n in (0, 449, 450, 899, 900, 999)])
    assert db.execute("SELECT count(*) FROM info_state_log").fetchone()[0] == 2000
    assert db.execute("SELECT count(*) FROM info_claim").fetchone()[0] == 4000
    assert db.execute("SELECT count(*) FROM info_winner").fetchone()[0] == 2000
    assert db.execute("SELECT count(*) FROM info_record WHERE version=2").fetchone()[0] == 1000
    assert not db.execute("PRAGMA foreign_key_check").fetchall()
    formatted = []

    def iso(ms):
        formatted.append(ms)
        return utc_iso(ms)

    monkeypatch.setattr(queries, "utc_iso", iso)
    page = queries.snapshot(j, (200, None), {})
    assert len(formatted) <= 4
    assert len(page["items"]) == 200 and page["total"] == 1000
    assert page["counts"] == dict(available=500, limited=500, unavailable=0, unknown=0)
    assert page["areas"] == [dict(area="East", total=250), dict(area="West", total=750)]
    assert queries.snapshot(j, (200, None), {}, 1000)["items"][0]["status"] == "available"
    assert page["items"][0]["status"] == "limited"


def test_initial_rollup_counts_final_subjects_once_across_flushes_and_existing_rows(journal):
    db = journal
    _, original = submit(db, [report("base", status="available", area="East")])
    j, result = submit(
        db,
        [
            report("new", "NEW", status="available", area="East"),
            report("amend", correction=original["items"][0]["id"], status="limited"),
            report("second", "TWO", status="available", area="East", at=NOW - 1),
            report("move", "TWO", area="West"),
            report("third", "THREE", name="Unknown"),
        ],
    )
    assert result["accepted"] == 5
    assert not any("UPDATE info_record SET version=" in sql for sql in j.db.statements)
    expected = db.execute(
        """SELECT generation,area,status,has_conflict,coalesce(stale_at/60000,-1),count(*)
           FROM info_record GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5"""
    )
    assert [tuple(row) for row in db.execute("SELECT * FROM info_bucket ORDER BY 1,2,3,4,5")] == [
        tuple(row) for row in expected
    ]
    assert_replay(db, result["items"])


def test_identical_single_claims_share_work_but_never_receipt_identity(journal, monkeypatch):
    db = journal
    cases = [
        dict(area="North", x_m=-0.0, y_m=0.0, status="limited"),
        dict(area="North", x_m=0.0, y_m=-0.0, status="limited"),
        dict(name='Café "record"', capacity=0),
        dict(status="available", work_minutes=10),
    ]
    winners = fusion._winners
    evaluations = []

    def count(by_field, resolutions):
        evaluations.append(tuple(by_field))
        return winners(by_field, resolutions)

    for revision in range(2):
        evaluations.clear()
        rows = [
            dict(
                report(f"batch-{revision}-{i}", f"Q-{i}", at=NOW - 5 + revision * 3 + i % 3, **cases[i % 4]),
                quality=80 + i % 5,
            )
            for i in range(180)
        ]
        with monkeypatch.context() as patch:
            patch.setattr(fusion, "_winners", count)
            _, result = submit(db, rows)
        # Four value encodings, three timestamps and five quality scores. No
        # state or receipt templates survive the end of the transaction.
        assert len(evaluations) == 4 * 3 * 5
        assert len({r["id"] for r in result["items"]}) == 180
        assert_replay(db, result["items"])
        for item in result["items"]:
            current = db.execute("SELECT * FROM info_record WHERE id=?", (item["record_id"],)).fetchone()
            fields = json.loads(current["state_json"])
            expected = {f["field"]: f["value"] for f in fields}
            assert current["name"] == expected.get("name", current["business_key"])
            assert current["status"] == expected.get("status", "unknown")
            assert current["version"] == revision + 1
            assert {f["report_id"] for f in fields} == {item["id"]}
            assert [
                tuple(row)
                for row in db.execute(
                    "SELECT field,report_id,stale_at FROM info_winner WHERE record_id=? ORDER BY field",
                    (item["record_id"],),
                )
            ] == [(f["field"], item["id"], f["stale_at"]) for f in fields]


def test_mixed_transfer_only_reindexes_changed_subjects_and_rolls_back_every_group(journal):
    db = journal
    _, first = submit(
        db, [report("seed-" + key, key, status="available", area="East", at=NOW - 120000) for key in "ABC"]
    )
    rows = [
        report("move", "C", status="limited", area="West"),
        report("renew", "B", status="available", area="East"),
        report("amend", "A", capacity=45),
    ]
    db.execute("""CREATE TEMP TRIGGER fail_transfer BEFORE UPDATE ON info_record WHEN NEW.area='West'
                BEGIN SELECT RAISE(ABORT,'transfer correction required'); END""")
    with pytest.raises(sqlite3.IntegrityError, match="transfer correction required"):
        submit(db, rows)
    assert db.execute("SELECT count(*) FROM info_record WHERE version=1").fetchone()[0] == 3
    assert db.execute("SELECT count(*) FROM info_state_log").fetchone()[0] == 3
    assert [tuple(r) for r in db.execute("SELECT area,status,n FROM info_bucket")] == [
        ("East", "available", 3)
    ]
    db.execute("DROP TRIGGER fail_transfer")
    j, result = submit(db, rows)
    updates = [sql for sql in j.db.statements if "UPDATE info_record SET" in sql]
    assert len(updates) == 3
    assert sum("area=?" in sql for sql in updates) == 1
    assert sum("stale_at=?" in sql for sql in updates) == 2
    assert [i["seq"] for i in result["items"]] == [4, 5, 6]
    assert_replay(db, first["items"] + result["items"])
    assert [
        tuple(r) for r in db.execute("SELECT area,status,sum(n) FROM info_bucket GROUP BY 1,2 ORDER BY 1")
    ] == [
        ("East", "available", 2),
        ("West", "limited", 1),
    ]


def test_single_writer_refresh_never_decodes_the_entire_history(journal, monkeypatch):
    db = journal
    _, first = submit(db, [report(f"row-{i:03}", capacity=i) for i in range(300)])
    calls = []
    read = fusion._claim

    def observe(row):
        calls.append(row["id"])
        return read(row)

    with monkeypatch.context() as patch:
        patch.setattr(fusion, "_claim", observe)
        j, change = submit(db, [report("add", work_minutes=0)])
    assert calls == [first["items"][-1]["id"]]
    assert_replay(db, change["items"])
    assert j.seq == 301
    assert db.execute("SELECT version FROM info_record").fetchone()[0] == 301
    assert db.execute("SELECT count(*) FROM info_state_log").fetchone()[0] == 301
    # A correction must still expose the previously losing field.
    _, amended = submit(db, [report("correction", correction=calls[0], work_minutes=10)])
    assert_replay(db, amended["items"])
    fields = json.loads(db.execute("SELECT state_json FROM info_record").fetchone()[0])
    assert {f["field"]: f["value"] for f in fields} == {"capacity": 298, "work_minutes": 10}


def test_full_refresh_skips_superseded_claims_and_preserves_indexed_values(journal):
    db = journal
    _, first = submit(
        db,
        [report("seed-" + key, key, status="available", area="East", at=NOW - 120000) for key in ("A", "B")],
    )
    # A full refresh advances into a new expiry bucket without rewriting
    # unchanged area or status indexes. A later capacity-only update must
    # keep the original expiry, sources and field receipts.
    fresh, second = submit(
        db, [report("new-" + key, key, status="available", area="East", at=NOW - 1) for key in ("A", "B")]
    )
    assert not any("FROM info_report r" in s for s in fresh.db.statements)
    update = next(s for s in fresh.db.statements if "UPDATE info_record SET" in s)
    assert "area=" not in update and "status=" not in update and "stale_at=" in update
    plain, third = submit(db, [report("work-" + key, key, capacity=0) for key in ("A", "B")])
    update = next(s for s in plain.db.statements if "UPDATE info_record SET" in s)
    assert "area=" not in update and "status=" not in update and "stale_at=" not in update
    assert_replay(db, first["items"] + second["items"] + third["items"])
    assert [tuple(row) for row in db.execute("SELECT area,status,minute,n FROM info_bucket")] == [
        ("East", "available", (NOW + 300000) // 60000, 2)
    ]
    assert [tuple(row) for row in db.execute("SELECT DISTINCT version,stale_at FROM info_record")] == [
        (3, NOW + 300000)
    ]
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_covered_winners_update_in_place_without_retaining_detached_points(journal):
    db = journal
    _, seed = submit(
        db,
        [
            report("old-" + key, key, at=NOW - 10, area="East", x_m=10, y_m=12, status="available")
            for key in ("A", "B")
        ],
    )
    a, b = [item["record_id"] for item in seed["items"]]
    db.execute("""CREATE TEMP TRIGGER qa_observe BEFORE DELETE ON info_winner
                WHEN OLD.record_id=(SELECT id FROM info_record WHERE business_key='A')
                BEGIN SELECT RAISE(ABORT,'unexpected replacement'); END""")
    updates = [
        report("new-A", "A", area="West", x_m=0, y_m=15, status="limited", capacity=0),
        report("new-B", "B", area="West", status="limited"),
        report("new-C", "C", capacity=3),
    ]
    db.execute("""CREATE TEMP TRIGGER qa_fail BEFORE UPDATE ON info_winner WHEN OLD.field='y_m'
                BEGIN SELECT RAISE(ABORT,'interrupted refresh'); END""")
    prior = [tuple(r) for r in db.execute("SELECT * FROM info_winner ORDER BY record_id,field")]
    with pytest.raises(sqlite3.IntegrityError, match="interrupted refresh"):
        submit(db, updates)
    assert prior == [tuple(r) for r in db.execute("SELECT * FROM info_winner ORDER BY record_id,field")]
    assert db.execute("SELECT count(*) FROM info_report").fetchone()[0] == 2
    db.execute("DROP TRIGGER qa_fail")
    _, new = submit(db, updates)
    assert_replay(db, seed["items"] + new["items"])
    for rid, item, fields in (
        (a, new["items"][0], {"area", "status", "capacity", "x_m", "y_m"}),
        (b, new["items"][1], {"area", "status"}),
        (new["items"][2]["record_id"], new["items"][2], {"capacity"}),
    ):
        rows = db.execute("SELECT field,report_id,stale_at FROM info_winner WHERE record_id=?", (rid,))
        assert {tuple(r) for r in rows} == {(field, item["id"], NOW + 300001) for field in fields}
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_mixed_refresh_only_skips_first_row_complete_strictly_newer_evidence(journal, monkeypatch):
    db = journal
    _, seeded = submit(
        db,
        [
            report("z-" + key, key, area="East", status="limited", at=NOW - 5)
            for key in ("covered", "partial", "tie", "older")
        ],
    )
    prior = {i["native_id"]: i["id"] for i in seeded["items"]}
    seen = []
    claim = fusion._claim

    def capture(row):
        seen.append(row["id"])
        return claim(row)

    with monkeypatch.context() as patch:
        patch.setattr(fusion, "_claim", capture)
        j, changed = submit(
            db,
            [
                report("new", "covered", area="West", status="available"),
                report("partial", "partial", capacity=4, at=NOW - 2),
                report("complete", "partial", area="South", status="available", capacity=7),
                report("a", "tie", area="North", status="available", at=NOW - 5),
                report("old", "older", area="West", status="available", at=NOW - 6),
                report("next", "covered", area="North", status="limited", at=NOW - 1),
            ],
        )
    assert sorted(seen) == sorted(prior[k] for k in ("z-partial", "z-tie", "z-older"))
    assert_replay(db, seeded["items"] + changed["items"])
    assert any("area=?" in s and "UPDATE info_record SET" in s for s in j.db.statements)
    assert [tuple(row) for row in db.execute("SELECT area,status,n FROM info_bucket ORDER BY area")] == [
        ("East", "limited", 2),
        ("South", "available", 1),
        ("West", "available", 1),
    ]
    assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_area_transfer_signed_coordinates_correction_and_second_source(journal):
    db = journal
    _, base = submit(db, [report("first", area="West", x_m=-0.0, y_m=0.0, status="available", at=NOW - 5)])
    _, moved = submit(db, [report("move", area="East", at=NOW - 3)])
    _, late = submit(
        db, [report("old", area="South", x_m=5.0, y_m=3.0, at=NOW - 4), report("work", capacity=4)]
    )
    assert_replay(db, base["items"] + moved["items"] + late["items"])
    assert not db.execute("SELECT field FROM info_winner WHERE field IN ('x_m','y_m')").fetchall()
    assert [
        r[0]
        for r in db.execute(
            "SELECT value_json FROM info_claim WHERE report_id=? AND field IN ('x_m','y_m') ORDER BY field",
            (base["items"][0]["id"],),
        )
    ] == ["-0.0", "0.0"]
    recovered = report("restore", correction=moved["items"][0]["id"], work_minutes=13)
    j, replay = submit(
        db, [report("old-name", name="Warehouse"), recovered, recovered, report("new-name", name="Depot")]
    )
    assert replay["duplicated"] == 1 and replay["accepted"] == 3
    assert_replay(db, replay["items"])
    latest = queries.snapshot(j, (10, None), {})["items"][0]
    assert (latest["area"], latest["x_m"], latest["y_m"]) == ("South", 5.0, 3.0)
    source(db, "partner")
    j, other = submit(db, [report("new", sid="partner", status="unavailable")])
    assert_replay(db, other["items"])
    assert queries.snapshot(j, (10, None), {})["conflicts"] == 1
    j, agree = submit(db, [report("align", status="unavailable")])
    assert_replay(db, agree["items"])
    assert queries.snapshot(j, (10, None), {})["conflicts"] == 0


def test_late_sql_error_rolls_back_all_buffers_and_preceding_correction_flush(journal):
    db = journal
    _, base = submit(db, [report("base", status="available")])

    def snapshots():
        return {
            table: db.execute(f"SELECT * FROM {table} ORDER BY rowid").fetchall()
            for table in (
                "info_record",
                "info_alias",
                "info_state_log",
                "info_winner",
                "info_report",
                "info_claim",
                "info_audit",
                "info_change",
                "info_head",
            )
        }

    before = snapshots()
    buckets = db.execute("SELECT * FROM info_bucket").fetchall()
    db.execute("""CREATE TEMP TRIGGER qa_fail BEFORE INSERT ON info_state_log WHEN NEW.seq=84
                BEGIN SELECT RAISE(ABORT,'QA full journal'); END""")
    reports = [
        report("prior", aliases=["new-key"], area="Main"),
        report("amend", correction=base["items"][0]["id"], status="limited"),
        *[report(f"new-{i}", key=f"Subject-{i}", capacity=i) for i in range(90)],
    ]
    with pytest.raises(sqlite3.IntegrityError, match="QA full journal"):
        submit(db, reports)
    assert snapshots() == before
    assert db.execute("SELECT * FROM info_bucket").fetchall() == buckets
    db.execute("DROP TRIGGER qa_fail")
    j, result = submit(db, reports)
    assert result["accepted"] == 92 and j.seq == 93
    assert_replay(db, result["items"][:3] + result["items"][-1:])
