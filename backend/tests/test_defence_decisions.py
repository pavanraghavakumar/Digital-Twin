"""Fresh defence projections, paired worker analyses, human decisions and evidence boundaries."""

from collections import Counter, defaultdict
from contextlib import ExitStack
from datetime import datetime, timedelta
from statistics import median
from uuid import uuid4

import pytest
import test_wave3
from test_decision_path import complete, control, simulate, speed

from aimi.core.archives.service import ArchiveStore
from aimi.core.recovery.activation import restore
from aimi.dt.packages import seed_examples
from aimi.dt.picture import check_projections
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


@pytest.fixture(scope="module")
def exercises(tmp_path_factory):
    installed = {}

    def install(path):
        rows = seed_examples(path, include_lantern=True, include_training=True)
        installed.update((row["code"], row) for row in rows)
        return installed["EX-NORTH-01"], installed["EX-YARD-01"]

    with ExitStack() as stack:
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(test_wave3, "seed_examples", install)
            demo = test_wave3.Demo(stack, tmp_path_factory.mktemp("decisions") / "aimi.sqlite")
        demo.owner = demo.client("demo-owner")
        demo.reviewer = demo.client("reviewer")
        demo.viewer = demo.client("viewer")
        yield demo, installed
        assert demo.db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not demo.db.execute("PRAGMA foreign_key_check").fetchall()


def _automatic(d, runs, baseline, objective):
    ids = {r["id"] for r in runs}
    options = {r["option_version_id"]: r for r in runs}
    path = f"/runs/{runs[0]['id']}/automatic-study"
    pending = d.call(path)
    assert pending["state"] == "running" and pending["advice_status"] == "queued"
    assert set(pending["run_ids"]) == ids and pending["pending"] == pending["total"] == 48
    # No separate request for a case set, batch or recommendation. Both projections share one job set.
    assert d.call(f"/runs/{runs[1]['id']}/automatic-study")["batch_id"] == pending["batch_id"]
    jobs = Counter()
    while job := claim(d.db, now=lambda: d.stamp + 100):
        assert job.generation == d.north["generation"]
        jobs[job.kind] += 1
        outcome = evaluate(job.kind, job.payload_json)
        assert finish(d.db, job, outcome, now=lambda: d.stamp + 101) == "succeeded"
    assert jobs == {"dt.run": 48, "dt.advice": 1}
    done = d.call(path)
    assert done["state"] == "complete" and done["advice_status"] == "succeeded"
    assert done["evaluated"] == 48 and done["pending"] == 0
    assert done["study_key"] == pending["study_key"] and done["batch_id"] == pending["batch_id"]
    analysis = d.call(f"/batches/{done['batch_id']}/analysis", client=d.reviewer)
    advice = d.call(f"/recommendations/{done['recommendation_id']}", client=d.owner)
    for saved in (done, analysis, advice):
        assert saved["baseline_id"] == baseline and saved["objective_id"] == objective
        assert saved["case_set_id"] == pending["case_set_id"]
    assert analysis["finished"] and analysis["evaluated"] == 48 and not analysis["failed"]
    assert advice["approval_required"] and advice["case_count"] == 24
    assert "Unvalidated" in advice["validation_state"] and advice["explanation"]
    assert advice["model_sha256"] and advice["model"]["version"] and advice["result_sha256"]
    assert {item["option_version_id"] for item in advice["candidates"]} == options.keys()
    draws = set()
    for item in advice["candidates"]:
        run = options[item["option_version_id"]]
        assert item["completion_xt"] == run["completion_xt"] and item["staff_min"] == run["staff_min"]
        assert item["feasible"] == run["objective_met"] and item["timeline"]
        assert item["contributions"] and 0 <= item["score_min"] <= item["score"] <= item["score_max"] <= 1
        outlook = item["outlook"]
        draws.add(outlook["sample_sha256"])
        rate = outlook["attainment"]
        assert rate["evaluated"] == 2000 and rate["lower_95"] <= rate["frequency"] <= rate["upper_95"]
        assert 0 <= rate["met"] <= outlook["finished"] <= rate["evaluated"]
    assert len(draws) == 1
    eligible = [c for c in advice["candidates"] if c["feasible"] and not c["limitations"]]
    if d.north["code"] in {"EX-LANTERN-01", "EX-PORT-01"}:
        # A single berth activity and a 30-minute joint briefing fall outside the training data.
        assert not eligible
        assert all(c["support"] == "insufficient_support" and c["limitations"] for c in advice["candidates"])
    assert advice["recommended_option_version_id"] == (eligible[0]["option_version_id"] if eligible else None)
    assert d.call(path)["recommendation_id"] == advice["id"]
    assert claim(d.db, now=lambda: d.stamp + 500) is None
    assert not d.call("/decisions")["items"]
    return analysis


def _paired_timing(analysis, runs):
    # Independently reconstruct the displayed signed deltas from matching case results, not row order.
    cells = defaultdict(dict)
    for cell in analysis["cells"]:
        assert cell["status"] == "succeeded" and cell["completion_xt"]
        cells[cell["case_id"]][cell["option_version_id"]] = cell
    (pair,) = analysis["pairs"]
    versions = [pair["reference_version_id"], pair["option_version_id"]]
    assert set(versions) == {r["option_version_id"] for r in runs}
    assert set(pair["case_ids"]) == cells.keys() and len(cells) == pair["evaluated"] == 24
    durations, efforts = [], []
    for by_version in cells.values():
        first, second = (by_version[key] for key in versions)
        assert first["changes"] == second["changes"] and first["sample_id"] == second["sample_id"]
        start, end = (datetime.fromisoformat(c["completion_xt"]) for c in (first, second))
        durations.append((end - start).total_seconds() / 60)
        efforts.append(second["staff_min"] - first["staff_min"])
    for key, values in (("finish_delta_min", durations), ("effort_delta_staff_min", efforts)):
        result = pair[key]
        assert result["count"] == 24
        assert (result["minimum"], result["median"], result["maximum"]) == (
            min(values),
            median(values),
            max(values),
        )


def _approve(d, runs):
    ids = [r["id"] for r in runs]
    (chosen,) = [r for r in runs if r["objective_met"]]
    pair = d.call("/comparisons", dict(name="Readiness handover", reference_run_id=ids[0], run_ids=ids))
    assert pair["created_by"] == "demo-planner" and {r["run_id"] for r in pair["runs"]} == set(ids)
    assert all(r["matched"] and not r["study_only"] for r in pair["runs"])
    decision = dict(
        comparison_id=pair["id"],
        run_ids=ids,
        primary_run_id=chosen["id"],
        option_version_id=chosen["option_version_id"],
        rationale="Select the only plan meeting the exercise deadline within the staff limit.",
        outstanding_assumptions=[],
        reconsider_condition="Revisit if the scheduled team is unavailable.",
    )
    d.call("/decisions", decision, code=403)
    d.call("/decisions", decision, client=d.reviewer, code=403)
    assert not d.call("/decisions")["items"]
    approved = d.call("/decisions", decision, client=d.owner)
    assert approved["current"] and approved["decided_by"] == "demo-owner"
    assert approved["primary_run_id"] == chosen["id"] and approved["comparison_id"] == pair["id"]
    return approved, chosen


def _review(d, approved, chosen):
    path = f"/decisions/{approved['id']}"
    assert not d.call(path + "/executions")["items"]
    speed(d, 4)
    control(d)
    code = d.north["code"]
    if code == "EX-PORT-01":
        complete(d, "11:22")
    elif code == "EX-YARD-01":
        complete(d, "09:45")
    else:
        # Story milestones are illustrative. Even after the deadline the feed has no muster receipt.
        for _ in range(7):
            result = d.run()
        assert result["clock_xt"].endswith("09:42:00.000Z")
        control(d, "pause")
    (attempt,) = d.call(path + "/executions")["items"]
    assert attempt["run_id"] == chosen["id"] and attempt["option_version_id"] == chosen["option_version_id"]
    url = path + "/review?execution_id=" + attempt["id"]
    review = d.call(url, client=d.reviewer)
    assert review["decision"]["id"] == approved["id"] and review["execution"]["id"] == attempt["id"]
    assert review["projected_finish_xt"] == chosen["completion_xt"]
    assert review["projected_staff_min"] == chosen["staff_min"]
    if code == "EX-PORT-01":
        assert attempt["state"] == "completed" and review["objective_met"] is True
        assert review["actual_finish_xt"].endswith("11:22:00.000Z")
        assert (review["actual_staff_min"], review["delta_min"], review["delta_staff_min"]) == (88, 2, 8)
        assert review["sources"] and review["activities"][0]["source_report_id"]
        blocked = d.call(
            f"/executions/{attempt['id']}/observations",
            dict(
                decision_id=approved["id"],
                run_id=chosen["id"],
                observations=[
                    dict(
                        activity_code="SERVICE",
                        completed_xt=review["actual_finish_xt"],
                        staff_min=1,
                        summary="Replacement refused.",
                    )
                ],
            ),
            code=409,
        )
        assert blocked["code"] == "OBSERVATIONS_UNAVAILABLE"
        body = "Account for two additional minutes of service time at the next handover."
    else:
        assert attempt["state"] == "active"
        assert not review["sources"] and not d.call("/timeline?kind=outcome")["items"]
        assert review["objective_met"] is review["actual_finish_xt"] is review["actual_staff_min"] is None
        assert all(
            r["observation"] == "No outcome observed" and not r["outcome_id"] for r in review["activities"]
        )
        body = "Collect completion receipts before drawing conclusions from projected activity."
    note = dict(kind="lesson", decision_id=approved["id"], body=body)
    d.call("/review-notes", note, client=d.viewer, code=403)
    recorded = d.call("/review-notes", note, client=d.reviewer)
    assert recorded["id"] in {n["id"] for n in d.call(url, client=d.viewer)["notes"]}
    assert (
        d.call(f"/runs/{chosen['id']}/playback", client=d.reviewer)["result_sha256"]
        == chosen["result_sha256"]
    )
    if code != "EX-PORT-01":
        observed = (
            [("INSPECT", 13, 26), ("SERVICE", 17, 34), ("HANDOVER", 24, 7)]
            if code == "EX-YARD-01"
            else [("INTRO", 29, 29), ("LUMA", 38, 8), ("VALE", 41, 13)]
        )
        _record(d, attempt, observed)


def _record(d, attempt, observed):
    start = datetime.fromisoformat(attempt["started_xt"])
    rows = [
        dict(
            activity_code=name,
            completed_xt=(start + timedelta(minutes=elapsed)).isoformat(),
            staff_min=charged,
            summary=f"Observer checked the {name} register.",
        )
        for name, elapsed, charged in observed
    ]
    body = dict(decision_id=attempt["decision_id"], run_id=attempt["run_id"], observations=rows)
    path = f"/executions/{attempt['id']}/observations"
    review_url = f"/decisions/{attempt['decision_id']}/review?execution_id={attempt['id']}"
    g = d.north["generation"]
    old_clock = d.call("/status")["clock_xt"]
    prior_package = d.db.execute(
        "SELECT * FROM dt_package_update WHERE exercise_id=? ORDER BY sequence_no", (g,)
    ).fetchall()
    prior_reports = d.db.execute("SELECT count(*) FROM dt_report WHERE exercise_id=?", (g,)).fetchone()[0]
    original = d.call("/runs/" + attempt["run_id"])
    d.call(path, body, client=d.reviewer, code=403)
    d.call(path, body, client=d.owner, code=403)
    d.call(path, body, client=d.viewer, code=403)
    d.call(path, body, exercise=dict(d.north, generation="stale"), code=409)
    d.call(path, body, exercise=d.yard if d.yard["id"] != d.north["id"] else d.foreign, code=404)
    d.call(path, dict(body, run_id="wrong"), code=409)
    d.call(path, dict(body, decision_id="wrong"), code=409)
    d.call(path, dict(body, observations=rows[:-1]), code=422)
    d.call(path, dict(body, observations=rows + [rows[0]]), code=422)
    for bad in (
        dict(completed_xt=(start - timedelta(seconds=1)).isoformat()),
        dict(completed_xt=(start + timedelta(days=1)).isoformat()),
        dict(completed_xt="2026-12-25T11:22:00"),
        dict(activity_code="UNKNOWN"),
        dict(staff_min=0),
        dict(staff_min=True),
        dict(summary=" "),
        dict(summary="AIMI/FICTIONAL/1 invalid"),
    ):
        d.call(path, dict(body, observations=rows[:-1] + [rows[-1] | bad]), code=422)
    assert (
        d.db.execute("SELECT count(*) FROM dt_report WHERE exercise_id=?", (g,)).fetchone()[0]
        == prior_reports
    )
    assert not d.db.execute(
        "SELECT 1 FROM dt_source WHERE exercise_id=? AND code='EX-CONTROL'", (g,)
    ).fetchone()
    key = str(uuid4())
    result = d.call(path, body, key=key)
    assert result["execution_id"] == attempt["id"] and result["imported_count"] == len(rows)
    assert d.call(path, body, key=key) == result
    d.call(path, dict(body, observations=[rows[0] | dict(summary="Changed.")] + rows[1:]), key=key, code=409)
    d.call(path, body, code=409)
    review = d.call(review_url, client=d.reviewer)
    assert review["execution"]["state"] == "completed" and review["execution"]["finished_xt"] == old_clock
    assert review["actual_staff_min"] == sum(item["staff_min"] for item in rows)
    assert review["objective_met"] is (d.north["code"] == "EX-YARD-01")
    assert len(review["sources"]) == len(rows)
    assert all(src["source"] == "EX-CONTROL" and src["received_xt"] == old_clock for src in review["sources"])
    by_code = {src["activity_code"]: src for src in review["sources"]}
    for row in rows:
        source = by_code[row["activity_code"]]
        assert source["summary"] == row["summary"] and source["staff_min"] == row["staff_min"]
        assert datetime.fromisoformat(source["completed_xt"]) == datetime.fromisoformat(row["completed_xt"])
        assert source["observed_xt"] == source["completed_xt"]
        assert source["source_report_id"]
    assert d.call("/runs/" + attempt["run_id"])["result_sha256"] == original["result_sha256"]
    assert d.call("/status")["clock_xt"] == old_clock
    assert (
        d.db.execute(
            "SELECT * FROM dt_package_update WHERE exercise_id=? ORDER BY sequence_no", (g,)
        ).fetchall()
        == prior_package
    )
    assert not check_projections(d.db, g)
    earlier = (
        (datetime.fromisoformat(old_clock) - timedelta(milliseconds=1))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    previous = d.call(review_url + "&at=" + earlier)
    assert previous["execution"]["state"] == "active" and not previous["sources"]
    assert not d.call("/replay?at=" + earlier)["outcomes"]
    assert len(d.call("/timeline?kind=outcome")["items"]) == len(rows)
    assert (
        d.db.execute(
            "SELECT count(*) FROM core_audit_event WHERE action='dt.execution.observed' AND object_id=?",
            (attempt["id"],),
        ).fetchone()[0]
        == 1
    )
    subject = d.db.execute(
        "SELECT shared_ref FROM dt_report WHERE id=?", (review["sources"][0]["source_report_id"],)
    ).fetchone()[0]
    spoof = dict(
        data_origin="synthetic",
        source="EX-CONTROL",
        shared_ref=subject,
        observed_xt=old_clock,
        external_ref="unauthorised",
        withdraws_id=review["sources"][0]["source_report_id"],
    )
    assert d.call("/reports", [spoof])["rejected"]
    if d.north["code"] == "EX-LANTERN-01":
        actor = d.db.execute("SELECT id FROM core_user WHERE username='admin'").fetchone()[0]
        store = ArchiveStore(d.path, actor)
        archive = store.create(d.north["id"])["id"]
        restored = restore(store, archive, str(uuid4()), {d.north["id"]: g})
        d.call(path, body, key=key, code=409)
        d.north["generation"] = restored["generations"][d.north["id"]]
        decision = d.call("/decisions")["items"][0]
        restored_review = d.call("/decisions/" + decision["id"] + "/review")
        assert restored_review["actual_staff_min"] == review["actual_staff_min"]
        assert [s["summary"] for s in restored_review["sources"]] == [s["summary"] for s in review["sources"]]
        assert all(s["source"] == "EX-CONTROL" for s in restored_review["sources"])


def test_airbase_recorded_receipt_uses_authorised_attempt_and_manual_effort(exercises):
    d, installed = exercises
    d.north = installed["EX-AIR-01"]
    d.foreign = installed["EX-NORTH-01"]
    speed(d, 4)
    for minute in ("05", "06", "07", "08"):
        control(d)
        complete(d, "14:" + minute)
    baseline = d.call("/baselines", dict(name="New airbase receipt", assumption_ids=[]))
    (objective,) = d.call("/objectives")["items"]
    runs = [
        simulate(
            d,
            dict(
                baseline_id=baseline["id"],
                objective_id=objective["id"],
                option_version_id=option["head"]["id"],
                horizon_xt="2026-12-25T14:30:00Z",
            ),
        )
        for option in d.call("/options")["items"]
    ]
    chosen = min(runs, key=lambda run: run["staff_min"])
    ids = [run["id"] for run in runs]
    pair = d.call("/comparisons", dict(name="Airbase checks", run_ids=ids, reference_run_id=ids[0]))
    approval = d.call(
        "/decisions",
        dict(
            comparison_id=pair["id"],
            run_ids=ids,
            primary_run_id=chosen["id"],
            option_version_id=chosen["option_version_id"],
            rationale="Keep a minute for the handover.",
            outstanding_assumptions=[],
            reconsider_condition="Reconsider if a report is withdrawn.",
        ),
        client=d.owner,
    )
    control(d)
    (attempt,) = d.call(f"/decisions/{approval['id']}/executions")["items"]
    assert (
        d.call(
            f"/executions/{attempt['id']}/observations",
            dict(
                run_id=chosen["id"],
                decision_id=approval["id"],
                observations=[
                    dict(
                        activity_code="CHECK",
                        completed_xt=attempt["started_xt"],
                        staff_min=2,
                        summary="Blocked.",
                    )
                ],
            ),
            code=409,
        )["code"]
        == "FEED_ACTIVE"
    )
    d.run()
    control(d, "pause")
    _record(d, attempt, [("CHECK", 3, 3)])


@pytest.mark.parametrize(
    "code,plans",
    [
        ("EX-YARD-01", (("Single depot section", 46, 46), ("Parallel depot sections", 22, 62))),
        ("EX-LANTERN-01", (("Story A", 39, 46), ("Changed A", 41, 48))),
        ("EX-PORT-01", (("Service crew of 3", 28, 84), ("Service crew of 4", 20, 80))),
    ],
)
def test_fresh_plan_to_independent_review(exercises, code, plans):
    d, installed = exercises
    d.north = installed[code]
    d.foreign = installed["EX-NORTH-01"]
    assert d.north["package_version"] == "1.1.0"
    begin = datetime.fromisoformat(d.call("/status")["clock_xt"])
    # Keep both alternatives observable across every delay draw, including the 30-min Lantern briefing.
    horizon = begin + timedelta(minutes=45 if code == "EX-PORT-01" else 60)
    capture = dict(name="Independent handover check", assumption_ids=[])
    d.call("/baselines", capture, client=d.viewer, code=403)
    baseline = d.call("/baselines", capture)
    (objective,) = d.call("/objectives")["items"]
    options = {o["name"]: o["head"]["id"] for o in d.call("/options")["items"]}
    conditions = dict(
        baseline_id=baseline["id"],
        objective_id=objective["id"],
        horizon_xt=horizon.isoformat(),
        automatic_study=True,
    )
    runs = []
    for name, minutes, staff in plans:
        result = simulate(d, dict(conditions, option_version_id=options[name]))
        assert result["status"] == "succeeded" and result["baseline_id"] == baseline["id"]
        assert datetime.fromisoformat(result["completion_xt"]) == begin + timedelta(minutes=minutes)
        assert result["staff_min"] == staff and result["result_sha256"]
        runs.append(result)
        if len(runs) == 1:
            waiting = d.call(f"/runs/{result['id']}/automatic-study")
            assert waiting["state"] == "waiting" and not waiting["batch_id"]
    analysis = _automatic(d, runs, baseline["id"], objective["id"])
    _paired_timing(analysis, runs)
    approved, chosen = _approve(d, runs)
    _review(d, approved, chosen)
