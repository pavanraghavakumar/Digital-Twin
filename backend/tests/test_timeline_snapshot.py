"""Deterministic interleaving of real authenticated review readers and exercise writers."""

from contextlib import ExitStack
from urllib.parse import urlencode

import pytest
from test_decision_path import complete, control, simulate, speed
from test_defence_decisions import _approve
from test_wave3 import Demo

from aimi.dt.decisions.timeline import timeline
from aimi.dt.picture.common import instant


@pytest.fixture(scope="module")
def yard(tmp_path_factory):
    with ExitStack() as stack:
        d = Demo(stack, tmp_path_factory.mktemp("timeline-snapshot") / "aimi.sqlite")
        d.foreign, d.north = d.north, d.yard
        d.reviewer = d.client("reviewer")
        d.owner = d.client("demo-owner")
        yield d


def _page(d, cursor=None, *, client=None, exercise=None, code=200, **filters):
    query = {"consistency": "snapshot", "limit": 200, **filters}
    if cursor is not None:
        query["cursor"] = cursor
    return d.call("/timeline?" + urlencode(query), client=client or d.reviewer, exercise=exercise, code=code)


def _identity(item):
    return item["id"], item["kind"], item["receipt_xt"], item["receipt_seq"]


def _same_snapshot(first, page):
    for key in ("generation", "total", "committed_seq", "seq", "exercise_xt"):
        assert first[key] == page[key]


def test_yard_pages_survive_feed_progress_and_same_clock_manual_handover(yard):
    d = yard
    baseline = d.call("/baselines", dict(name="Depot review", assumption_ids=[]))
    (objective,) = d.call("/objectives")["items"]
    runs = [
        simulate(
            d,
            dict(
                baseline_id=baseline["id"],
                objective_id=objective["id"],
                option_version_id=option["head"]["id"],
                horizon_xt="2026-01-01T10:00:00Z",
            ),
        )
        for option in d.call("/options")["items"]
    ]
    decision, plan = _approve(d, runs)
    initial = _page(d, limit=10, kind="report")
    assert initial["next_cursor"] and 10 < initial["total"] <= 200
    speed(d, 4)
    control(d)
    complete(d, "09:45")
    tail = _page(d, initial["next_cursor"], kind="report")
    _same_snapshot(initial, tail)
    assert tail["next_cursor"] is None
    assert len(initial["items"] + tail["items"]) == initial["total"]
    assert all(item["receipt_xt"] <= initial["exercise_xt"] for item in tail["items"])

    # The exact Yard handover. A reader has requested 200 of ~1,940 rows when a
    # different session records all three activities at the same paused instant.
    (attempt,) = d.call(f"/decisions/{decision['id']}/executions")["items"]
    first = _page(d)
    assert first["total"] > 200 and len(first["items"]) == 200 and first["next_cursor"]
    expected = timeline(d.db, d.north["generation"], None, instant(first["exercise_xt"]), None)
    legacy = d.call("/timeline?limit=200", client=d.reviewer)
    assert first["items"] == legacy["items"]
    saved = d.call(
        f"/executions/{attempt['id']}/observations",
        dict(
            run_id=plan["id"],
            decision_id=decision["id"],
            observations=[
                dict(
                    activity_code=code,
                    completed_xt=f"2026-01-01T09:{minute}:00Z",
                    staff_min=effort,
                    summary=f"Exercise control checked {code}.",
                )
                for code, minute, effort in (("INSPECT", 13, 26), ("SERVICE", 17, 34), ("HANDOVER", 24, 7))
            ],
        ),
    )
    assert saved["imported_count"] == 3 and saved["exercise_xt"] == first["exercise_xt"]
    # Opt-out retains the old strict cursor contract.
    invalid = d.call("/timeline?cursor=" + legacy["next_cursor"], client=d.reviewer, code=422)
    assert invalid["errors"][0]["field"] == "cursor"

    rows, cursor = first["items"].copy(), first["next_cursor"]
    while cursor:
        page = _page(d, cursor)
        _same_snapshot(first, page)
        assert 0 < len(page["items"]) <= 200
        rows.extend(page["items"])
        assert len(rows) <= first["total"]
        if len(rows) == 400:
            # A second concurrent receipt cannot exhaust a frontend retry budget.
            d.call(
                "/review-notes",
                dict(kind="lesson", decision_id=decision["id"], body="Retain all three observed times."),
                client=d.reviewer,
            )
        cursor = page["next_cursor"]
    assert list(map(_identity, rows)) == list(map(_identity, expected))
    assert not any(item["kind"] in ("note", "outcome") for item in rows)
    fresh = _page(d)
    assert fresh["total"] == first["total"] + 10  # 3 reports, 3 events, 3 outcomes and a note
    assert fresh["committed_seq"] > first["committed_seq"] and fresh["seq"] > first["seq"]
    assert _page(d, kind="outcome")["total"] == 3
    assert _page(d, kind="note")["total"] == 1


def test_snapshot_cursors_stay_bound_to_filters_session_generation_and_current_access(yard):
    d = yard
    reader = d.client("viewer")
    original = _page(d, kind="report", limit=1, client=reader)
    cursor = original["next_cursor"]
    assert cursor and len(cursor) <= 2048
    params = dict(kind="report", limit=2)
    page = _page(d, cursor, client=reader, **params)
    _same_snapshot(original, page)
    assert len(page["items"]) == 2 and page["items"][0]["id"] != original["items"][0]["id"]
    # A different browser session for the same user is also a different cursor owner.
    for client in (d.client("viewer"), d.reviewer, d.owner):
        assert _page(d, cursor, client=client, code=422, **params)["errors"][0]["field"] == "cursor"
    for edited in ("invalid", ("A" if cursor[0] != "A" else "B") + cursor[1:], cursor + "="):
        assert _page(d, edited, client=reader, code=422, **params)["errors"][0]["field"] == "cursor"
    _page(d, cursor, client=reader, kind="event", code=422)
    _page(d, cursor, client=reader, exercise=d.foreign, code=422, **params)
    _page(d, cursor, client=reader, exercise=dict(d.north, generation="other"), code=409, **params)
    _page(d, client=reader, limit=201, code=422)
    d.call("/timeline?consistency=snapshot&kind=report&kind=report", client=reader, code=422)
    d.call("/timeline?kind=report&cursor=" + cursor, client=reader, code=422)
    d.db.execute(
        """UPDATE core_role_assignment SET revoked_at=?,revoke_reason='End review access'
                   WHERE scope_id=? AND user_id=(SELECT id FROM core_user WHERE username='viewer')""",
        (d.stamp, d.north["id"]),
    )
    _page(d, cursor, client=reader, code=404, **params)
