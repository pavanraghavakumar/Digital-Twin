"""Isolated operational examples. All identifiers and values below are test-only."""

import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from aimi.app import create_app
from aimi.core.http.operations import utc_iso
from aimi.dt.information import fusion, storage
from tests.test_wave3 import demo as demo


def call(
    d,
    route,
    body=None,
    *,
    status=200,
    client=None,
    ex=None,
    key=None,
    version=None,
    method=None,
    generation=None,
):
    ex = ex or d.north
    headers = {"X-Generation": generation or ex["generation"], "Idempotency-Key": key or str(uuid4())}
    if version is not None:
        headers["If-Match"] = f'"{version}"'
    res = (client or d.http).request(
        method or ("POST" if body is not None else "GET"),
        "dt/exercises/" + ex["id"] + "/information" + route,
        headers=headers,
        json=body,
    )
    assert res.status_code in (status if isinstance(status, set) else {status}), (
        route,
        res.status_code,
        res.text[:400],
    )
    assert res.headers["X-Data-Origin"] == "operational"
    if "text/event-stream" in res.headers["content-type"]:
        return [json.loads(s[6:]) for s in res.text.splitlines() if s.startswith("data: ")]
    payload = res.json()
    assert payload["data_origin"] == "operational"
    return payload


def register(d, code, **overrides):
    values = dict(code=code, name="Office " + code, adapter="operator_v1", trust=90, interval_minutes=2)
    return call(d, "/sources", {**values, **overrides})


def receipt(d, s, native_id, key="DEPOT-01", status="available", **extra):
    return dict(
        source_id=s["id"],
        native_id=native_id,
        business_key=key,
        quality=80,
        observed_at=utc_iso(d.stamp),
        values=extra.pop("values", dict(status=status)),
        **extra,
    )


def submit(d, *items, **kwargs):
    return call(d, "/reports", dict(reports=list(items)), version=1, **kwargs)


def evidence(d, rid, seq=None):
    return call(d, "/records/" + rid + "/evidence" + ("?as_of_seq=" + str(seq) if seq is not None else ""))


def test_timing_cuts_cover_one_durable_publication_only(demo):
    d = demo
    source = register(d, "TIMING")
    route = "dt/exercises/" + d.north["id"] + "/information/reports"
    headers = {"X-Generation": d.north["generation"], "Idempotency-Key": str(uuid4()), "If-Match": '"1"'}
    body = {"reports": [receipt(d, source, "timed-report")]}
    fresh = d.http.post(route, json=body, headers=headers)
    assert fresh.status_code == 200
    times = {
        k: float(v)
        for part in fresh.headers["Server-Timing"].split(", ")
        for k, v in [part.split(";dur=")]
    }
    assert 0 <= times["admission"] <= times["intake"]
    assert 0 <= times["guard"] <= times["processing"]
    assert times["persistence"] >= 0 and times["session"] >= 0
    assert float(fresh.headers["X-Committed-At-Ms"]) > 0
    replay = d.http.post(route, json=body, headers=headers)
    assert replay.status_code == 200 and replay.json() == fresh.json()
    assert "Server-Timing" not in replay.headers and "X-Committed-At-Ms" not in replay.headers
    rejected = d.http.post(route, json={"reports": []}, headers=headers)
    assert rejected.status_code == 422 and "Server-Timing" not in rejected.headers


def test_reconciliation_evidence_resolution_and_replay(demo):
    d = demo
    north = d.call("/summary")
    primary = register(d, "OFFICE")
    partner = register(d, "ERP", adapter="business_v1", actor_id=primary["actor_id"], trust=70)
    first = receipt(d, primary, "01", aliases=["STORE-A"])
    result = submit(d, first, key="stable")
    rid = result["items"][0]["record_id"]
    assert submit(d, first, key="stable") == result
    assert submit(d, first)["duplicated"] == 1
    assert submit(d, {**first, "quality": 90}, status=409)["code"] == "NATIVE_ID_CONFLICT"
    assert submit(d, {**first, "quality": 90}, key="stable", status=409)["code"] == "IDEMPOTENCY_MISMATCH"
    d.stamp += 1000
    second = receipt(d, partner, "02", "STORE-A", "limited")
    merged = submit(d, second)
    assert merged["items"][0]["record_id"] == rid
    now = call(d, "/snapshot")
    assert now["total"] == now["conflicts"] == 1
    assert now["items"][0]["status"] == "limited"
    field = now["items"][0]["fields"][0]
    assert field["confidence"] == 28 and field["sources"] == 2 and field["support"] == 1
    assert len(evidence(d, rid)["items"]) == 2 and evidence(d, rid, result["seq"])["total"] == 1
    assert call(d, "/snapshot?as_of_seq=" + str(result["seq"]))["items"][0]["status"] == "available"
    assert call(d, "/sources/" + partner["id"] + "/history")["items"][0]["native_id"] == "02"
    rationale = dict(
        field="status", report_id=result["items"][0]["id"], reason="Confirmed by the depot supervisor."
    )
    path = "/records/" + rid + "/resolutions"

    def race(_):
        return call(d, path, rationale, version=2, status={200, 409})

    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(race, range(2)))
    assert len([row for row in replies if row.get("code") == "VERSION_CONFLICT"]) == 1
    resolved = evidence(d, rid)
    assert resolved["record"]["status"] == "available" and not resolved["record"]["has_conflict"]
    assert len(resolved["resolutions"]) == 1
    decision = resolved["resolutions"][0]
    amended = call(
        d, path, dict(rationale, report_id=merged["items"][0]["id"], supersedes_id=decision["id"]), version=3
    )
    assert amended["supersedes_id"] == decision["id"]
    d.stamp += 1000
    corrected = receipt(d, partner, "03", "STORE-A", "available", corrects_id=merged["items"][0]["id"])
    submit(d, corrected)
    before = evidence(d, rid)
    assert before["total"] == 3 and before["record"]["fields"][0]["support"] == 2
    with storage.opened(d.path) as db:
        g = d.north["generation"]
        fields = fusion.derive(
            fusion.claims(db, g, rid, before["seq"]), fusion.heads(db, g, rid, before["seq"])
        )
        assert fields["status"]["report_id"] == before["record"]["fields"][0]["report_id"]
        assert db.execute("SELECT count(*) FROM info_audit").fetchone()[0] >= 6
    d.stamp += 120001
    stale = evidence(d, rid)
    assert stale["record"]["freshness"] == "stale" and stale["record"]["fields"][0]["confidence"] == 0
    assert d.call("/summary")["counts"] == north["counts"]
    d.app = create_app(d.path, feed_token=d.token, now=lambda: d.stamp)
    d.http = d.client("demo-planner")
    assert submit(d, corrected)["duplicated"] == 1
    assert evidence(d, rid)["items"] == before["items"]


def test_authorisation_invalid_rows_quarantine_and_revocation(demo):
    d = demo
    viewer = d.client("viewer")
    call(d, "/sources", dict(code="X", name="Manual", adapter="operator_v1"), client=viewer, status=403)
    call(d, "/sources", dict(code="X", name="ERP", adapter="business_v1"), status=422)
    source = register(d, "A")
    row = receipt(d, source, "a")
    for bad in [
        dict(row, data_origin="synthetic"),
        dict(row, raw_packet="ignored"),
        dict(row, values={"name": "https://example.invalid"}),
        dict(row, values={"x_m": 1}),
        dict(row, values={"name": "radar"}),
        dict(row, observed_at=utc_iso(d.stamp + 1000)),
    ]:
        submit(d, row, bad, status=422)
    submit(d, row, generation="stale", status=409)
    submit(d, row, ex=d.yard, status=404)
    submit(d, row, client=viewer, status=403)
    submit(d, row, client=viewer, generation="stale", status=403)
    submit(d, row, client=d.bot, generation="stale", status={403, 404})
    submit(d, row, client=d.bot, status=403)
    assert call(d, "/records")["total"] == 0
    assert call(d, "/records", client=viewer)["total"] == 0
    submit(d, row, key="receipt")
    submit(d, receipt(d, source, "b", "STORE-B"))
    bad = receipt(d, source, "c", "DEPOT-01", aliases=["STORE-B"])
    assert submit(d, bad)["quarantined"] == 1
    assert call(d, "/quarantine")["items"][0]["native_id"] == "c"
    assert call(d, "/records")["total"] == 2
    call(d, "/sources/" + source["id"], dict(enabled=False, reason="Access ended"), method="PATCH", version=1)
    submit(d, row, key="receipt", status=404)
    assert call(d, "/records")["total"] == 2


def test_stream_gap_rollback_and_exact_retention(demo, monkeypatch):
    d = demo
    source = register(d, "WRITER")
    since = call(d, "/snapshot")["seq"]
    base = "/stream?once=true&generation=" + d.north["generation"] + "&after="
    assert call(d, base + str(since)) == []
    original = storage.Journal.publish

    def failure(*args, **kwargs):
        original(*args, **kwargs)
        raise RuntimeError("before commit")

    with monkeypatch.context() as patch:
        patch.setattr(storage.Journal, "publish", failure)
        submit(d, receipt(d, source, "a"), status=500)
    assert call(d, base + str(since)) == [] and call(d, "/records")["total"] == 0
    r1 = submit(d, receipt(d, source, "a"))
    r2 = submit(d, receipt(d, source, "b", "DEPOT-02"))
    events = call(d, base + str(since))
    assert [e["seq"] for e in events] == [r1["seq"], r2["seq"]]
    assert [e["predecessor"] for e in events] == [since, r1["seq"]]
    assert events[-1]["operation_id"] == r2["operation_id"]
    assert "snapshot" not in events[0]
    assert events[-1]["snapshot"]["seq"] == r2["seq"]
    assert events[-1]["snapshot"]["total"] == 2
    assert events[-1]["snapshot"]["data_origin"] == "operational"
    mark = storage.change_version()
    storage.signal_change()
    assert storage.wait_for_change(mark, timeout=0)
    assert call(d, base + str(r2["seq"])) == []
    assert call(d, base + "999999")[0]["topic"] == "resync"
    assert call(d, "/stream?generation=other&once=true")[0]["topic"] == "resync"
    with storage.opened(d.path) as db:
        db.execute("DELETE FROM info_change WHERE seq=?", (r1["seq"],))
    assert call(d, base + str(since))[0]["topic"] == "resync"


def test_dt_f11_a1_business_transfer_search_and_count(demo):
    d = demo
    source = register(d, "REG")
    rows = [
        receipt(
            d,
            source,
            f"initial-{i}",
            f"B-{i:04}",
            values=dict(area="A" if i < 400 else "B" if i < 750 else "C", x_m=i, y_m=9, status="available"),
        )
        for i in range(1000)
    ]
    assert submit(d, *rows)["accepted"] == 1000
    before = call(d, "/snapshot?limit=1")
    assert [a["total"] for a in before["areas"]] == [400, 350, 250]
    base = "/stream?once=true&generation=" + d.north["generation"] + "&after=1"
    assert "snapshot" not in call(d, base)[0]
    changed = receipt(d, source, "transfer", "B-0000", values=dict(area="B"))
    d.stamp += 1000
    changed["observed_at"] = utc_iso(d.stamp)
    saved = submit(d, changed)
    assert submit(d, changed)["duplicated"] == 1
    after = call(d, "/records")
    assert [a["total"] for a in after["areas"]] == [399, 351, 250]
    assert after["items"][0]["x_m"] is None and after["items"][0]["area"] == "B"
    assert evidence(d, saved["items"][0]["record_id"])["total"] == 2
    assert call(d, "/records?business_key=B-0000")["total"] == 1
    assert call(d, "/records?area=B&prefix=B-0&status=available&freshness=current")["total"] == 351
    call(d, "/snapshot?cursor=" + before["next_cursor"], status=422)
    ids = []
    while True:
        ids.extend(r["id"] for r in after["items"])
        if not after["next_cursor"]:
            break
        after = call(d, "/records?limit=200&cursor=" + after["next_cursor"])
    assert len(set(ids)) == len(ids) == 1000
    d.stamp += 119_000
    # The final millisecond of a validity interval is current.
    assert call(d, "/records?area=B&freshness=current&limit=1")["total"] == 351
    d.stamp += 1
    stale = call(d, "/records?area=B&freshness=stale&limit=1")
    assert stale["total"] == 351 and stale["stale"] == 351
    assert call(d, "/records?area=B&freshness=current&limit=1")["total"] == 0
    assert call(d, "/records?area=B&freshness=unreported&limit=1")["total"] == 0
    # Verify an existing version-one store is backfilled from the current projection.
    with storage.opened(d.path) as db:
        db.executescript("DROP TRIGGER info_rollup; DROP TABLE info_bucket; PRAGMA user_version=1;")
    rebuilt = call(d, "/records?area=B&freshness=stale&limit=1")
    assert rebuilt["total"] == 351 and rebuilt["counts"] == stale["counts"]
