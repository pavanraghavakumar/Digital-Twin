"""R3. Review a pinned execution as reports, an unmatched legacy row and corrections arrive."""

import json

from test_decision_path import approval, approve, complete, control, setup
from test_picture import stamp
from test_wave3 import demo as demo

from aimi.dt.picture import check_projections
from aimi.dt.picture.common import instant, iso
from aimi.dt.stream import RETENTION


def test_current_snapshot_on_an_idle_exercise_does_not_resync_forever(demo):
    d = demo
    control(d)
    control(d, "pause")
    current = d.call("/status")["seq"]
    d.db.execute(
        "UPDATE core_change_event SET occurred_at=? WHERE exercise_id=?",
        (d.stamp - RETENTION, d.north["generation"]),
    )
    resync = d.call("/stream?after=0&once=true")
    assert [row["topic"] for row in resync] == ["resync"]
    assert d.call("/status")["seq"] == current
    same = f"/stream?after={current}&once=true"
    assert d.call(same) == []
    assert d.call(same + "&generation=retired")[0]["topic"] == "resync"
    assert d.call(f"/stream?after={current + 1}&once=true")[0]["topic"] == "resync"
    control(d)
    # A cursor that was current and has since fallen behind must still resnapshot.
    assert d.call(same)[0]["topic"] == "resync"
    latest = d.call("/status")["seq"]
    assert latest > current and d.call(f"/stream?after={latest}&once=true") == []


def _stage(d, minute, source, **changes):
    """Insert one synthetic package fixture. Only the authenticated apply route may publish it."""
    key = f"r3-update-{minute}"
    ref = dict(source="STF-1", external_ref=key, received_xt=stamp(minute))
    report = dict(
        **ref,
        shared_ref="TF-02",
        data_origin="synthetic",
        observed_xt=source["completed_xt"],
        values={"status_note": "Corrected effort"},
    )
    outcome = dict(
        **ref,
        execution_id=source["execution_id"],
        run_id=source["run_id"],
        activity_code="INSPECT",
        completed_xt=source["completed_xt"],
        staff_min=source["staff_min"] + 1,
        supersedes_id=source["id"],
    )
    payload = dict(
        mode="prepared",
        data_origin="synthetic",
        name=key,
        effective_xt=stamp(minute),
        reports=[report],
        outcomes=[outcome | changes],
    )
    d.db.execute(
        """INSERT INTO dt_package_update(id,exercise_id,sequence_no,name,effective_xt,payload_json)
           VALUES(?,?,?,?,?,?)""",
        (key, d.north["generation"], minute, key, instant(stamp(minute)), json.dumps(payload)),
    )
    return "/updates/" + key + "/apply"


def _reject(d, path, body, status, **kwargs):
    def material():
        return tuple(
            d.db.execute(
                """SELECT clock_xt,committed_seq,
                  (SELECT count(*) FROM dt_report WHERE exercise_id=e.id),
                  (SELECT count(*) FROM dt_outcome WHERE exercise_id=e.id),
                  (SELECT count(*) FROM dt_decision WHERE exercise_id=e.id),
                  (SELECT count(*) FROM dt_decision_run),
                  (SELECT count(*) FROM dt_package_update WHERE applied_at IS NOT NULL),
                  (SELECT count(*) FROM core_audit_event WHERE action IN ('dt.update.applied','dt.decision.recorded'))
                FROM dt_exercise e WHERE e.id=?""",
                (d.north["generation"],),
            ).fetchone()
        )

    seq = d.call()["seq"]
    before = material()
    d.call(path, body, code=status, **kwargs)
    assert before == material()
    assert d.call(f"/stream?after={seq}&once=true") == []


def _first(d):
    setup(d)
    first = approve(d)
    control(d)
    complete(d, "09:54")
    update = next(u for u in d.call("/updates")["items"] if not u["applied_at"])
    d.call("/updates/" + update["id"] + "/apply", {}, version=update["version"])
    review = d.call("/decisions/" + first["id"] + "/review")
    return first, next(s for s in review["sources"] if s["activity_code"] == "INSPECT")


def test_late_correction_is_published_at_application_only_with_matching_file_receipts(demo):
    d = demo
    first, inspection = _first(d)
    path = "/decisions/" + first["id"] + "/review"
    # Pretending that this was a matching pair by guessing the paused clock must not work.
    forged = _stage(d, 53, inspection, received_xt=stamp(54))
    _reject(d, forged, {}, 422, version=1)
    d.db.execute("DELETE FROM dt_package_update WHERE id='r3-update-53'")
    valid = _stage(d, 53, inspection)
    d.call(valid, {}, version=1)
    before = d.call(path + "?at=" + iso(instant(stamp(54)) - 1))
    assert before["sources"][-1]["id"] == inspection["id"]
    corrected = d.call(path + "?at=" + stamp(54))
    assert corrected["sources"][-1]["received_xt"] == stamp(54)
    assert corrected["sources"][-1]["supersedes_id"] == inspection["id"]
    assert (corrected["actual_staff_min"], corrected["delta_staff_min"]) == (137, 17)


def _quarantine(d, decision):
    # The delayed 09:26 report has no unique historical attempt. Completion is not receipt.
    row = d.db.execute(
        """SELECT id AS source_report_id,exercise_id,receipt_seq,observed_xt AS completed_xt
           FROM dt_report WHERE exercise_id=? AND observed_xt=? AND received_xt=? AND shared_ref='TF-02'""",
        (d.north["generation"], instant(stamp(26)), instant(stamp(40))),
    ).fetchone()
    ambiguous = dict(
        row,
        decision_id=decision["id"],
        run_id=decision["primary_run_id"],
        activity_code="INSPECT",
        attempt_no=None,
        staff_min=999,
    )
    for key, changes in (
        ("unmatched", {}),
        ("wrong-sequence", {"receipt_seq": 0}),
        ("other-generation", {"exercise_id": d.yard["generation"]}),
        ("missing-source", {"source_report_id": "missing"}),
    ):
        d.db.execute(
            "INSERT INTO dt_migration_issue(id,source_key,reason,raw_json) VALUES(?,?,?,?)",
            (key, "outcome/" + key, "No matching historical attempt", json.dumps(ambiguous | changes)),
        )


def prepare_receipt_history(d):
    first, original = _first(d)
    _quarantine(d, first)
    second = approve(d, "Lean", first)
    _reject(d, "/decisions", approval(d, "Fast", first), 409, client=d.owner)
    mismatch = dict(approval(d, "Lean", second), primary_run_id=first["primary_run_id"])
    _reject(d, "/decisions", mismatch, 422, client=d.owner)
    other = d.call("/executions", dict(decision_id=second["id"], reason="Test the lean revision."))
    control(d)
    complete(d, "10:23")
    review = d.call("/decisions/" + second["id"] + "/review")
    inspection = next(s for s in review["sources"] if s["activity_code"] == "INSPECT")
    assert inspection["execution_id"] == other["id"]
    # Same activity code, matching time and correct run, but a predecessor from another attempt.
    crossed = _stage(d, 84, inspection, supersedes_id=original["id"])
    _reject(d, crossed, {}, 422, version=1)
    d.db.execute("DELETE FROM dt_package_update WHERE id='r3-update-84'")
    valid = _stage(d, 84, original)
    _reject(d, valid, {}, 409, version=3)
    before = d.call()["seq"]
    receipt = d.call(valid, {}, version=1, key="correct-once")
    assert d.call(valid, {}, version=1, key="correct-once") == receipt
    assert [e["topic"] for e in d.call(f"/stream?after={before}&once=true")] == ["dt.update.applied"]
    stale = _stage(d, 85, original)
    _reject(d, stale, {}, 422, version=1)
    d.call("/clock", dict(action="advance", to_xt=stamp(86)), version=d.call()["version"])
    return (first, original["execution_id"]), (second, other["id"])


def test_pinned_receipt_history_across_revisions_and_an_unmatched_report(demo):
    d = demo
    fast, lean = prepare_receipt_history(d)
    # The immutable source ledger determines what was known, including superseded records.
    moments = [
        iso(instant(stamp(minute)) + offset)
        for minute in (39, 40, 49, 54, 74, 78, 83, 84)
        for offset in (-1, 0, 1)
    ]
    for decision, eid in (fast, lean):
        original = next(r for r in d.plans.values() if r["id"] == decision["primary_run_id"])
        saved = d.call("/runs/" + original["id"])
        for key in ("input_sha256", "result_sha256"):
            assert saved[key] == original[key]
        path = f"/decisions/{decision['id']}/review?execution_id={eid}&at="
        ledger = d.db.execute(
            """SELECT o.*,r.received_xt FROM dt_outcome o JOIN dt_report r ON o.source_report_id=r.id
               WHERE o.execution_id=? ORDER BY r.received_xt,r.receipt_seq""",
            (eid,),
        ).fetchall()
        for at in moments:
            if at < decision["decided_xt"]:
                d.call(path + at, code=404, client=d.reviewer)
                continue
            result = d.call(path + at, client=d.reviewer)
            visible = [r for r in ledger if r["received_xt"] <= instant(at)]
            current = {r["activity_code"]: r for r in visible}
            assert [r["id"] for r in result["sources"]] == [r["id"] for r in visible]
            expected_count = int(eid == fast[1] and at >= stamp(40))
            assert result["unlinked_count"] == expected_count, at
            replay = d.call("/replay?at=" + at, client=d.reviewer)
            selected = {o["id"] for o in replay["outcomes"] if o["execution_id"] == eid}
            assert selected == {r["id"] for r in current.values()}
            for activity in result["activities"]:
                entry = current.get(activity["activity_code"])
                if entry is None:
                    assert activity["observation"] == "No outcome observed"
                    assert activity["delta_min"] is None and activity["delta_staff_min"] is None
                else:
                    assert activity["source_report_id"] == entry["source_report_id"]
                    assert (
                        activity["delta_min"]
                        == (entry["completed_xt"] - instant(activity["projected_finish_xt"])) / 60000
                    )
                    assert activity["delta_staff_min"] == entry["staff_min"] - activity["projected_staff_min"]
            if len(current) == 3:
                effort = sum(o["staff_min"] for o in current.values())
                assert result["actual_staff_min"] == effort
                assert result["delta_staff_min"] == effort - original["staff_min"]
                assert result["delta_min"] == (4 if eid == fast[1] else 28)
            else:
                assert result["delta_min"] is None and result["delta_staff_min"] is None
    assert not d.db.execute("PRAGMA foreign_key_check").fetchall()
    assert check_projections(d.db, d.north["generation"]) == []
