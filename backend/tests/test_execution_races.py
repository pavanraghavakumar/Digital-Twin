"""Concurrent HTTP clients must see the same durable confirmation after a lease handover."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from test_decision_path import approve, control, setup
from test_wave3 import demo as demo
from test_wave3 import next_part, proof


def test_post_approval_duplicate_confirm_and_pause_share_one_receipt(demo):
    d = setup(demo)
    decision = approve(d)
    control(d)
    d.run()
    batch = d.call("/feed/next", {}, client=d.bot)
    # 09:36 through 09:42 crosses both EQUIP and the staff report observed at 09:26.
    assert len(batch["manifest"]["outcomes"]) == 1
    assert batch["manifest"]["outcomes"][0]["activity_code"] == "EQUIP"
    for part in batch["missing_parts"]:
        d.call("/reports", next_part(batch, part), client=d.bot)
    path = "/feed/batches/" + batch["id"] + "/confirm"
    d.stamp += 31_000
    d.call(path, proof(batch), client=d.bot, code=409)
    retry = d.call("/feed/next", {}, client=d.bot)
    assert retry["id"] == batch["id"] and not retry["missing_parts"]
    assert retry["lease_token"] != batch["lease_token"]
    assert not d.call("/decisions/" + decision["id"] + "/review")["sources"]
    before = d.call("/feed")
    barrier = Barrier(3, timeout=30)

    def compete(action):
        headers = {"X-Generation": d.north["generation"], "Idempotency-Key": str(uuid4())}
        target = "dt/exercises/" + d.north["id"]
        barrier.wait()
        if action == "pause":
            headers["If-Match"] = f'"{before["version"]}"'
            return d.http.post(target + "/feed/pause", json={}, headers=headers)
        return d.bot.post(target + path, json=proof(retry), headers=headers)

    with ThreadPoolExecutor(max_workers=3) as pool:
        first, second, paused = pool.map(compete, ("original", "duplicate", "pause"))
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert paused.status_code in (200, 409)
    if paused.status_code == 409:
        control(d, "pause")
    after = d.call("/feed")
    assert after["state"] == "paused" and after["batch_no"] == before["batch_no"] + 1
    assert after["clock_xt"].endswith("09:42:00.000Z")
    assert (
        d.db.execute("SELECT count(*) FROM core_feed_receipt WHERE batch_id=?", (batch["id"],)).fetchone()[0]
        == 1
    )
    review = d.call("/decisions/" + decision["id"] + "/review")
    assert [r["activity_code"] for r in review["sources"]] == ["EQUIP"]
    assert review["actual_finish_xt"] is None and review["delta_min"] is None
    assert d.call("/timeline?kind=outcome")["total"] == 1
    assert not d.db.execute("PRAGMA foreign_key_check").fetchall()


@pytest.mark.parametrize(
    "broken",
    [
        {"staff_min": True},
        {"staff_min": -1},
        {"run_id": "unbound"},
        {"activity_code": " "},
        {"external_ref": "other"},
        {"received_xt": "2026-12-25T09:45:00Z"},
        {"completed_xt": "2026-12-25T09:51:00Z"},
        {"extra": 4},
    ],
)
def test_prepared_outcome_file_validation_precedes_install(broken):
    from aimi.dt.picture_import import _validate_outcomes

    ref = {"source": "STF-1", "external_ref": "observed"}
    complete = "2026-12-25T09:49:00Z"
    report = dict(ref, observed_xt=complete, received_xt="2026-12-25T09:50:00Z")
    valid = dict(ref, binding="active", activity_code="INSPECT", staff_min=76, completed_xt=complete)
    _validate_outcomes({"reports": [report], "outcomes": [valid]})
    with pytest.raises(ValueError):
        _validate_outcomes({"reports": [report], "outcomes": [valid | broken]})
    with pytest.raises(ValueError):
        _validate_outcomes({"reports": [report], "outcomes": [valid, valid]})


def test_stream_wakes_only_after_commit_for_this_generation(demo):
    import asyncio

    d = demo
    control(d)
    batch = d.call("/feed/next", {}, client=d.bot)
    path = "/feed/batches/" + batch["id"] + "/confirm"
    registry = d.app.state.feed_changes
    xid, g = d.north["id"], d.north["generation"]

    async def watch():
        with (
            registry.listen(xid, g) as first,
            registry.listen(xid, g) as second,
            registry.listen(xid, "previous-generation") as retired,
            registry.listen(d.yard["id"], d.yard["generation"]) as unrelated,
        ):
            d.call("/reports", next_part(batch, 1), client=d.bot)
            await asyncio.sleep(0)
            assert not first.is_set() and not second.is_set()
            d.db.execute("""CREATE TRIGGER reject_commit BEFORE INSERT ON core_feed_receipt
                BEGIN SELECT RAISE(ABORT,'simulated failure'); END""")
            try:
                d.call(path, proof(batch), client=d.bot, code=500)
            finally:
                d.db.execute("DROP TRIGGER reject_commit")
            await asyncio.sleep(0)
            assert not first.is_set() and not second.is_set()
            response = await asyncio.to_thread(d.call, path, proof(batch), client=d.bot)
            await asyncio.wait_for(asyncio.gather(first.wait(), second.wait()), timeout=0.5)
            assert (
                d.db.execute(
                    "SELECT stream_seq FROM core_feed_receipt WHERE batch_id=?", (batch["id"],)
                ).fetchone()[0]
                == response["seq"]
            )
            assert not retired.is_set() and not unrelated.is_set()
        assert not registry._listeners

    asyncio.run(watch())
