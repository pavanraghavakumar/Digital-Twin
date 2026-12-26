"""Measure the execution and review criteria through a disposable, supervised EX-VERIFY stack."""

import json
import os
import runpy
import socket
from contextlib import ExitStack, closing, contextmanager
from uuid import uuid4

import httpx
from test_launcher import make_web
from test_planning_captures import capture as capture

from aimi.app import DEFAULT_WEB, ROOT
from aimi.cli import demo
from aimi.core.admin.provision import seed
from aimi.core.db import immediate, initialize
from aimi.core.db.transaction import utc_ms
from aimi.core.verification import FIXTURES
from aimi.dt.packages import build_package, publish, staged, unpack
from aimi.dt.picture.common import instant, iso

MINUTE = 60_000


def _report(ref, observed, received, **values):
    return dict(
        source="STAFF",
        data_origin="synthetic",
        shared_ref="CHECK",
        external_ref=ref,
        observed_xt=iso(observed),
        received_xt=iso(received),
        values=values,
    )


def _install(home, inputs):
    """Build the actual projection and its independent recorded observations from fixture inputs."""
    metadata = json.loads((FIXTURES / "inputs.json").read_bytes())
    times, receipt, restart = (inputs[k] for k in ("DT-F07.A1", "DT-F07.A2", "DT-F08.A2"))
    start, late, note = receipt["decision_xt"], receipt["report_received_xt"], restart["note_xt"]
    assert start == restart["decision_xt"] == metadata["clock_xt"]
    finish = start + times["actual_min"] * MINUTE
    assert start < late < note < finish
    content = dict(
        exercise=dict(
            code=metadata["package"],
            name="Execution verification",
            version=metadata["version"],
            data_origin=metadata["data_origin"],
            clock_xt=iso(start),
            scenario_seed=metadata["seed"],
            pause_points=[iso(late)],
            horizon_min=60,
        ),
        areas=[],
        events=[],
        reports=[],
        cases=[],
        records=[
            dict(
                exercise_ref="CHECK",
                name="Service desk",
                domain="land",
                record_type="desk",
                kind="site",
                tracks_availability=True,
                reporting_interval_min=60,
                in_scope=True,
            )
        ],
        sources=[dict(code="STAFF", name="Desk staff", source_type="staff")],
        activities=[
            dict(
                code="VERIFY",
                name="Check supplies",
                predecessors=[],
                required_refs=["CHECK"],
                modes=[dict(staff=1, duration_min=times["projected_min"]), dict(staff=2, duration_min=15)],
                accepts_limited=False,
            )
        ],
        objectives=[
            dict(
                name="Check supplies",
                completion=["VERIFY"],
                deadline_xt=iso(start + 30 * MINUTE),
                max_staff_min=60,
                max_concurrent_staff=2,
            )
        ],
        options=[
            dict(name=name, is_reference=staff == 2, plan=[dict(code="VERIFY", staff=staff, predecessors=[])])
            for staff, name in ((2, "Two staff"), (1, "One staff"))
        ],
        updates=[
            dict(
                name="Late handover",
                mode="feed",
                effective_xt=iso(late),
                reports=[_report("handover", start, late, status_note="Handover recorded")],
            ),
            dict(
                name="Check in",
                mode="prepared",
                effective_xt=iso(note),
                reports=[_report("check-in", note, note, status_note="Check under way")],
            ),
            dict(
                name="Recorded completion",
                mode="prepared",
                effective_xt=iso(finish),
                reports=[_report("completion", finish, finish, status_note="Check complete")],
                outcomes=[
                    dict(
                        binding="active",
                        activity_code="VERIFY",
                        source="STAFF",
                        external_ref="completion",
                        staff_min=times["actual_min"],
                        completed_xt=iso(finish),
                        received_xt=iso(finish),
                    )
                ],
            ),
        ],
    )
    folder = home.parent / metadata["package"]
    folder.mkdir()
    for group, rows in content.items():
        (folder / (group + ".json")).write_text(json.dumps(rows), encoding="utf8")
    package = unpack(build_package(folder))
    path = home / "aimi.sqlite"
    home.mkdir()

    def install(db):
        actor = "demo-package-installer"
        now = utc_ms()
        db.execute(
            """INSERT INTO core_user(id,username,display_name,password_hash,
                      must_change_password,status,created_at) VALUES(?,?,'Offline package installer','!',1,'disabled',?)""",
            (actor, actor, now),
        )
        return publish(db, package, actor, None, now, str(uuid4()), str(uuid4()))

    with closing(initialize(path)) as db:
        staged(path, package)
        installed = immediate(db, install)
    assert installed["status"] == "closed"
    assert seed(home)
    return installed


@contextmanager
def _stack(home, web, credentials, *, rotate):
    # Use the same authenticated loopback client and password rotation as the Essential rehearsal.
    actor = runpy.run_path(str(ROOT / "tools" / "essential_rehearsal.py"))["Actor"]

    class VerificationActor(actor):
        def bind(self):
            (self.north,) = self.call("dt/exercises")["items"]
            assert self.north["code"] == "EX-VERIFY"

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    try:
        url = demo.start(home, web, port, 120)
        state = json.loads((home / demo.STATE).read_bytes())
        assert state.keys() == demo.MODULES.keys()
        assert all(demo.owned(info) for info in state.values())
        with ExitStack() as stack:
            with httpx.Client(base_url=url, trust_env=False) as client:
                health = client.get("/health").raise_for_status().json()
                assert (
                    health["status"] == "ok" and health["worker"] == "running" and health["feed"] == "paused"
                )
            users = {}
            for name in ("demo-planner", "demo-owner", "reviewer"):
                user = VerificationActor(stack, url + "/api/v1/", name, credentials[name], rotate)
                users[name] = user
                credentials[name] = user.password
            yield state, users
    finally:
        demo.stop(home)
    assert not (home / demo.STATE).exists()
    assert not any(demo.owned(info) for info in state.values())


def _open(call):
    before = call("/status")
    assert before["status"] == "closed"
    after = call("/open", {}, before["version"])
    assert after["status"] == "open" and after["generation"] == before["generation"]
    return after


def _approve(users, start, completed):
    planner = users["demo-planner"]
    call = planner.call
    _open(call)
    completed.append("open")
    accepted = call("/reports", [_report("initial", start, start, availability="known_available")])
    (row,) = accepted["accepted"]
    (desk,) = call("/records")["items"]
    assert desk["availability"] == "known_available" and desk["source_report_id"] == row["report_id"]
    completed.append("report")
    baseline = call("/baselines", dict(name="Initial desk status", assumption_ids=[]))
    (objective,) = call("/objectives")["items"]
    options = call("/options")["items"]
    runs = {
        o["name"]: planner.simulate(
            dict(
                baseline_id=baseline["id"],
                objective_id=objective["id"],
                horizon_xt=iso(start + 60 * MINUTE),
                option_version_id=o["head"]["id"],
            )
        )
        for o in options
    }
    chosen = runs["One staff"]
    assert chosen["objective_met"] and chosen["completion_xt"]
    completed.append("run")
    ids = [runs["Two staff"]["id"], chosen["id"]]
    compare = call("/comparisons", dict(name="Staffing comparison", reference_run_id=ids[0], run_ids=ids))
    decision = users["demo-owner"].call(
        "/decisions",
        dict(
            comparison_id=compare["id"],
            option_version_id=chosen["option_version_id"],
            primary_run_id=chosen["id"],
            run_ids=ids,
            outstanding_assumptions=[],
            rationale="Reserve the second staff member for other work.",
            reconsider_condition="The service desk becomes unavailable.",
        ),
    )
    stored = call("/decisions/" + decision["id"])
    assert stored["primary_run_id"] == chosen["id"] and instant(stored["decided_xt"]) == start
    completed.append("decide")
    return stored, chosen


def _advance(call):
    update = next(u for u in call("/updates")["items"] if u["applied_at"] is None)
    result = call("/updates/" + update["id"] + "/apply", {}, update["version"])
    assert result["imported_count"] == 1


def test_capture_f07_f08(tmp_path, capture):
    inputs, record = capture
    replay = inputs["DT-F07.A2"]
    restart = inputs["DT-F08.A2"]
    assert replay["close_and_reopen"] and restart["restart_all"]
    home = tmp_path / "private"
    installed = _install(home, inputs)
    generation = installed["generation"]
    # Engineering captures require a real compiled bundle. Backend-only CI can use the launcher fixture.
    web = DEFAULT_WEB if os.getenv("AIMI_ENGINEERING_CAPTURE") or DEFAULT_WEB.is_dir() else make_web(tmp_path)
    credentials = json.loads((home / "credentials.json").read_bytes())
    completed = []
    with _stack(home, web, credentials, rotate=True) as (before, users):
        planner = users["demo-planner"]
        assert planner.north["generation"] == generation
        decision, chosen = _approve(users, replay["decision_xt"], completed)
        assert completed == inputs["DT-F08.A1"]["actions"]
        path = "/decisions/" + decision["id"]
        read = users["reviewer"].call
        call = planner.call
        late = replay["report_received_xt"]
        planner.reach(iso(late)[11:16])
        assert instant(call("/status")["clock_xt"]) == late
        handover = next(r for r in read("/reports")["items"] if r["external_ref"] == "handover")
        assert instant(handover["received_xt"]) == late
        assert instant(handover["observed_xt"]) == replay["decision_xt"]

        def visible(at):
            (desk,) = read("/replay?at=" + iso(at))["records"]
            return any(f["report_id"] == handover["id"] for f in desk["field_sources"].values())

        at_decision = visible(replay["decision_xt"])
        after = visible(late)
        _advance(call)
        note = read(
            "/review-notes",
            dict(
                kind="lesson",
                decision_id=decision["id"],
                body="Confirm the handover before committing supplies.",
            ),
        )
        assert instant(note["created_xt"]) == restart["note_xt"]
        _advance(call)
        review = read(path + "/review")
        execution = review["execution"]
        assert execution["state"] == "completed"
        (source,) = review["sources"]
        (activity,) = review["activities"]
        report = read("/reports/" + source["source_report_id"])
        assert report["external_ref"] == "completion" and report["source"] == "STAFF"
        decision_xt = instant(decision["decided_xt"])
        duration = inputs["DT-F07.A1"]
        assert review["projected_finish_xt"] == chosen["completion_xt"]
        assert instant(review["projected_finish_xt"]) - decision_xt == duration["projected_min"] * MINUTE
        assert instant(review["actual_finish_xt"]) - decision_xt == duration["actual_min"] * MINUTE
        variance = dict(
            delay_min=review["delta_min"],
            decision_link=review["decision"]["id"] == decision["id"] == execution["decision_id"]
            and chosen["id"] == execution["run_id"] == source["run_id"]
            and execution["id"] == source["execution_id"],
            report_links=source["id"] == activity["outcome_id"]
            and source["source_report_id"] == activity["source_report_id"] == report["id"]
            and report["received_xt"] == source["received_xt"] == activity["received_xt"],
        )
        closed = call("/close", {}, call("/status")["version"])
        assert closed["status"] == "closed"
    with _stack(home, web, credentials, rotate=False) as (restarted, users):
        call = users["demo-planner"].call
        assert _open(call)["generation"] == generation
        read = users["reviewer"].call
        saved = read(path)
        restored = read(path + "/review")
        assert restored["execution"]["id"] == execution["id"] and restored["sources"] == review["sources"]
        (saved_note,) = restored["notes"]
        recovered = dict(
            restarted_offline=all(
                (before[key]["pid"], before[key]["created"]) != (info["pid"], info["created"])
                for key, info in restarted.items()
            )
            and call("/status")["connectivity"] == "Isolated",
            decision_xt=instant(saved["decided_xt"]),
            note_xt=instant(saved_note["created_xt"]),
        )
        assert saved["id"] == decision["id"] and saved["decided_xt"] == decision["decided_xt"]
        kept = all(
            saved_note[k] == note[k]
            for k in ("id", "body", "created_xt", "created_by", "decision_id", "kind")
        )

    record(
        "DT-F07.A1",
        generation,
        variance,
        method="Compare a worker projection with the separately reported finish and resolve its decision, attempt and original report.",
    )
    record(
        "DT-F07.A2",
        generation,
        dict(visible_at_decision=at_decision, visible_later=after, note_preserved=kept),
        method="Replay both sides of the late receipt, then close, reopen and compare the stored lesson.",
    )
    record(
        "DT-F08.A1",
        generation,
        dict(completed=completed),
        method="Open the exercise as planner, ingest a report, run the options and read back the owner's decision.",
    )
    record(
        "DT-F08.A2",
        generation,
        recovered,
        method="Stop API, worker and feed, restart all three on the same local database and read back the decision and lesson.",
    )
