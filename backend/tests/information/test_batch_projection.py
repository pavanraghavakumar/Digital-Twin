"""Compare live business intake with a full replay of immutable evidence at each checkpoint."""

import json
from contextlib import contextmanager

import pytest

from aimi.core.http.operations import utc_iso
from aimi.dt.information import fusion, storage
from aimi.dt.information.models import BusinessBatch
from aimi.dt.picture.common import checksum
from tests.information.test_information import call, evidence, receipt, register, submit
from tests.test_wave3 import demo as demo


def check_replay(d, items):
    """Use the uncached claims query, including original correction cutoffs and judgments."""
    generation = d.north["generation"]
    with storage.opened(d.path) as db:
        for item in items:
            rid, seq = item["record_id"], item["seq"]
            if item["result"] != "accepted":
                continue
            expected = fusion.derive(
                fusion.claims(db, generation, rid, seq), fusion.heads(db, generation, rid, seq)
            )
            stored = db.execute(
                "SELECT * FROM info_state_log WHERE generation=? AND id=? AND seq=?",
                (generation, rid, seq),
            ).fetchone()
            assert json.loads(stored["state_json"]) == list(expected.values()), item["native_id"]
            assert stored["has_conflict"] == any(field["conflict"] for field in expected.values())
            assert stored["stale_at"] == expected.get("status", {}).get("stale_at")


def test_audited_batch_uses_the_retry_ledgers_exact_canonical_digest(demo):
    source = register(demo, "OFFICE")
    reports = [
        receipt(
            demo,
            source,
            f"report-{i}",
            f"Q-{i}",
            values=dict(name='Central "café"', area="N", x_m=-0.0, y_m=1.5),
        )
        for i in range(20)
    ]
    reply = submit(demo, *reports, key="proof")
    assert submit(demo, *reports, key="proof") == reply
    changed = dict(reports[0], values=dict(reports[0]["values"], x_m=0.0))
    assert submit(demo, changed, *reports[1:], key="proof", status=409)["code"] == "IDEMPOTENCY_MISMATCH"
    expected = checksum(
        dict(body=BusinessBatch(reports=reports).model_dump(exclude_none=True), version='"1"')
    )
    with storage.opened(demo.path) as db:
        assert (
            db.execute("SELECT request_hash FROM core_idempotency WHERE key='proof'").fetchone()[0]
            == expected
        )
        row = db.execute(
            "SELECT digest FROM info_audit WHERE operation_id=?", (reply["operation_id"],)
        ).fetchone()
        assert row[0] == expected
        assert (
            db.execute(
                "SELECT count(*) FROM info_audit WHERE action='information.reports.received'"
            ).fetchone()[0]
            == 1
        )
        assert db.execute("SELECT count(*) FROM info_report").fetchone()[0] == len(reports)


def test_mixed_business_batch_matches_full_replay_after_each_receipt(demo):
    d = demo
    office = register(d, "OFFICE")
    source = register(d, "ERP", adapter="business_v1", actor_id=office["actor_id"])
    known = submit(d, receipt(d, office, "desk", aliases=["WEST"]))["items"][0]
    rid = known["record_id"]
    d.stamp += 1000
    prior = receipt(
        d, source, "before", key="WEST", values=dict(area="West", x_m=4, y_m=6, status="limited", capacity=8)
    )
    saved = submit(d, prior)["items"][0]
    decision = call(
        d,
        "/records/" + rid + "/resolutions",
        dict(field="status", report_id=known["id"], reason="Confirmed against the duty log"),
        version=2,
    )
    d.stamp += 1000
    transfer = receipt(d, source, "move", key="DOOR", values={"area": "East"})
    disputed = receipt(d, source, "ambiguous", key="DEFERRED", aliases=["DOOR", "OTHER"])
    batch = [
        prior,
        receipt(d, source, "alias", key="WEST", aliases=["DOOR"], values={"work_minutes": 0}),
        dict(
            receipt(d, source, "late", key="DOOR", status="unavailable"), observed_at=utc_iso(d.stamp - 9000)
        ),
        transfer,
        transfer,
        receipt(d, source, "amend", key="DOOR", corrects_id=saved["id"], values={"capacity": 0}),
        receipt(d, source, "tie-z", key="DOOR", status="limited"),
        receipt(d, source, "tie-a", key="DEPOT-01", status="available"),
        receipt(d, source, "other", key="OTHER"),
        disputed,
        disputed,
        receipt(d, source, "separate", key="DEFERRED"),
        receipt(d, source, "case", key="door"),
    ]
    result = submit(d, *batch, key="mixed")
    assert submit(d, *batch, key="mixed") == result
    assert (result["accepted"], result["duplicated"], result["quarantined"]) == (9, 3, 1)
    rows = result["items"]
    assert rows[0] == dict(saved, result="duplicate")
    assert rows[4] == dict(rows[3], result="duplicate")
    assert rows[10] == dict(rows[9], result="duplicate")
    assert rows[9]["record_id"] is None
    assert len({rows[i]["record_id"] for i in (1, 8, 11, 12)}) == 4
    assert all(row["record_id"] == rid for row in rows[:8])
    check_replay(d, rows)
    early = evidence(d, rid, rows[2]["seq"])["record"]
    assert (early["status"], early["x_m"], early["y_m"]) == ("available", 4, 6)
    status = next(f for f in early["fields"] if f["field"] == "status")
    assert status["resolution_id"] == decision["id"]
    moved = evidence(d, rid, rows[3]["seq"])["record"]
    assert moved["area"] == "East" and moved["x_m"] is moved["y_m"] is None
    latest = evidence(d, rid)["record"]
    assert latest["status"] == "limited" and latest["has_conflict"]
    assert latest["version"] == 9
    assert next(f for f in latest["fields"] if f["field"] == "status")["report_id"] == rows[6]["id"]
    replay = call(d, "/snapshot?as_of_seq=" + str(rows[3]["seq"]))
    assert replay["items"] == [moved]
    assert call(d, "/snapshot")["total"] == 4
    assert submit(d, *batch)["duplicated"] == len(batch)


def test_repeated_subject_uses_bounded_lookups_and_preserves_every_version(demo, monkeypatch):
    d = demo
    office = register(d, "OFFICE")
    source = register(d, "ERP", adapter="business_v1", actor_id=office["actor_id"])
    root = submit(d, receipt(d, source, "base"))["items"][0]
    rid = root["record_id"]
    d.stamp += 1000
    items = [
        receipt(
            d,
            source,
            f"change-{i:04}",
            key="DEPOT-01" if i == 0 else f"ALT-{i - 1}",
            aliases=[f"ALT-{i}"],
            values=dict(capacity=i, area="A" if i % 2 == 0 else "B", work_minutes=1000 - i),
        )
        for i in range(1000)
    ]
    opened = storage.opened
    lookups = []

    @contextmanager
    def trace(path, pool=None, *, bulk=False):
        with opened(path, pool, bulk=bulk) as db:
            assert bulk and db.execute("PRAGMA cache_size").fetchone()[0] == -16384

            def count(sql):
                if sql.lstrip().upper().startswith("SELECT") and any(
                    table in sql for table in ("info_alias", "info_report", "info_resolution")
                ):
                    lookups.append(sql[:50])

            db.set_trace_callback(count)
            try:
                yield db
            finally:
                db.set_trace_callback(None)

    with monkeypatch.context() as patch:
        patch.setattr(storage, "opened", trace)
        result = submit(d, *items)
    assert 0 < len(lookups) <= 12, lookups[:20]
    assert result["accepted"] == 1000
    assert [r["seq"] for r in result["items"]] == list(range(root["seq"] + 1, root["seq"] + 1001))
    assert {r["record_id"] for r in result["items"]} == {rid}
    with opened(d.path) as db:
        versions = db.execute(
            "SELECT version,state_json FROM info_state_log WHERE generation=? AND id=? ORDER BY seq",
            (d.north["generation"], rid),
        ).fetchall()
    assert len(versions) == 1001
    for i, row in enumerate(versions[1:]):
        assert row["version"] == i + 2
        fields = {v["field"]: v["value"] for v in json.loads(row["state_json"])}
        assert fields == dict(
            capacity=i, area="A" if i % 2 == 0 else "B", work_minutes=1000 - i, status="available"
        )
    check_replay(d, [result["items"][i] for i in (0, 449, 450, 899, 900, 999)])
    assert call(d, "/snapshot?area=A")["total"] == 0
    current = call(d, "/snapshot?area=B")
    assert current["total"] == 1 and current["items"][0]["version"] == 1001
    assert submit(d, *items)["duplicated"] == 1000


@pytest.mark.parametrize("bad", ["native", "correction"])
def test_invalid_later_row_rolls_back_aliases_receipts_rollups_and_retry_key(demo, bad):
    d = demo
    source = register(d, "OFFICE")
    original = submit(d, receipt(d, source, "prior"))["items"][0]
    before = call(d, "/snapshot")
    correction = receipt(d, source, "amend", corrects_id=original["id"], aliases=["NEW"], status="limited")
    other = receipt(d, source, "other", key="NEW", values={"area": "West"})
    invalid = dict(other, quality=90) if bad == "native" else dict(correction, native_id="second")
    status = 409 if bad == "native" else 422
    error = submit(d, correction, other, invalid, status=status, key="transaction")
    if bad == "native":
        assert error["code"] == "NATIVE_ID_CONFLICT"
    after = call(d, "/snapshot")
    for field in ("seq", "items", "counts", "areas", "total", "conflicts"):
        assert after[field] == before[field]
    with storage.opened(d.path) as db:
        assert not db.execute("SELECT 1 FROM info_alias WHERE alias='NEW'").fetchone()
        assert db.execute("SELECT count(*) FROM info_state_log").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM info_report").fetchone()[0] == 1
    retry = submit(d, correction, other, key="transaction")
    assert retry["accepted"] == 2 and retry["seq"] == before["seq"] + 2
    check_replay(d, retry["items"])
