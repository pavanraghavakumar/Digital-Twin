"""North Hall approvals and recorded evidence through real, independently authenticated requests."""

import hashlib
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest
from test_picture import stamp
from test_wave3 import demo as demo

from aimi.dt.picture import check_projections
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


def speed(d, value):
    d.call("/feed/speed", {"speed": value}, version=d.call("/feed")["version"], method="PUT")


def control(d, command="start", code=200):
    return d.call("/feed/" + command, {}, version=d.call("/feed")["version"], code=code)


def simulate(d, body):
    queued = d.call("/runs", body, code=202)
    job = claim(d.db, now=lambda: d.stamp)
    assert job.kind == "dt.run"
    value = evaluate(job.kind, job.payload_json)
    assert finish(d.db, job, value, now=lambda: d.stamp + 1) == "succeeded"
    return d.call("/runs/" + queued["id"])


def setup(d):
    speed(d, 4)
    control(d)
    for _ in range(4):
        d.run()
    conflict = d.call("/conflicts")["items"][0]
    a = d.call(
        "/records/" + conflict["entity_id"] + "/assumptions",
        dict(
            field_code="availability",
            value="known_available",
            reason="The restriction is in the car park.",
            conflict_id=conflict["id"],
        ),
    )
    control(d)
    assert d.run()["clock_xt"].endswith("09:30:00.000Z")
    preview = d.call("/baselines/preview")
    assert preview["record_count"] == 10 and len(preview["gaps"]) == 3
    assert preview["assumptions"][0]["id"] == a["id"]
    d.restricted = d.call(
        "/baselines", dict(name="Restricted 09:30", assumption_ids=[], committed_seq=preview["committed_seq"])
    )
    d.ready = d.call("/baselines", dict(name="Readiness 09:30", assumption_ids=[a["id"]]))
    d.conditions = dict(
        baseline_id=d.ready["id"], objective_id=d.call("/objectives")["items"][0]["id"], horizon_xt=stamp(90)
    )
    existing = d.call("/options")["items"][0]
    saved = d.call("/option-generations", d.conditions)
    assert saved["result"] == "feasible"
    d.plans = {}
    for option in [existing, *saved["options"]]:
        body = dict(d.conditions, option_version_id=option["head"]["id"])
        run = simulate(d, body)
        label = {120: "Fast", 75: "Lean" if run["completion_xt"].endswith("09:55:00.000Z") else "Current"}[
            run["staff_min"]
        ]
        d.plans[label] = run
    assert set(d.plans) == {"Fast", "Lean", "Current"}
    d.ids = [r["id"] for r in d.plans.values()]
    d.comparison = compare(d, "Current", d.ids)
    d.owner = d.client("demo-owner")
    d.reviewer = d.client("reviewer")
    return d


def compare(d, reference, ids):
    return d.call(
        "/comparisons",
        dict(name="Readiness comparison", reference_run_id=d.plans[reference]["id"], run_ids=ids),
    )


def approval(d, plan="Fast", previous=None):
    run = d.plans[plan]
    body = dict(
        comparison_id=d.comparison["id"],
        primary_run_id=run["id"],
        option_version_id=run["option_version_id"],
        run_ids=d.ids,
        rationale="The benefits justify the staffing.",
        outstanding_assumptions=["TF-02 car park only"],
        reconsider_condition="Reconsider if TF-02 is unavailable.",
    )
    if previous:
        body.update(supersedes_decision_id=previous["id"], revision_reason="New staffing information.")
    return body


def approve(d, plan="Fast", previous=None):
    return d.call("/decisions", approval(d, plan, previous), client=d.owner)


def complete(d, expected):
    for _ in range(25):
        result = d.run()
        if result["state"] == "paused":
            assert result["clock_xt"].endswith(expected + ":00.000Z")
            return result
    pytest.fail("Execution did not reach its recorded stop")


def test_dt_f06_a1(demo):
    d = setup(demo)
    rows = {r["run_id"]: r for r in d.comparison["runs"]}
    fast, lean = (rows[d.plans[n]["id"]] for n in ("Fast", "Lean"))
    assert (fast["delta_min"], fast["delta_staff_min"]) == (-25, 45)
    assert (lean["delta_min"], lean["delta_staff_min"]) == (-20, 0)
    pair = compare(d, "Lean", d.ids)
    gain = next(r for r in pair["runs"] if r["run_id"] == fast["run_id"])
    assert gain["delta_min"] == -5 and gain["delta_staff_min"] / 60 == 0.75
    body = dict(d.conditions, option_version_id=fast["option_version_id"])
    blocked = simulate(d, dict(body, baseline_id=d.restricted["id"]))
    delayed = simulate(d, dict(body, deadline_xt=stamp(65)))
    all_rows = compare(d, "Current", [*d.ids, blocked["id"], delayed["id"]])["runs"]
    assert all_rows[-2]["finish_xt"] is None and all_rows[-2]["failure_reasons"]
    for row, field in zip(all_rows[-2:], ["baseline_id", "deadline_xt"], strict=True):
        assert row["rank"] is None and row["delta_min"] is None and not row["matched"]
        assert field in {v["field"] for v in row["differences"]}
    with pytest.raises(sqlite3.IntegrityError, match="sealed"):
        d.db.execute("INSERT INTO dt_comparison_run VALUES(?,?)", (pair["id"], blocked["id"]))
    for table, column in (("dt_comparison", "id"), ("dt_comparison_run", "comparison_id")):
        for verb in (f"UPDATE {table} SET {column}={column}", f"DELETE FROM {table}"):
            with pytest.raises(sqlite3.IntegrityError, match="sealed"):
                d.db.execute(f"{verb} WHERE {column}=?", (pair["id"],))
    assert d.call("/comparisons/" + pair["id"])["runs"] == pair["runs"]


def test_dt_f06_a2(demo):
    d = setup(demo)
    for user, denial in ((d.http, 403), (d.client("admin"), 404), (d.reviewer, 403)):
        d.call("/decisions", approval(d), client=user, code=denial)
    mismatch = dict(approval(d), option_version_id=d.plans["Lean"]["option_version_id"])
    d.call("/decisions", mismatch, client=d.owner, code=422)
    d.db.execute("""CREATE TRIGGER reject_approval BEFORE INSERT ON core_audit_event
                   WHEN NEW.action='dt.decision.recorded' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END""")
    seq = d.call("/records")["committed_seq"]
    d.call("/decisions", approval(d), client=d.owner, code=500)
    assert d.call("/decisions")["total"] == 0
    assert not d.db.execute(
        "SELECT 1 FROM dt_decision_run r LEFT JOIN dt_decision d ON d.id=r.decision_id WHERE d.id IS NULL"
    ).fetchone()
    assert d.call("/records")["committed_seq"] == seq
    d.db.execute("DROP TRIGGER reject_approval")
    first = approve(d)
    assert (
        d.db.execute(
            "SELECT count(*) FROM core_audit_event WHERE action='dt.decision.recorded' AND object_id=?",
            (first["id"],),
        ).fetchone()[0]
        == 1
    )

    def revise(plan):
        return d.owner.post(
            "dt/exercises/" + d.north["id"] + "/decisions",
            json=approval(d, plan, first),
            headers={"X-Generation": d.north["generation"], "Idempotency-Key": "competing-" + plan},
        ).status_code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(revise, ["Fast", "Lean"])) == [200, 409]
    later, old = d.call("/decisions")["items"]
    assert old["id"] == first["id"] and not old["current"] and old["run_ids"] == d.ids
    assert later["current"] and later["supersedes_decision_id"] == first["id"] and later["revision_reason"]
    assert later["decided_by"] == "demo-owner" and later["decided_xt"] == first["decided_xt"]
    assert d.call("/decisions/" + old["id"])["primary_run_id"] == first["primary_run_id"]


@pytest.mark.parametrize("rate", [1, 2, 4])
@pytest.mark.parametrize(
    "plan,end,effort,increase,remaining", [("Fast", "09:54", 136, 16, 6), ("Lean", "09:59", 83, 8, 1)]
)
def test_dt_f07_a1(demo, rate, plan, end, effort, increase, remaining):
    d = setup(demo)
    choice = approve(d, plan)
    path = "/decisions/" + choice["id"]
    speed(d, rate)
    control(d)
    complete(d, end)
    (attempt,) = d.call(path + "/executions")["items"]
    assert attempt["run_id"] == choice["primary_run_id"] and attempt["state"] == "completed"
    result = d.call(path + "/review?execution_id=" + attempt["id"])
    assert (
        result["delta_min"],
        result["delta_staff_min"],
        result["actual_staff_min"],
        result["remaining_min"],
    ) == (4, increase, effort, remaining)
    assert result["objective_met"] and result["actual_finish_xt"].endswith(end + ":00.000Z")
    inspect = next(a for a in result["activities"] if a["activity_code"] == "INSPECT")
    assert inspect["delta_min"] == 4 and inspect["source_report_id"]
    assert inspect["actual_finish_xt"].endswith("09:49:00.000Z" if plan == "Fast" else "09:54:00.000Z")
    assert len(result["sources"]) == 3
    late = d.db.execute(
        """SELECT r.observed_xt-e.start_xt,r.received_xt-e.start_xt,
        b.from_xt < r.received_xt AND b.to_xt >= r.received_xt
        FROM dt_report r JOIN dt_exercise e ON r.exercise_id=e.id
        JOIN core_feed_batch b ON b.id=r.batch_id WHERE r.exercise_id=? AND r.shared_ref='TF-02'
        AND r.observed_xt=e.start_xt+26*60000""",
        (d.north["generation"],),
    ).fetchall()
    assert [tuple(row) for row in late] == [(26 * 60000, 40 * 60000, 1)]
    assert {s["execution_id"] for s in result["sources"]} == {attempt["id"]}
    assert control(d, code=409)["code"] == "NEW_ATTEMPT_REQUIRED"
    early = d.call(path + "/review?at=" + stamp(35))
    assert (
        early["actual_finish_xt"] is None and early["delta_min"] is None and early["delta_staff_min"] is None
    )
    assert all(a["observation"] == "No outcome observed" for a in early["activities"])
    assert not d.db.execute("PRAGMA foreign_key_check").fetchall()


def test_dt_f07_a2(demo):
    d = setup(demo)
    first = approve(d)
    control(d)
    complete(d, "09:54")
    path = "/decisions/" + first["id"] + "/review"
    g = d.north["generation"]

    # API reads use another connection. Snapshot all exercise tables so a write
    # to evidence, the feed or a projection cannot hide behind an unchanged clock.
    def journal_digest():
        digest = hashlib.sha256()
        for line in d.db.iterdump(filter="dt_%"):
            digest.update(line.encode())
            digest.update(b"\n")
        return digest.digest()

    assert check_projections(d.db, g) == []
    sealed = journal_digest()
    before = tuple(d.db.execute("SELECT clock_xt,committed_seq FROM dt_exercise WHERE id=?", (g,)).fetchone())

    def hall(minute):
        snap = d.call("/replay?at=" + stamp(minute))
        assert [r["id"] for r in snap["decisions"]] == [first["id"]]
        return next(r for r in snap["records"] if r["exercise_ref"] == "TF-02")

    initial = hall(30)
    assert initial["conflict"] and initial["availability"] == "known_limited"
    assert hall(39)["source_report_id"] == initial["source_report_id"]
    staff = hall(40)
    assert staff["source"] == "STF-1" and staff["observed_xt"].endswith("09:26:00.000Z")
    assert staff["received_xt"].endswith("09:40:00.000Z") and staff["conflict"]
    assert not hall(45)["conflict"] and hall(45)["source"] == "AER-1"
    assert initial == hall(30)
    timeline = d.call("/timeline?from=" + stamp(30) + "&to=" + stamp(54))
    assert timeline["total"] == len(timeline["items"])
    keys = [(r["receipt_xt"], r["receipt_seq"]) for r in timeline["items"]]
    assert keys == sorted(keys)
    assert d.call("/timeline?kind=outcome")["total"] == 3
    live = d.call("/records")["items"]
    at_end = d.call("/replay?at=" + stamp(54))["records"]
    assert {r["id"] for r in at_end} == {r["id"] for r in live}
    assert [(r["id"], r["availability"], r["freshness"], r["has_conflict"]) for r in live] == [
        (r["id"], r["availability"], r["freshness"], r["conflict"]) for r in at_end
    ]
    assert (
        tuple(d.db.execute("SELECT clock_xt,committed_seq FROM dt_exercise WHERE id=?", (g,)).fetchone())
        == before
    )
    for at in ("bad", stamp(-1), stamp(55)):
        d.call("/replay?at=" + at, code=422)
    d.call("/timeline?from=" + stamp(40) + "&to=" + stamp(39), code=422)
    d.call("/replay?at=" + stamp(54), client=d.client(), code=401)
    assert check_projections(d.db, g) == []
    assert journal_digest() == sealed
    note = dict(
        kind="lesson", body="Verify the reported restriction before the check.", decision_id=first["id"]
    )
    d.call("/review-notes", note, code=403)
    for bad in (
        {"body": "  "},
        {"kind": "follow_up"},
        {"event_entity_id": "extra"},
        {"due_date": "2026-02-30"},
    ):
        d.call("/review-notes", dict(note, **bad), client=d.reviewer, code=422)
    initial = d.call("/review-notes", note, client=d.reviewer)
    owners = d.call("/review-owners", client=d.reviewer)["items"]
    assert "admin" not in {r["username"] for r in owners}
    updated = dict(note, supersedes_id=initial["id"], body="Contact the staff office first.")
    revision = d.call("/review-notes", updated, client=d.reviewer)
    d.call("/review-notes", updated, client=d.reviewer, code=409)
    follow = d.call(
        "/review-notes",
        dict(note, kind="follow_up", owner_user_id=owners[0]["id"], due_date="2027-02-01"),
        client=d.reviewer,
    )
    assert not d.call(path + "?at=" + stamp(40))["notes"]
    d.call("/close", {}, version=d.call()["version"])
    d.call("/review-notes", note, client=d.reviewer, code=409)
    d.call("/open", {}, version=d.call()["version"])
    saved = d.call(path)["notes"]
    assert [v["id"] for v in saved] == [follow["id"], revision["id"], initial["id"]]
    assert [v["current"] for v in saved] == [True, True, False]
    assert saved[0]["owner_name"] == owners[0]["username"]
    assert saved[-1]["created_xt"] == initial["created_xt"]


def test_revision_during_feed_does_not_redirect_and_new_attempt_is_explicit(demo):
    d = setup(demo)
    first = approve(d)
    at_approval = d.call("/replay?at=" + stamp(30))
    control(d)
    d.run()
    control(d, "pause")
    next_choice = approve(d, "Lean", first)
    later = "/decisions/" + next_choice["id"]
    first_path = "/decisions/" + first["id"]
    body = dict(decision_id=next_choice["id"], reason="Repeat with the revised plan.")
    d.call("/executions", body, code=409)
    control(d)
    complete(d, "09:54")
    original = d.call(first_path + "/review")
    assert original["actual_staff_min"] == 136 and d.call(later + "/review")["execution"] is None
    assert d.call("/replay?at=" + stamp(30))["decisions"][0]["id"] == first["id"]
    d.call("/executions", dict(body, reason=" "), code=422)
    d.call("/executions", dict(body, decision_id=first["id"]), code=409)
    second = d.call("/executions", body)
    d.call("/executions", body, code=409)
    assert second["id"] != original["execution"]["id"] and second["run_id"] == next_choice["primary_run_id"]
    control(d)
    complete(d, "10:23")
    reviewed = d.call(later + "/review")
    assert reviewed["actual_staff_min"] == 83 and reviewed["objective_met"] is False
    assert d.call(first_path + "/review")["sources"] == original["sources"]
    d.call(first_path + "/review?execution_id=" + second["id"], code=404)
    assert {r["activity_code"] for r in reviewed["sources"]} == {"EQUIP", "INSPECT", "REPORT"}
    # Both branches have identical activity codes. Only the pinned run and
    # attempt may determine whose receipts appear within each window.
    for route, choice, review, start, end in (
        (first_path, first, original, "09:30", "09:54"),
        (later, next_choice, reviewed, "09:54", "10:23"),
    ):
        listing = d.call(route + "/executions")
        assert listing["total"] == 1
        (execution,) = listing["items"]
        assert execution["id"] == review["execution"]["id"]
        # Attempt numbering is local to the decision. The stable ID is global.
        assert execution["state"] == "completed" and execution["attempt_no"] == 1
        assert execution["started_xt"].endswith(start + ":00.000Z")
        assert execution["finished_xt"].endswith(end + ":00.000Z")
        assert execution["run_id"] == choice["primary_run_id"]
        assert execution["option_version_id"] == choice["option_version_id"]
        assert {r["execution_id"] for r in review["sources"]} == {execution["id"]}
    assert d.call("/replay?at=" + stamp(30))["decisions"] == at_approval["decisions"]
    assert d.call("/replay?at=" + stamp(30))["outcomes"] == []
    assert check_projections(d.db, d.north["generation"]) == []
    assert not d.db.execute("PRAGMA foreign_key_check").fetchall()


def test_dt_f08_a1(demo):
    d = demo
    item = d.call("/updates")["items"][0]
    assert item["report_count"] == 1 and item["validation_status"] == "verified"
    path = "/updates/" + item["id"] + "/apply"
    d.call(path, {}, version=1, client=d.client("viewer"), code=403)
    result = d.call(path, {}, version=1, key="apply")
    assert result["imported_count"] == 1 and result["clock_xt"].endswith("09:00:00.000Z")
    assert d.call(path, {}, version=1, key="apply") == result
    d.call(path, {}, version=1, code=409)
    manual = dict(
        data_origin="synthetic",
        source="STF-1",
        external_ref="manual-offline",
        shared_ref="TF-01",
        observed_xt=stamp(-2),
        values={"status_note": "Reviewed offline"},
    )
    assert d.call("/reports", [manual])["accepted"]
    assert d.call("/reports", [dict(manual, external_ref="execution:forged")])["rejected"]
    setup(d)
    choice = approve(d)
    assert d.call("/decisions/" + choice["id"])["primary_run_id"] == d.plans["Fast"]["id"]


def test_dt_f08_a2(demo):
    from contextlib import closing
    from uuid import uuid4

    from aimi.core.archives.service import ArchiveStore
    from aimi.core.db import connect
    from aimi.core.recovery.activation import restore

    d = setup(demo)
    first = approve(d)
    control(d)
    complete(d, "09:54")
    note = d.call(
        "/review-notes",
        dict(kind="lesson", body="Double check the store.", decision_id=first["id"]),
        client=d.reviewer,
    )
    with closing(connect(d.path)) as check:
        admin = check.execute("SELECT id FROM core_user WHERE username='admin'").fetchone()[0]
    store = ArchiveStore(d.path, admin)
    archive = store.create(d.north["id"])["id"]
    restored = restore(store, archive, str(uuid4()), {d.north["id"]: d.north["generation"]})
    d.north["generation"] = restored["generations"][d.north["id"]]
    item = d.call("/decisions")["items"][0]
    assert item["decided_xt"] == first["decided_xt"] and item["id"] != first["id"]
    review = d.call("/decisions/" + item["id"] + "/review")
    assert (
        review["notes"][0]["body"] == note["body"] and review["notes"][0]["created_xt"] == note["created_xt"]
    )
    assert review["actual_staff_min"] == 136 and review["delta_min"] == 4
    assert d.call("/runs/" + item["primary_run_id"])["result_sha256"] == d.plans["Fast"]["result_sha256"]
    assert d.call("/comparisons/" + item["comparison_id"])["runs"][0]["matched"]
    assert not d.db.execute("PRAGMA foreign_key_check").fetchall()


def test_prepared_correction_is_scoped_atomic_and_receipt_ordered(demo):
    d = setup(demo)
    decision = approve(d)
    g = d.north["generation"]
    path = "/decisions/" + decision["id"] + "/review"
    control(d)
    d.run()
    control(d, "pause")
    assert (
        d.call("/clock", dict(action="advance", to_xt=stamp(50)), version=d.call()["version"], code=409)[
            "code"
        ]
        == "EXECUTION_ACTIVE"
    )
    control(d)
    complete(d, "09:54")
    before = d.call(path)
    original = next(o for o in before["sources"] if o["activity_code"] == "INSPECT")
    pending = next(u for u in d.call("/updates")["items"] if not u["applied_at"])
    d.call("/updates/" + pending["id"] + "/apply", {}, version=pending["version"])
    start = d.db.execute("SELECT start_xt FROM dt_exercise WHERE id=?", (g,)).fetchone()[0]
    assert (
        d.db.execute(
            "SELECT received_xt FROM dt_report WHERE package_update_id=?", (pending["id"],)
        ).fetchone()[0]
        == start + 54 * 60000
    )

    def stage(number, **changes):
        uid = "correction-" + str(number)
        report = dict(
            data_origin="synthetic",
            source="STF-1",
            external_ref=uid,
            shared_ref="TF-02",
            observed_xt=stamp(49),
            received_xt=stamp(number),
            values=dict(status_note="Corrected staff time"),
        )
        observation = dict(
            execution_id=original["execution_id"],
            run_id=decision["primary_run_id"],
            activity_code="INSPECT",
            source="STF-1",
            external_ref=uid,
            completed_xt=stamp(49),
            staff_min=77,
            received_xt=stamp(number),
            supersedes_id=original["id"],
        )
        observation.update(changes)
        payload = dict(
            mode="prepared",
            data_origin="synthetic",
            name=uid,
            effective_xt=stamp(number),
            reports=[report],
            outcomes=[observation],
        )
        d.db.execute(
            """INSERT INTO dt_package_update(id,exercise_id,sequence_no,name,effective_xt,payload_json)
                     VALUES(?,?,?,?,?,?)""",
            (uid, g, number, uid, start + number * 60000, json.dumps(payload)),
        )
        return "/updates/" + uid + "/apply"

    def snapshot():
        return tuple(
            d.db.execute(
                """SELECT clock_xt,committed_seq,
            (SELECT count(*) FROM dt_report WHERE exercise_id=e.id),
            (SELECT count(*) FROM dt_outcome WHERE exercise_id=e.id)
            FROM dt_exercise e WHERE e.id=?""",
                (g,),
            ).fetchone()
        )

    unchanged = snapshot()
    for changes, status in (
        (dict(execution_id="foreign"), 404),
        (dict(run_id=d.plans["Lean"]["id"]), 404),
        (dict(activity_code="EQUIP"), 422),
        (dict(staff_min=-1), 422),
        (dict(received_xt=stamp(48)), 422),
        (dict(supersedes_id=None), 422),
    ):
        d.call(stage(55, **changes), {}, version=1, code=status)
        assert snapshot() == unchanged and d.call(path)["sources"] == before["sources"]
        d.db.execute("DELETE FROM dt_package_update WHERE id='correction-55'")
    d.call(stage(55), {}, version=1)
    revised = d.call(path + "?at=" + stamp(55))
    assert revised["actual_staff_min"] == 137 and revised["delta_staff_min"] == 17
    assert len(revised["sources"]) == 4
    assert revised["sources"][-1]["supersedes_id"] == original["id"]
    assert d.call(path + "?at=" + stamp(54))["sources"] == before["sources"]
    unchanged = snapshot()
    d.call(stage(56, staff_min=78), {}, version=1, code=422)
    assert snapshot() == unchanged and d.call(path)["sources"] == revised["sources"]
