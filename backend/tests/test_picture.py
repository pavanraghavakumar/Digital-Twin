"""Run the synthetic reference cases against the same router, WAL store and permissions as users."""

import json
import sqlite3
from pathlib import Path
from uuid import uuid4

import pytest
from test_admin_support import NOW, grant
from test_admin_support import runtime as runtime
from test_admin_support import store as store

from aimi.core.db import create_exercise, immediate
from aimi.core.http import Problem
from aimi.dt.picture import (
    check_projections,
    clock_now,
    freshness_summary,
    ingest,
    install,
    scenario,
    validate_report,
)
from aimi.dt.picture.common import instant, iso, sequence
from aimi.dt.picture.projection import project_state, replay, reports_for
from aimi.dt.picture.rebuild import main as rebuild

ROOT = Path(__file__).parents[2]
START = instant("2026-12-25T09:00:00Z")


def stamp(minutes=0):
    return iso(START + int(minutes * 60000))


def source(key, subject="TF-02", value="known_available", minute=0, **kw):
    return {
        "data_origin": "synthetic",
        "source": "SEN-1",
        "external_ref": key,
        "shared_ref": subject,
        "observed_xt": stamp(minute),
        "received_xt": stamp(minute),
        "values": {"availability": value},
        **kw,
    }


def package(code="EX-NORTH-01"):
    directory = ROOT / "fixtures" / code
    content = {f.stem: json.loads(f.read_bytes()) for f in directory.glob("*.json")}
    content["updates"] = [json.loads(f.read_bytes()) for f in sorted((directory / "updates").glob("*.json"))]
    return content


class Exercise:
    def __init__(self, client, db, content):
        self.client, self.db = client, db
        code = content["exercise"]["code"]

        def create(db):
            xid, g = create_exercise(
                db,
                code=code,
                name=code,
                package_id="pkg",
                snapshot="1",
                context="corps_division",
                start_xt=instant(content["exercise"]["clock_xt"]),
                operation_id=str(uuid4()),
                now=NOW,
            )
            grant(db, "author", "DT_PLANNER", xid)
            grant(db, "owner", "DT_VIEWER", xid)
            db.execute("UPDATE dt_exercise SET status='open' WHERE id=?", (g,))
            db.execute(
                "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed,pause_rules_json) VALUES(?,?,1,'[]')",
                (g, code),
            )
            install(db, g, content, actor="author", now=NOW)
            return xid, g

        self.xid, self.g = immediate(db, create)
        client.cookies.set("aimi_session", "author")
        client.headers.update({"X-Generation": self.g})
        self.base = f"/api/v1/dt/exercises/{self.xid}"

    def request(self, path, body=None, expected=200, headers=None, **params):
        if body is None:
            result = self.client.get(self.base + path, params=params, headers=headers)
        else:
            result = self.client.post(
                self.base + path, json=body, headers={"Idempotency-Key": str(uuid4()), **(headers or {})}
            )
        assert result.status_code == expected, (path, result.text[:1100])
        data = result.json()
        if expected == 200:
            assert data["data_origin"] == "synthetic" and data["generation"] == self.g
        else:
            assert result.headers["content-type"].startswith("application/problem+json")
        return data

    def record(self, ref="TF-02"):
        return self.request("/records", q=ref)["items"][0]

    def step(self, start, end):
        def run(db):
            t = instant(stamp(end))
            rows = scenario(db, self.g, instant(stamp(start)), t)
            db.execute("UPDATE dt_exercise SET clock_xt=? WHERE id=?", (t, self.g))
            for i in range(0, len(rows), 500):
                ingest(db, self.g, rows[i : i + 500], actor="author", now=NOW, receipt_xt=t)
            return rows

        return immediate(self.db, run)


@pytest.fixture
def north(runtime):
    return Exercise(*runtime[:2], package())


def small():
    content = package()
    content["exercise"]["code"] = "TWO-SITES"
    content.update({k: [] for k in ["reports", "options", "updates", "objectives", "activities"]})
    content["records"] = [
        dict(content["records"][0], exercise_ref=key, name=key) for key in ("TA-01", "TA-02")
    ]
    return content


def test_dt_f01_a1(runtime):
    x = Exercise(*runtime[:2], small())
    rows = [source("one", "TA-01", minute=-2), source("two", "TA-01", minute=-1), source("three", "TA-02")]
    summary = x.request(
        "/reports",
        rows
        + [source("other", " TA-01"), source("no-id", None), source("unrecognised", source="???"), False],
    )
    assert (len(summary["accepted"]), len(summary["unresolved"]), len(summary["rejected"])) == (3, 2, 2)
    assert x.request("/records")["total"] == 2
    unresolved = x.request("/reports", association="unresolved")
    assert {r["association_reason"] for r in unresolved["items"]} == {
        "Missing shared reference",
        "Unknown shared reference",
    }
    evidence = []
    for key in ("TA-01", "TA-02"):
        rid = x.record(key)["id"]
        current = x.request(f"/records/{rid}/evidence")["items"]
        assert sum(r["winner"] for r in current) == 1
        evidence.extend(current)
    assert {r["external_ref"] for r in evidence} == {"one", "two", "three"}
    for item in evidence:
        original = x.request("/reports/" + item["report_id"])
        assert (
            original["observed_xt"] == item["observed_xt"]
            and original["values"]["availability"] == item["value"]
        )
    retry = x.request("/reports", rows + [source("one", "TA-01", value="unknown")])
    assert retry["accepted"] == summary["accepted"] and retry["committed_seq"] == summary["committed_seq"]
    assert "different content" in retry["rejected"][0]["reason"]
    assert x.request("/reports")["total"] == 5
    assert check_projections(x.db, x.g) == []


def test_dt_f01_a2(north):
    x = north
    x.step(0, 23)
    assert x.record()["availability"] == "known_available" and x.request("/conflicts")["total"] == 0
    x.step(23, 24)
    hall = x.record()
    assert hall["availability"] == "known_limited" and hall["has_conflict"]
    root = f"/records/{hall['id']}"
    conflict = x.request("/conflicts")["items"][0]
    pair = {(r["source"], r["observed_xt"], r["received_xt"], r["winner"]) for r in conflict["evidence"]}
    assert pair == {("SEN-1", stamp(20), stamp(20), False), ("AER-1", stamp(22), stamp(24), True)}
    body = {
        "field_code": "availability",
        "value": "known_available",
        "reason": "The car park is closed but the hall is usable.",
        "conflict_id": conflict["id"],
    }
    adopted = x.request(root + "/assumptions", body)
    assert (
        adopted["basis"] == "assumed"
        and adopted["adopted_by"] == "author"
        and adopted["adopted_xt"] == stamp(24)
    )
    assert x.request(root)["availability"] == "known_limited"
    assert x.request(root + "/evidence")["assumptions"][0]["reason"] == body["reason"]
    x.step(24, 30)
    limited = x.request("/baselines", {"name": "Restricted 09:30", "assumption_ids": []})
    ready = x.request(
        "/baselines",
        {
            "name": "Readiness 09:30",
            "assumption_ids": [adopted["id"]],
            "committed_seq": limited["committed_seq"],
        },
    )
    assert limited["content_sha256"] != ready["content_sha256"] and x.request("/baselines")["total"] == 2
    for baseline, include in ((limited, False), (ready, True)):
        assert baseline["baseline_xt"] == stamp(30) and len(baseline["records"]) == 10
        assert {(r["exercise_ref"], r["kind"]) for r in baseline["gaps"]} == {
            ("TF-02", "conflict"),
            ("SV-07", "stale"),
            ("OP-03", "unreported"),
        }
        current = {r["exercise_ref"]: r for r in baseline["records"]}
        assert (
            current["SV-07"]["decision_availability"] == "unknown" and current["OP-03"]["observed_xt"] is None
        )
        assert current["TF-02"]["reported_availability"] == "known_limited"
        field = next(f for f in current["TF-02"]["fields"] if f["field_code"] == "availability")
        assert (
            field["effective_value"]
            == current["TF-02"]["decision_availability"]
            == ("known_available" if include else "known_limited")
        )
        assert field["adopted_id"] == (adopted["id"] if include else None)
        assert field["excluded_ids"] == ([] if include else [adopted["id"]])
        assert field["evidence"]["conflict"]["id"] == conflict["id"]
    x.request("/reports", [source("after", minute=30, value="known_unavailable")])
    reread = x.request("/baselines/" + ready["id"])
    assert reread["records"] == ready["records"] and reread["content_sha256"] == ready["content_sha256"]
    assert x.request("/baselines", {"name": "Readiness 09:30", "assumption_ids": []}, 422)
    x.request(
        "/baselines", {"name": "Other", "assumption_ids": [], "committed_seq": limited["committed_seq"]}, 409
    )
    assert check_projections(x.db, x.g) == []


def test_dt_f02_a1(north):
    x = north
    rid = x.record()["id"]
    path = f"/records/{rid}"
    late = source("old", source="STF-1", value="known_unavailable", minute=-8, received_xt=stamp())
    result = x.request("/reports", [late])
    current = x.request(path)
    assert current["availability"] == "known_available" and current["has_conflict"]
    change = x.request(path + "/history")["items"][0]
    assert change["old_value"] == "known_available" and change["new_value"] == "known_unavailable"
    assert (
        change["received_xt"] == stamp()
        and change["observed_xt"] == stamp(-8)
        and not change["applied_to_current"]
    )
    undo = source("undo", values={}, source="STF-1", withdraws_id=result["accepted"][0]["report_id"])
    x.request("/reports", [undo])
    assert not x.request(path)["has_conflict"] and x.request("/conflicts", status="closed")["total"] == 1
    assert x.request(path + "/evidence")["items"][0]["withdrawn_by"]
    assert x.request("/reports", [dict(undo, external_ref="again")])["rejected"]
    assert check_projections(x.db, x.g) == []


def test_dt_f02_a2(north):
    x = north
    summary = x.request("/summary")
    assert summary["counts"] == dict(known_available=7, known_limited=0, known_unavailable=2, unknown=1)
    assert summary["freshness"] == dict(current=9, stale=0, unreported=1)
    assert x.request("/clock", {"action": "advance", "to_xt": stamp(20)})["version"] == 2
    assert x.record("SV-07")["freshness"] == "current"
    t = iso(START + 1200001)
    x.request("/clock", {"action": "advance", "to_xt": t}, headers={"If-Match": '"2"'})
    sv = x.record("SV-07")
    assert (sv["availability"], sv["freshness"], sv["age_ms"], sv["decision_availability"]) == (
        "known_available",
        "stale",
        3600001,
        "unknown",
    )
    assert x.request("/summary")["counts"] == summary["counts"]
    for kind in ("area", "type"):
        totals = x.request("/summary", group_by=kind)
        for group in totals["groups"]:
            assert x.request("/records", **group["filters"])["total"] == group["total"]
        for field, num in {
            **totals["freshness"],
            **totals["counts"],
            "conflicts": totals["conflicts"],
        }.items():
            assert x.request("/records", **totals["filters"][field])["total"] == num
    assert freshness_summary(x.db, x.g, instant(t)) == dict(stale=1, unreported=1, latest_report_xt=stamp(-1))


def test_dt_f03_a1(runtime):
    data = small()
    event = dict(
        data["records"][0],
        exercise_ref="EVENT",
        kind="event",
        record_type="closed_road",
        tracks_availability=False,
        event_xt=stamp(-4),
        location=None,
        source="STF-1",
    )
    data["events"] = [event]
    data["reports"] = [
        source(
            "event-report",
            "EVENT",
            source="STF-1",
            values={"status_note": "Road closure", "area": "NORTH", "location": "HALL"},
        )
    ]
    x = Exercise(*runtime[:2], data)
    area = x.record("TA-01")["area_id"]
    page = x.request(f"/areas/{area}/context", domain="land")
    assert page["total"] == 3 and page["report_total"] == 1 and x.request("/summary")["total"] == 2
    event = next(r for r in page["items"] if r["kind"] == "event")
    original = x.request("/reports/" + event["source_report_id"])
    assert original["external_ref"] == "event-report" and event["freshness"] == "current"
    assert original["position"] == event["position"]
    assert x.request("/reports", [source("invalid", "EVENT")])["rejected"]
    x.request(
        "/records/" + event["id"] + "/assumptions",
        {"field_code": "availability", "value": "known_available", "reason": "This is an event"},
        422,
    )
    assert x.request("/areas", domain="air")["items"][0]["record_count"] == 0
    assert x.request(f"/areas/{area}/context", domain="air")["report_total"] == 0


def test_dt_f03_a2(north):
    x = north
    change = source("facility", value="known_limited")
    result = x.request("/reports", [change])["accepted"][0]
    r = x.record()
    area = r["area_id"]
    item = next(i for i in x.request(f"/areas/{area}/context")["items"] if i["id"] == r["id"])
    assert item == r and r["availability"] == "known_limited" and r["observed_xt"] == stamp()
    assert r["position"]["motion_state"] == "registered"
    scene = x.request(f"/areas/{area}/scene")
    assert (
        scene["boundary"] and r in scene["records"] and not scene["terrain_available"] and scene["fallback"]
    )
    x.request(f"/areas/{area}/terrain", expected=404)
    missing = x.request("/areas/unspecified/context")
    assert missing["report_total"] == 10 and missing["reports"][0]["id"] == result["report_id"]
    assert x.request("/areas/unspecified/scene")["boundary"] == []


def point(**extra):
    return {
        "area": "NORTH",
        "x_m": 5,
        "y_m": 0,
        "z_m": 1,
        "orientation": {"yaw": 12, "pitch": 0, "roll": 0},
        "unit": "m",
        "motion_state": "moving",
        **extra,
    }


def test_track_point_withdrawal_late_receipt_area_change(north):
    x = north
    db = x.db
    db.execute("INSERT INTO dt_scene VALUES('scene','pkg','demo','1','land','[]','synthetic')")
    db.execute(
        "INSERT INTO dt_asset VALUES('pkg','hall','building','hall.glb','d','owner','test','approved','[]','[]','hall')"
    )
    db.execute("INSERT INTO dt_placement VALUES('scene','pkg','hall','hall','TF-02',NULL,'recorded','{}')")
    fix = source("delayed", values={}, minute=-4, received_xt=stamp(-2), position=point())
    second = source("other", "TF-01", values={}, position=point())
    result = x.request("/reports", [fix, second])["accepted"]
    assert x.record()["position"]["x_m"] == 5
    endpoint = "/scenes/demo/tracks"
    bounds = dict(from_xt=stamp(-5), to_xt=stamp())
    assert x.request(endpoint, at_xt=stamp(-3), **bounds)["total"] == 0
    track = x.request(endpoint, at_xt=stamp(-2), **bounds)
    assert track["total"] == 1 and track["items"][0]["report_id"] == result[0]["report_id"]
    for changes in [
        {"from_xt": "invalid"},
        {"to_xt": stamp(-10)},
        {"to_xt": stamp(2000)},
        {"at_xt": stamp(1)},
    ]:
        x.request(endpoint, expected=422, **(bounds | changes))
    x.request("/scenes/other/tracks", expected=404, **bounds)
    x.request("/reports", [source("moved", values={"area": "STORE"}, minute=-1)])
    moved = x.record()
    assert moved["area_code"] == "STORE" and moved["position"] is None and moved["location_id"] is None
    assert x.request(endpoint, **bounds)["total"] == 1
    undo = source("undo-fix", values={}, withdraws_id=result[0]["report_id"])
    x.request("/reports", [undo])
    assert (
        x.request(endpoint, **bounds)["total"] == 0
        and x.request(endpoint, at_xt=stamp(-1), **bounds)["total"] == 1
    )
    assert not x.record()["position"] and check_projections(db, x.g) == []
    historical = x.request(endpoint, include_history=True, **bounds)
    assert historical["total"] == 1 and historical["items"][0]["withdrawn_xt"] == stamp()
    previous = x.request(endpoint, include_history=True, at_xt=stamp(-1), **bounds)
    assert previous["items"][0]["withdrawn_xt"] is None
    assert x.request(endpoint, include_history=True, at_xt=stamp(-3), **bounds)["total"] == 0
    moved = source(
        "named",
        values={},
        position={
            "area": "STORE",
            "location": "EQUIPMENT",
            "orientation": point()["orientation"],
            "motion_state": "parked",
        },
    )
    x.request("/reports", [moved])
    assert x.record()["location_id"] and x.record()["position"]["motion_state"] == "parked"


def test_atomic_validation_and_limits(north):
    x = north
    db = x.db
    valid = source("valid")
    with pytest.raises(ValueError):
        ingest(db, x.g, [valid], actor="author", now=NOW)
    with pytest.raises(Problem):
        immediate(db, lambda c: ingest(c, x.g, [valid, source("bad", source="bad")], actor="author", now=NOW))
    assert sequence(db, x.g) == 9 and x.request("/reports")["total"] == 9
    for rows, kwargs in [
        ([], {}),
        ([valid] * 1001, {}),
        ([valid], {"batch_id": "unknown"}),
        ([valid], {"package_update_id": "unknown"}),
    ]:
        with pytest.raises(Problem):
            immediate(db, lambda c: ingest(c, x.g, rows, actor="author", now=NOW, **kwargs))
    malformed = [
        dict(data_origin="real"),
        dict(source="unlisted"),
        dict(values={}),
        dict(units={"availability": "kg"}),
        dict(values={"availability": "Available"}),
        dict(values={"other": "other"}),
        dict(values={"area": "bad"}),
        dict(values={"location": "HALL"}),
        dict(values={"area": "NORTH", "location": "EQUIPMENT"}),
        dict(values={"area": "NORTH", "location": "BAD"}),
        dict(received_xt=stamp(-3)),
        dict(received_xt=stamp(3)),
        dict(observed_xt="2026-01-01"),
        dict(position=point(unit="mi")),
        dict(position=point(z_m=None)),
        dict(position=point(location="HALL")),
        dict(position=point(), shared_ref="absent"),
        dict(position=point(), values={"area": "STORE"}),
        dict(position=point(), values={"location": "HALL"}),
        dict(position=point(orientation={"yaw": 360, "pitch": 0, "roll": 0})),
        dict(withdraws_id="wrong"),
        dict(values={"status_note": "  "}),
        dict(values={}, withdraws_id="invalid"),
    ]
    bad = [source("bad-" + str(n), **kw) for n, kw in enumerate(malformed)]
    result = x.request("/reports", bad + [dict(valid, received_xt=None)])
    assert len(result["rejected"]) == len(bad) and len(result["accepted"]) == 1
    assert all(r["reason"] for r in result["rejected"])
    assert validate_report(db, x.g, dict(valid, received_xt=None), START)["received"] == START
    with pytest.raises(ValueError):
        validate_report(db, x.g, dict(valid, received_xt=None))


def test_signed_cursor_generation_child_and_permission_boundaries(north):
    x = north
    first = x.request("/records", limit=3)
    second = x.request("/records", limit=3, cursor=first["next_cursor"])
    assert not {i["id"] for i in first["items"]} & {i["id"] for i in second["items"]}
    assert first["total"] == second["total"] == 10
    x.request("/records", cursor=first["next_cursor"], availability="unknown", expected=422)
    x.request("/records", limit=201, expected=422)
    empty = x.request("/records", q="missing")
    assert not empty["items"] and not empty["next_cursor"] and not empty["total"]
    x.request("/records", headers={"X-Generation": "gen"}, expected=409)
    for path in (
        "/records/foreign",
        "/records/foreign/evidence",
        "/records/foreign/history",
        "/reports/foreign",
        "/areas/foreign/context",
        "/baselines/foreign",
    ):
        x.request(path, expected=404)
    x.request("/reports", [source("invalidate")])
    x.request("/records", cursor=first["next_cursor"], expected=422)
    x.client.cookies.set("aimi_session", "owner")
    assert x.request("/records")["total"] == 10
    x.request("/clock", {"action": "pause"}, 403)
    x.client.cookies.set("aimi_session", "none")
    x.request("/records", expected=404)


def test_clock_anchoring_pause_and_invalid_targets(north):
    x = north
    t = x.request("/clock", {"action": "run"})
    assert t["clock_state"] == "running" and t["next_transition_xt"] == iso(START + 1200001)
    assert clock_now(x.db, x.g, NOW + 5000) == START + 5000 and clock_now(x.db, x.g, NOW - 5000) == START
    with pytest.raises(Problem):
        clock_now(x.db, "other", NOW)
    x.request("/clock", {"action": "pause"}, 409)
    headers = {"If-Match": '"2"'}
    x.request("/clock", {"action": "advance", "to_xt": stamp(-1)}, 422, headers)
    x.request("/clock", {"action": "advance", "to_xt": "bad"}, 422, headers)
    x.request("/clock", {"action": "advance"}, 422, headers)
    assert x.request("/clock", {"action": "pause"}, headers=headers)["next_transition_xt"] is None
    x.db.execute("UPDATE core_feed SET state='running' WHERE exercise_id=?", (x.g,))
    x.request("/clock", {"action": "run"}, 409, {"If-Match": '"3"'})


def test_archive_restore_preserves_baseline_digest_and_seal(north, tmp_path):
    from contextlib import closing

    from aimi.core.archives.service import ArchiveStore
    from aimi.core.db import connect
    from aimi.core.recovery.activation import restore

    x = north
    x.step(0, 24)
    rid = x.record()["id"]
    cid = x.request("/conflicts")["items"][0]["id"]
    aid = x.request(
        "/records/" + rid + "/assumptions",
        {
            "field_code": "availability",
            "value": "known_available",
            "reason": "Limitation affects the car park only",
            "conflict_id": cid,
        },
    )["id"]
    x.step(24, 30)
    before = x.request("/baselines", {"name": "Frozen", "assumption_ids": [aid]})
    with closing(connect(tmp_path / "aimi.sqlite")) as db:
        for table in ("dt_baseline_record", "dt_baseline_field"):
            with pytest.raises(sqlite3.IntegrityError, match="Baseline is sealed"):
                db.execute(
                    f"INSERT INTO {table} SELECT * FROM {table} WHERE baseline_id=? LIMIT 1", (before["id"],)
                )
    store = ArchiveStore(tmp_path / "aimi.sqlite", "admin")
    snapshot = store.create(x.xid)["id"]
    restored = restore(store, snapshot, str(uuid4()), {x.xid: x.g})
    x.g = restored["generations"][x.xid]
    x.client.headers.update({"X-Generation": x.g})
    new = x.request("/baselines")["items"][0]["id"]
    assert new != before["id"]
    after = x.request("/baselines/" + new)
    assert before["content_sha256"] == after["content_sha256"]
    assert all(gap["entity_id"] in {r["entity_id"] for r in after["records"]} for gap in after["gaps"])
    assert check_projections(x.db, x.g) == []


def test_assumption_supersession_reason_boundaries_and_atomic_failed_capture(north):
    x = north
    subject = x.record()["id"]
    path = "/records/" + subject + "/assumptions"
    body = {"field_code": "availability", "value": "known_unavailable", "reason": "  " + "a" * 10 + "   "}
    x.request("/records/missing/assumptions", body, 404)
    for change in (
        {"reason": "  " + "a" * 9},
        {"reason": "x" * 1001},
        {"reason": None},
        {"value": "unavailable"},
        {"field_code": "invalid"},
    ):
        x.request(path, body | change, 422)
    x.request(path, body | {"conflict_id": "foreign"}, 404)
    assert sequence(x.db, x.g) == 9
    first = x.request(path, body)
    assert first["reason"] == "a" * 10
    successor = body | {"reason": "b" * 1000, "supersedes_id": first["id"]}
    next_id = x.request(path, successor)["id"]
    x.request(path, successor, 409)
    note = x.request(path, body | {"field_code": "status_note", "value": "Take the hall out of use."})
    evidence = x.request("/records/" + subject + "/evidence")
    assert {a["id"] for a in evidence["assumptions"] if a["current"]} == {next_id, note["id"]}
    assert evidence["total"] == 1 and x.record()["availability"] == "known_available"
    before = x.request("/baselines")
    for ids in ([first["id"]], [next_id, next_id], ["foreign"]):
        x.request("/baselines", {"name": "Frozen", "assumption_ids": ids}, 422)
    after = x.request("/baselines")
    assert before == after and before["total"] == 0
    captured = x.request("/baselines", {"name": "Frozen", "assumption_ids": [next_id, note["id"]]})
    item = next(r for r in captured["records"] if r["entity_id"] == subject)
    fields = {r["field_code"]: r for r in item["fields"]}
    assert fields["status_note"]["adopted_id"] == note["id"]
    assert fields["availability"]["adopted_id"] == next_id and fields["availability"]["excluded_ids"] == [
        first["id"]
    ]
    x.client.cookies.set("aimi_session", "owner")
    x.request("/baselines", {"name": "Denied", "assumption_ids": []}, 403)
    assert x.request("/baselines/" + captured["id"])["content_sha256"] == captured["content_sha256"]


def test_rebuild_is_read_only_and_identifies_drift(north, tmp_path, capsys):
    x = north
    x.step(0, 24)
    cmd = ["--check", "--home", str(tmp_path), "--generation", x.g]
    assert rebuild(cmd) == 0
    for invalid in (cmd[:-1] + ["bad"], ["--check", "--home", str(tmp_path / "absent")]):
        with pytest.raises(SystemExit):
            rebuild(invalid)
    rid = x.record()["id"]
    # Simulate corruption in a disposable database. The command must never repair or conceal it.
    x.db.execute("UPDATE dt_entity_state SET availability='unknown' WHERE entity_id=?", (rid,))
    x.db.execute("DELETE FROM dt_entity_field WHERE entity_id=?", (rid,))
    x.db.execute(
        "DELETE FROM dt_conflict_report WHERE conflict_id IN(SELECT id FROM dt_conflict WHERE entity_id=?)",
        (rid,),
    )
    x.db.execute(
        "INSERT INTO dt_state_change SELECT 'extra',exercise_id,entity_id,field_code,old_value,new_value,cause_report_id,observed_xt,received_xt,applied_to_current FROM dt_state_change WHERE entity_id=? LIMIT 1",
        (rid,),
    )
    assert rebuild(cmd) == 1
    out = capsys.readouterr().out
    for category in ("state", "fields", "history", "conflicts"):
        assert rid + ": " + category in out
    assert len(check_projections(x.db, x.g)) == 4


def test_registered_unplaced_records_and_incomplete_snapshots(runtime):
    data = small()
    data["records"][0].update(area=None, location=None)
    data["records"][1].update(domain="air", in_scope=False)
    x = Exercise(*runtime[:2], data)
    first = x.request("/records", area_id="unspecified")["items"][0]
    assert first["position"] is None and first["freshness"] == "unreported" and first["age_ms"] is None
    assert x.request("/summary")["total"] == 1
    x.request("/reports", [source("moved", "TA-01", values={"area": "STORE"})])
    assert x.record("TA-01")["position"] is None
    assert x.request("/reports", [source("bad-air", "TA-02", values={}, position=point(z_m=-1))])["rejected"]
    path = "/records/" + x.record("TA-02")["id"] + "/assumptions"
    aid = x.request(path, {"field_code": "status_note", "value": "Assumed", "reason": "Unavailable earlier"})[
        "id"
    ]
    x.request("/baselines", {"name": "Other", "assumption_ids": [aid]}, 422)
    x.db.execute("DELETE FROM dt_entity_state WHERE entity_id=?", (first["id"],))
    x.request("/baselines", {"name": "Incomplete", "assumption_ids": []}, 422)
    assert x.request("/baselines")["total"] == 0


def test_late_evidence_disagrees_within_interval_and_tie_order(north):
    from itertools import permutations

    from aimi.dt.picture.projection import replay

    values = [
        dict(
            id=key,
            source_id="A",
            observed_xt=10000,
            received_xt=received,
            source_event_key=key,
            values={"availability": value},
            withdraws_id=None,
        )
        for key, received, value in (
            ("Z", 10000, "unknown"),
            ("A", 12000, "known_unavailable"),
            ("B", 12000, "known_available"),
        )
    ]
    for order in permutations(values):
        result = replay([dict(row, receipt_seq=i) for i, row in enumerate(order, 1)], 60)
        assert not result.conflicts and result.winners["availability"]["id"] == "B"
    x = north
    for i, minute in enumerate((-66, -65, -64, -63)):
        old = source(
            "different" + str(i), value="known_limited", source="STF-1", minute=minute, received_xt=stamp()
        )
        x.request("/reports", [old])
        assert x.record()["has_conflict"] == (i > 0)
    assert len(x.request("/conflicts")["items"][0]["evidence"]) == 4
    x.request("/reports", [source("agreement", source="STF-1", minute=0)])
    assert not x.record()["has_conflict"]
    x.request("/reports", [source("reopen", source="AER-1", value="unknown")])
    assert x.request("/conflicts", status="all")["total"] == 2
    assert check_projections(x.db, x.g) == []


def test_prepared_updates_order_retries_and_feed_exclusion(runtime):
    data = small()
    data["updates"] = [
        {
            "name": f"Prepared {i}",
            "effective_xt": stamp(i),
            "reports": [source(f"event{i}", "TA-01", minute=i)],
        }
        for i in (1, 2)
    ]
    x = Exercise(*runtime[:2], data)
    first, second = x.request("/updates")["items"]
    path = "/updates/" + first["id"] + "/apply"
    x.request("/updates/" + second["id"] + "/apply", {}, 409)
    x.request("/updates/absent/apply", {}, 404)
    headers = {"Idempotency-Key": "prepared"}
    result = x.request(path, {}, headers=headers)
    assert result["clock_xt"] == stamp(1) and result["imported_count"] == 1
    assert x.request(path, {}, headers=headers) == result
    x.request(path, {}, 409)
    x.request("/updates/" + second["id"] + "/apply", {})
    assert x.request("/reports")["total"] == 2
    x.db.execute("UPDATE dt_exercise SET clock_state='feed' WHERE id=?", (x.g,))
    x.request("/clock", {"action": "run"}, 409, {"If-Match": '"3"'})
    x.db.execute("UPDATE dt_exercise SET status='closed' WHERE id=?", (x.g,))
    x.request("/clock", {"action": "run"}, 409)


def test_north_snapshots_and_scoped_filtered_counts(north):
    import random

    from aimi.dt.picture.records import get_records, summary

    x = north
    oracle = json.loads((ROOT / "docs/picture/north-1.1.0.json").read_text())
    legacy = json.loads((ROOT / "docs/picture/north-1.0.1.json").read_text())
    assert oracle == dict(legacy, version="1.1.0")
    assert oracle["version"] == package()["exercise"]["version"]
    assert oracle["activity_bindings"] == {a["code"]: a["binding"] for a in package()["activities"]}
    cursor = 0
    for expected in oracle["snapshots"]:
        x.step(cursor, expected["minute"])
        cursor = expected["minute"]
        info = x.request("/summary")
        assert info["exercise_xt"] == stamp(cursor)
        assert {k: info[k] for k in ("counts", "freshness", "conflicts")} == {
            k: expected[k] for k in ("counts", "freshness", "conflicts")
        }
        assert x.request("/reports")["total"] == expected["reports"]
        rows = x.request("/records")["items"]
        assert {
            k: sorted(r["exercise_ref"] for r in rows if r["area_code"] == k) for k in oracle["register"]
        } == oracle["register"]
    reports = {r["source_event_key"]: r for r in x.request("/reports")["items"]}
    for key, expected in oracle["reports"].items():
        assert reports[key]["values"]["availability"] == expected["value"]
        assert reports[key]["observed_xt"] == stamp(expected["observed_min"]) and reports[key][
            "received_xt"
        ] == stamp(expected["received_min"])
    rnd = random.Random(2401)
    rows = get_records(x.db, x.g, instant(stamp(30)))
    for _ in range(40):
        options = {
            key: rnd.choice(rows)[key]
            for key in ("record_type", "availability", "freshness", "has_conflict", "area_id")
            if rnd.randrange(2)
        }
        expected = [r for r in rows if all(r[key] == value for key, value in options.items())]
        current = summary(x.db, x.g, instant(stamp(30)), **options)
        assert current["total"] == len(expected)
        for key, count in current["counts"].items():
            assert count == sum(r["availability"] == key for r in expected)
        assert current["conflicts"] == sum(r["has_conflict"] for r in expected)
    constrained = x.request(
        "/summary", availability="known_available", freshness="current", has_conflict=False
    )
    for key, params in constrained["filters"].items():
        assert (
            x.request("/records", **params)["total"]
            == {**constrained["counts"], **constrained["freshness"], "conflicts": constrained["conflicts"]}[
                key
            ]
        )
    x.request("/clock", {"action": "run"}, 409)
    x.request("/clock", {"action": "advance", "to_xt": stamp(31)}, 409)


def test_north_fixture_protects_silent_records_and_parallel_activity_order(runtime):
    client, db = runtime[:2]
    for key in ("SV-07", "OP-03", "EQUIP", "INSPECT", "rapport"):
        content = package()
        if key in ("SV-07", "OP-03"):
            content["updates"][0]["reports"][0]["shared_ref"] = key
        elif key == "EQUIP":
            content["activities"][1]["predecessors"] = ["INSPECT"]
        elif key == "INSPECT":
            content["activities"][0]["accepts_limited"] = True
        else:
            content["updates"][0]["reports"].pop()
        with pytest.raises(Problem) as caught:
            Exercise(client, db, content)
        assert caught.value.code == "INVALID_PACKAGE"
        assert not db.execute("SELECT 1 FROM dt_exercise_scope WHERE code='EX-NORTH-01'").fetchone()


def test_fresh_position_never_renews_availability_and_receipt_is_not_boundary(north):
    x = north
    x.step(0, 24)
    x.request("/reports", [source("vehicle-location", "SV-07", values={}, minute=24, position=point())])
    vehicle = x.record("SV-07")
    assert vehicle["freshness"] == "stale" and vehicle["availability"] == "known_available"
    assert vehicle["position"]["observed_xt"] == stamp(24) and vehicle["observed_xt"] == stamp(-40)
    x.request("/clock", {"action": "run"})
    assert clock_now(x.db, x.g, NOW + 5000000) == instant(stamp(30))
    second = small()
    second["records"][0]["exercise_ref"] = "TF-02"
    second["updates"] = [
        dict(
            name="Delayed",
            mode="feed",
            effective_xt=stamp(0),
            reports=[
                source("sen", minute=20),
                source("aer", source="AER-1", value="known_limited", minute=22, received_xt=stamp(24)),
                source("staff", source="STF-1", minute=26, received_xt=stamp(40)),
                source("aer2", source="AER-1", minute=45),
            ],
        )
    ]
    other = Exercise(x.client, x.db, second)
    other.step(0, 30)
    assert other.record()["availability"] == "known_limited"
    assert other.step(30, 39.5) == []
    other.step(39.5, 40.5)
    hall = other.record()
    assert hall["observed_xt"] == stamp(26) and hall["received_xt"] == stamp(40) and hall["has_conflict"]
    assert clock_now(other.db, other.g, NOW) == instant(stamp(40.5))
    other.step(40.5, 45)
    assert not other.record()["has_conflict"]
    closure = other.request("/conflicts", status="closed")["items"][0]
    assert (
        closure["closed_xt"] == stamp(45)
        and closure["closed_by_report_id"] == other.record()["source_report_id"]
    )
    assert clock_now(x.db, x.g, NOW) == instant(stamp(24))


def test_report_dictionary_and_corrupt_baseline_fail_closed(north):
    x = north
    x.db.execute(
        """UPDATE dt_field_def SET allowed_values_json='["Open","Closed"]' WHERE code='status_note'"""
    )
    result = x.request("/reports", [source("unknown-code", values={"status_note": "OK"})])
    assert result["rejected"] == [
        dict(external_ref="unknown-code", reason="Value is outside the allowed list.")
    ]
    x.db.execute(
        """INSERT INTO dt_baseline VALUES('broken',?,'pkg','Broken',?,'[]','invalid','author',?)""",
        (x.g, START, NOW),
    )
    assert x.request("/baselines/broken", expected=422)["code"] == "BASELINE_INTEGRITY"


def test_single_receipt_for_nonwinning_and_retried_positions(north):
    x = north
    new = source("first", values={}, position=point())
    old = source("older", values={}, minute=-2, received_xt=stamp(), position=point(x_m=-5))
    x.request("/reports", [new, old])
    assert x.record()["position"]["x_m"] == 5
    result = x.request("/reports", [new, old])
    assert result["committed_seq"] == 11
    own = x.record()
    assert x.request("/reports/" + own["position"]["report_id"])["domain"] == "land"
    assert x.request(f"/areas/{own['area_id']}/context", domain="land")["report_total"] == 2
    assert check_projections(x.db, x.g) == []


def test_upload_cannot_take_reserved_source_identity(north):
    x = north
    partial = x.request(
        "/reports",
        [
            source("north-aer-0922", source="AER-1", value="known_unavailable"),
            source("north-aer-0922", source="STF-1", subject="SV-10", value="known_unavailable"),
            source("another-manual-reference", subject="OP-01"),
        ],
    )
    assert partial["rejected"] == [
        {"external_ref": "north-aer-0922", "reason": "Source reference is reserved for a scheduled report."}
    ]
    assert len(partial["accepted"]) == 2 and partial["committed_seq"] == 11
    assert x.request("/conflicts")["total"] == 0
    x.step(0, 24)
    assert x.record()["availability"] == "known_limited" and x.record()["received_xt"] == stamp(24)
    assert x.request("/conflicts")["total"] == 1 and not check_projections(x.db, x.g)


def test_no_resurrection_after_winning_fix_withdrawal(north):
    x = north
    updates = [
        source("old-losing", values={}, position=point(x_m=15), minute=-6),
        source("old", values={}, position=point(x_m=20), minute=-5),
        source("winning", values={}, position=point(x_m=30), minute=-4),
    ]
    accepted = x.request("/reports", updates)["accepted"]
    x.request(
        "/reports", [source("remove-loser", values={}, minute=-3, withdraws_id=accepted[0]["report_id"])]
    )
    assert x.record()["position"]["x_m"] == 30
    x.request(
        "/reports", [source("remove-winner", values={}, minute=-2, withdraws_id=accepted[2]["report_id"])]
    )
    assert x.record()["position"] is None
    x.request(
        "/reports", [source("delayed", values={}, minute=-7, received_xt=stamp(-1), position=point(x_m=1))]
    )
    assert x.record()["position"] is None
    x.request("/reports", [source("new-fix", values={}, position=point(x_m=45))])
    assert x.record()["position"]["x_m"] == 45 and not check_projections(x.db, x.g)


def test_area_round_trip_needs_a_new_fix(north):
    x = north
    x.request(
        "/reports",
        [
            source("here", values={}, position=point(), minute=-5),
            source("left", values={"area": "STORE"}, minute=-3),
            source("returned", values={"area": "NORTH"}, minute=-1),
        ],
    )
    row = x.record()
    assert row["area_code"] == "NORTH" and row["position"] is None
    assert not any(f["report_id"] for f in row["fields"] if f["field_code"] == "location")
    x.request("/reports", [source("new-fix", values={}, position=point(x_m=35))])
    assert x.record()["position"]["x_m"] == 35 and not check_projections(x.db, x.g)


def test_missing_position_row_never_falls_back_to_registered_location(north):
    x = north
    x.request("/reports", [source("received-fix", values={}, position=point())])
    rid = x.record()["id"]
    entity = x.db.execute(
        """SELECT e.*,t.reporting_interval_min,t.tracks_availability FROM dt_entity e
        JOIN dt_record_type t ON t.id=e.record_type_id AND t.exercise_id=e.exercise_id WHERE e.id=?""",
        (rid,),
    ).fetchone()
    view = replay(reports_for(x.db, x.g, rid), entity["reporting_interval_min"])
    # Simulate a missing position child in a restored snapshot without changing the immutable database.
    view.winners["location"] = {**view.winners["location"], "id": "missing-position"}
    projected = project_state(x.db, entity, view)
    assert projected[5] is None and "location" not in view.winners
    assert x.record()["position"]["x_m"] == 5 and not check_projections(x.db, x.g)


def test_reject_partial_projection_before_sealing(north):
    x = north
    rid = x.record()["id"]
    x.db.execute("DELETE FROM dt_entity_field WHERE entity_id=? AND field_code='availability'", (rid,))
    before = x.request("/baselines")
    x.request("/baselines", {"name": "Broken", "assumption_ids": []}, 422)
    assert x.request("/baselines") == before and before["total"] == 0


def test_receipt_order_drift_detected_even_without_entity_changes(north):
    x = north
    x.db.execute("INSERT INTO dt_receipt_order VALUES(?,10,?,'report','ghost')", (x.g, START))
    assert any("receipt" in row for row in check_projections(x.db, x.g))


def test_freshness_filtered_cursor_invalidated_on_silent_transition(north):
    x = north
    x.request("/clock", {"action": "run"})
    first = x.request("/records", freshness="current", limit=1)
    x.db.execute("UPDATE dt_exercise SET clock_anchor_at=? WHERE id=?", (NOW - 1200001, x.g))
    assert x.request("/records", freshness="current", limit=1)["total"] == first["total"] - 1
    x.request("/records", freshness="current", cursor=first["next_cursor"], expected=422)


def test_feed_schedule_never_discards_start_time_report(runtime):
    client, db = runtime[:2]
    data = small()
    data["updates"] = [
        dict(name="Expired", mode="feed", effective_xt=stamp(0), reports=[source("orphan", "TA-01")])
    ]
    with pytest.raises(Problem) as error:
        Exercise(client, db, data)
    assert error.value.code == "INVALID_PACKAGE"
    assert not db.execute("SELECT 1 FROM dt_exercise_scope WHERE code='TWO-SITES'").fetchone()
    data["reports"] = data["updates"].pop()["reports"]
    x = Exercise(client, db, data)
    assert x.request("/reports")["total"] == 1
    assert x.record("TA-01")["availability"] == "known_available"


def test_import_validates_reference_modes_and_dependencies_before_activation(runtime):
    client, db = runtime[:2]
    for fault in (
        "duplicate",
        "staff",
        "duration",
        "missing_need",
        "foreign_need",
        "cycle",
        "missing_edge",
        "invalid_flag",
        "reference",
        "template",
        "objective",
    ):
        content = package()
        if fault not in ("reference", "template", "objective"):
            content["exercise"]["code"] = "OPTION-TEST"
        option = content["options"][0]
        inspect, equip, report = option["plan"]
        if fault == "duplicate":
            option["plan"].append(dict(inspect))
        elif fault == "staff":
            equip["staff"] = True
        elif fault == "duration":
            inspect["duration_min"] = 999
        elif fault == "missing_need":
            inspect["required_refs"] = []
        elif fault == "foreign_need":
            equip["required_refs"] = ["not-registered"]
        elif fault == "cycle":
            inspect["predecessors"] = ["REPORT"]
        elif fault == "missing_edge":
            report["predecessors"] = ["EQUIP"]
        elif fault == "invalid_flag":
            option["is_reference"] = 1
        elif fault == "reference":
            inspect["staff"] = 4
        elif fault == "template":
            content["activities"][0]["modes"][0]["duration_min"] += 1
        else:
            content["objectives"][0]["completion"] = ["EQUIP"]
        with pytest.raises(Problem) as err:
            Exercise(client, db, content)
        assert err.value.code == "INVALID_PACKAGE"
        assert not db.execute(
            "SELECT 1 FROM dt_exercise_scope WHERE code=?", (content["exercise"]["code"],)
        ).fetchone()

    x = Exercise(client, db, package())
    saved = json.loads(
        db.execute(
            """SELECT v.plan_json FROM dt_option_version v JOIN dt_option o ON o.id=v.option_id
           WHERE o.exercise_id=? AND o.is_reference=1""",
            (x.g,),
        ).fetchone()[0]
    )
    assert [r["duration_min"] for r in saved] == [20, 20, 5]
    assert [r["required_refs"] for r in saved] == [["TF-02"], [], []]
    assert sum(row["staff"] * row["duration_min"] for row in saved) == 75
