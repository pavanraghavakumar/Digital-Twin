"""Prepared formats are exercised only against a disposable fictional exercise."""

import json
from contextlib import ExitStack
from pathlib import Path
from statistics import quantiles
from time import perf_counter
from uuid import uuid4

from aimi.dt import packages
from aimi.dt.picture.common import instant
from aimi.dt.picture.projection import check_projections, project, replay, reports_for
from tests import test_wave3
from tests.test_wave3 import demo as demo


def test_dr19_profiles_round_trip_conflict_receipt_and_legacy(monkeypatch, tmp_path):
    scopes = []

    def setup(path):
        scopes.extend(packages.seed_examples(path, include_training=True))
        return scopes[:2]

    monkeypatch.setattr(test_wave3, "seed_examples", setup)
    fixture = Path(__file__).resolve().parents[3] / "fixtures" / "profiles" / "cloud-field.v1.json"
    source = json.loads(fixture.read_text(encoding="utf-8"))
    with ExitStack() as stack:
        d = test_wave3.Demo(stack, tmp_path / "aimi.sqlite")
        assert d.call("/reports?profiles_only=true")["total"] == 0
        cloud = scopes[2]

        def send(rows):
            return d.call("/reports", rows, exercise=cloud)

        before = d.call("/summary", exercise=cloud)["total"]
        first = send(source)
        assert len(first["accepted"]) == 7 and len(first["unresolved"]) == 1, first["rejected"]
        duplicate = send(source)
        assert duplicate["accepted"] == first["accepted"]
        assert duplicate["committed_seq"] == first["committed_seq"]
        wrong = send(
            [
                dict(source[0], profile_version=2),
                dict(source[0], unit="feet"),
                dict(source[0], quality=10),
                dict(source[0], data_origin="operational"),
                dict(source[0], family="satellite"),
            ]
        )
        assert len(wrong["rejected"]) == 5
        for row, key in zip(
            wrong["rejected"],
            ["profile_version", "unit", "different content", "data_origin", "source"],
            strict=True,
        ):
            assert key in row["reason"]
        early = d.call("/reports?profiles_only=true&as_of_xt=2026-12-25T13:58:00Z", exercise=cloud)
        assert early["total"] == 7
        assert {r["profile"]["family"] for r in early["items"]} == {r["family"] for r in source}
        assert sum(r["association"] == "unresolved" for r in early["items"]) == 1
        rid = {r["entity_id"] for r in early["items"] if r["shared_ref"] == "POST-01"}
        assert len(rid) == 1
        rows = reports_for(d.db, cloud["generation"], rid.pop())

        def known(time):
            return replay(
                [r for r in rows if r["received_xt"] <= instant("2026-12-25T13:" + time + ":00Z")], 60
            )

        assert known("58").winners["availability"]["values"]["availability"] == "known_limited"
        assert known("59").winners["availability"]["values"]["availability"] == "known_available"
        assert known("58").conflicts[0].closed is None and known("59").conflicts[0].closed is not None
        complete = d.call("/reports?profiles_only=true", exercise=cloud)
        assert complete["total"] == 8 and complete["items"][0]["external_ref"] == "OFFLINE-LATE-1"
        assert d.call("/summary", exercise=cloud)["total"] == before
        assert not check_projections(d.db, cloud["generation"])


def test_dt_f11_a1_synthetic_register_keyset_transfer_and_source(demo):
    d = demo
    g = d.north["generation"]
    ids = [str(uuid4()) for _ in range(3)]
    kind = d.db.execute(
        "SELECT id FROM dt_record_type WHERE exercise_id=? AND code='facility'", (g,)
    ).fetchone()[0]
    subjects = [str(uuid4()) for _ in range(1000)]
    initial = json.dumps({"x_m": 4, "y_m": 7, "z_m": 0})
    d.db.execute("BEGIN IMMEDIATE")
    try:
        d.db.executemany(
            "INSERT INTO dt_area VALUES(?,?,?,?,?,NULL)",
            [
                (key, g, code, code, "[[0,0],[10,0],[10,10],[0,10]]")
                for key, code in zip(ids, ["FIRST", "SECOND", "THIRD"], strict=True)
            ],
        )
        d.db.executemany(
            """INSERT INTO dt_entity(id,exercise_id,record_type_id,exercise_ref,name,domain,registered_area_id,original_position_json)
           VALUES(?,?,?,?,?,'land',?,?)""",
            [
                (
                    key,
                    g,
                    kind,
                    f"F11-{i:04}",
                    f"Site {i}",
                    ids[0 if i < 400 else 1 if i < 750 else 2],
                    initial,
                )
                for i, key in enumerate(subjects)
            ],
        )
        project(d.db, g, set(subjects))
        d.db.commit()
    except BaseException:
        d.db.rollback()
        raise

    def distribution():
        result = d.call("/summary?ref_prefix=F11-")
        assert result["total"] == 1000
        return {row["name"]: row["total"] for row in result["groups"]}

    assert distribution() == dict(FIRST=400, SECOND=350, THIRD=250)
    base = "/records?ref_prefix=F11-&limit=197"
    rows = d.call(base)
    all_ids = [r["id"] for r in rows["items"]]
    while rows["next_cursor"]:
        rows = d.call(base + "&cursor=" + rows["next_cursor"])
        all_ids.extend(r["id"] for r in rows["items"])
    assert all_ids == subjects
    move = dict(
        data_origin="synthetic",
        source="STF-1",
        external_ref="F11-MOVE",
        shared_ref="F11-0000",
        observed_xt="2026-12-25T09:00:00Z",
        values={"area": "SECOND"},
    )
    rejected = d.call("/reports", [dict(move, values={"area": "SECOND", "location": "HALL"})])
    assert rejected["rejected"] and distribution()["FIRST"] == 400
    saved = d.call("/reports", [move])
    rid = saved["accepted"][0]["report_id"]
    assert d.call("/reports", [move])["accepted"][0]["report_id"] == rid
    assert distribution() == dict(FIRST=399, SECOND=351, THIRD=250)
    result = d.call(
        "/records?exercise_ref=F11-0000&area_id="
        + ids[1]
        + "&availability=unknown&freshness=unreported&record_type=facility"
    )
    assert result["total"] == 1 and result["items"][0]["position"] is None
    assert d.call("/records?ref_prefix=F11-0000&area_id=" + ids[0])["total"] == 0
    change = d.call("/records/" + subjects[0] + "/history")["items"][0]
    assert change["previous_point_m"] == [4, 7, 0] and change["position_action"] == "cleared"
    assert change["source"] == "STF-1" and change["old_value"] == "FIRST" and change["new_value"] == "SECOND"
    assert d.call("/reports/" + change["cause_report_id"])["id"] == rid
    plan = d.db.execute(
        """EXPLAIN QUERY PLAN SELECT id FROM dt_entity WHERE exercise_id=?
         AND exercise_ref>=? AND exercise_ref<? ORDER BY exercise_ref""",
        (g, "F11-", "F11."),
    ).fetchall()
    assert any("INDEX" in row[3] for row in plan)
    for path in (base, "/summary?ref_prefix=F11-"):
        durations = []
        for _ in range(10):
            start = perf_counter()
            d.call(path)
            durations.append((perf_counter() - start) * 1000)
        print(
            path, "p95 ms", round(quantiles(durations, n=20, method="inclusive")[18], 1), [r[3] for r in plan]
        )
