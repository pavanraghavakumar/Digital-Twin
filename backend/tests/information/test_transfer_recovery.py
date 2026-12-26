"""Reconcile the F11 register against independent authenticated reads of the persisted picture."""

import json
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from contextlib import ExitStack, closing
from multiprocessing import get_context
from threading import Barrier
from time import perf_counter
from urllib.parse import urlencode

import psutil

from aimi.app import create_app
from aimi.core.db import connect
from aimi.dt.picture.projection import check_projections
from tests.information.test_synthetic_profiles import install_register
from tests.test_wave3 import Demo
from tests.test_wave3 import demo as demo


def _move(index, name, area, minute, point=None):
    report = dict(
        data_origin="synthetic",
        source="STF-1",
        external_ref=f"F11-{name}-{index:04}",
        shared_ref=f"F11-{index:04}",
        observed_xt=f"2026-12-25T08:{minute:02}:00Z",
        received_xt="2026-12-25T09:00:00Z",
        values={"area": area},
    )
    if point is not None:
        report["position"] = dict(
            area=area,
            x_m=point[0],
            y_m=point[1],
            z_m=0,
            orientation=dict(yaw=0, pitch=0, roll=0),
            motion_state="stationary",
        )
    return report


def test_registered_position_cannot_reappear_after_an_area_only_round_trip(demo):
    d = demo
    install_register(d)
    d.call("/reports", [_move(0, "left", "SECOND", 40), _move(0, "return", "FIRST", 45)])
    (row,) = d.call("/records?ref=F11-0000")["items"]
    assert row["area_code"] == "FIRST" and row["position"] is None
    replay = {item["exercise_ref"]: item for item in d.call("/replay?at=2026-12-25T09:00:00Z")["records"]}
    assert replay["F11-0000"]["position"] is None
    assert replay["F11-0001"]["position"]["x_m"] == 4
    history = d.call("/records/" + row["id"] + "/history")["items"]
    assert [entry["position_action"] for entry in history] == ["absent", "cleared"]
    d.call("/reports", [_move(0, "fix", "FIRST", 50, (9, 1))])
    (fixed,) = d.call("/records?ref=F11-0000")["items"]
    assert (fixed["position"]["x_m"], fixed["position"]["y_m"]) == (9, 1)
    replay = {item["exercise_ref"]: item for item in d.call("/replay?at=2026-12-25T09:00:00Z")["records"]}
    assert replay["F11-0000"]["position"] == fixed["position"]


def test_late_point_for_another_area_does_not_change_location_history(demo):
    d = demo
    install_register(d)
    d.call("/reports", [_move(0, "left", "SECOND", 40)])
    d.call("/reports", [_move(0, "late", "THIRD", 35, (8, 1))])
    (row,) = d.call("/records?ref=F11-0000")["items"]
    assert row["area_code"] == "SECOND" and row["position"] is None
    d.call("/reports", [_move(0, "again", "FIRST", 45, (7, 2))])
    history = d.call("/records/" + row["id"] + "/history")["items"]
    moved, late, first = [entry for entry in history if entry["field_code"] == "area"]
    assert first["previous_point_m"] == [4, 7, 0] and first["position_action"] == "cleared"
    assert not late["applied_to_current"] and late["position_action"] == "absent"
    late_point = next(
        h
        for h in history
        if h["field_code"] == "location" and h["cause_report_id"] == late["cause_report_id"]
    )
    assert not late_point["applied_to_current"]
    assert moved["previous_point_m"] is None and moved["replacement_point_m"] == [7, 2, 0]


def _totals(d, client=None):
    response = d.call("/summary?ref_prefix=F11-", client=client)
    groups = {group["name"]: group for group in response["groups"]}
    totals = tuple(groups[name]["total"] for name in ("FIRST", "SECOND", "THIRD"))
    assert sum(totals) == response["total"] == 1000
    return totals, groups


def _enumerate(d, query):
    url = "/records?" + urlencode(query | {"limit": 197})
    page = d.call(url)
    total = page["total"]
    ids = []
    while True:
        assert page["total"] == total
        ids.extend(item["id"] for item in page["items"])
        if not page["next_cursor"]:
            break
        assert len(ids) < total
        page = d.call(url + "&cursor=" + page["next_cursor"])
    assert len(ids) == len(set(ids)) == total
    return ids


def _race(d, phase):
    """Each writer moves the same eight offscreen records in a single commit."""
    destination = "SECOND" if phase == 1 else "THIRD"
    first = [_move(i, f"old-{phase}", "FIRST", 40 + phase * 5) for i in range(992, 1000)]
    second = [
        _move(i, f"new-{phase}", destination, 41 + phase * 5, (3, 6) if phase == 1 else None)
        for i in range(992, 1000)
    ]
    other, reader, viewer = d.client("demo-planner"), d.client("viewer"), d.client("viewer")
    prior = d.call("/records?ref_prefix=F11-&limit=1")["next_cursor"]
    barrier = Barrier(4, timeout=30)

    def write(client, reports):
        barrier.wait()
        return d.call("/reports", reports, key=reports[0]["external_ref"], client=client)

    def read(client):
        barrier.wait()
        return _totals(d, client)[0]

    start = perf_counter()
    with ThreadPoolExecutor(max_workers=4) as pool:
        writes = [pool.submit(write, d.http, first), pool.submit(write, other, second)]
        reads = [pool.submit(read, reader), pool.submit(read, viewer)]
        results = [future.result() for future in writes]
        snapshots = [future.result() for future in reads]
    elapsed = perf_counter() - start
    assert all(not r["rejected"] and len(r["accepted"]) == 8 for r in results)
    assert all(row in {(399, 351, 250), (407, 351, 242), (399, 359, 242)} for row in snapshots)
    d.call("/records?ref_prefix=F11-&limit=1&cursor=" + prior, code=422)
    assert _totals(d)[0] == ((399, 359, 242) if phase == 1 else (399, 351, 250))
    row = d.call("/records?ref=F11-0999")["items"][0]
    assert row["area_code"] == destination
    if phase == 1:
        assert row["position"]["report_id"] == results[1]["accepted"][-1]["report_id"]
    else:
        assert row["position"] is None
    return dict(
        duration_s=round(elapsed, 4),
        observed_totals=snapshots,
        accepted_per_s=round(16 / elapsed, 2),
        sampled_rss_bytes=psutil.Process().memory_info().rss,
    ), list(zip((first, second), results, strict=True))


class _Reopened(Demo):
    """Open the existing installation without reseeding or retaining a client or handle."""

    def __init__(self, stack, path, north, stamp):
        self.stack, self.path, self.north, self.stamp = stack, path, north, stamp
        self.db = stack.enter_context(closing(connect(path)))
        self.people = json.loads((path.parent / "credentials.json").read_text())
        self.app = create_app(path, now=lambda: stamp)
        self.http = self.client("demo-planner")


def _resume(path, north, stamp, subjects, submitted):
    with ExitStack() as stack:
        start = perf_counter()
        d = _Reopened(stack, path, north, stamp)
        assert _totals(d)[0] == (399, 359, 242)
        reopen_s = perf_counter() - start
        # A dropped acknowledgement after the first race must never move a record twice.
        for batch, result in submitted:
            assert d.call("/reports", batch, key=batch[0]["external_ref"]) == result
        stats, final = _race(d, 2)
        assert _enumerate(d, {"ref_prefix": "F11-"}) == subjects
        totals, groups = _totals(d)
        for name, wanted in (
            ("FIRST", subjects[1:400]),
            ("SECOND", [subjects[0], *subjects[400:750]]),
            ("THIRD", subjects[750:]),
        ):
            assert _enumerate(d, groups[name]["filters"]) == wanted
        expected = {item["report_id"] for _, result in submitted + final for item in result["accepted"]}
        stored = d.db.execute(
            """SELECT id FROM dt_report WHERE exercise_id=? AND external_ref LIKE 'F11-%'""",
            (north["generation"],),
        ).fetchall()
        assert len(stored) == len(expected) == 33
        assert {row[0] for row in stored} == expected
        audited = d.db.execute(
            """SELECT actor_role_code FROM core_audit_event WHERE exercise_id=?
            AND action='dt.report.submitted'""",
            (north["generation"],),
        ).fetchall()
        assert len(audited) == 6 and all(row[0] == "DT_PLANNER" for row in audited)
        assert not check_projections(d.db, north["generation"])
        assert not d.db.execute("PRAGMA foreign_key_check").fetchall()
        return dict(stats, reopen_s=round(reopen_s, 4), durable_reports=len(stored), final_totals=totals)


def test_f11_concurrent_transfers_reconcile_every_identifier_across_restart(tmp_path):
    path = tmp_path / "aimi.sqlite"
    with ExitStack() as stack:
        d = Demo(stack, path)
        _, subjects = install_register(d)
        assert _totals(d)[0] == (400, 350, 250)
        move = _move(0, "initial", "SECOND", 35)
        d.call("/reports", [move], code=403, client=d.client("viewer"))
        d.call("/reports", [move], code=409, exercise=d.north | {"generation": d.yard["generation"]})
        incompatible = _move(0, "invalid", "THIRD", 35, (9, 2))
        incompatible["values"]["area"] = "SECOND"
        invalid = d.call("/reports", [incompatible])
        assert "match its report area" in invalid["rejected"][0]["reason"]
        assert _totals(d)[0] == (400, 350, 250)
        accepted = d.call("/reports", [move], key=move["external_ref"])
        assert _totals(d)[0] == (399, 351, 250)
        stats, submitted = _race(d, 1)

    restart = perf_counter()
    with ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn")) as process:
        result = process.submit(_resume, path, d.north, d.stamp, subjects, [([move], accepted), *submitted])
        recovered = result.result(timeout=240)
    print(
        "F11 first and second concurrent windows",
        stats,
        recovered,
        "second process s",
        round(perf_counter() - restart, 4),
    )
