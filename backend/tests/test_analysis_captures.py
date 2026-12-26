"""Measure case attainment, event provenance and area transfers in disposable EX-VERIFY stores."""

import json
from uuid import uuid4

import pytest
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_batches import accepted, drain, fail
from test_picture import Exercise
from test_planning_captures import capture as capture

from aimi.core.verification import FIXTURES
from aimi.dt.picture.common import instant, iso

MINUTE = 60_000


def _content():
    meta = json.loads((FIXTURES / "inputs.json").read_bytes())
    return dict(
        exercise=dict(
            code=meta["package"],
            name="Analysis verification",
            version=meta["version"],
            scenario_seed=meta["seed"],
            clock_xt=iso(meta["clock_xt"]),
            data_origin=meta["data_origin"],
        ),
        areas=[],
        records=[],
        sources=[dict(code="STAFF", name="Desk staff", source_type="staff")],
        reports=[],
        events=[],
        cases=[],
        activities=[],
        objectives=[],
        options=[],
        updates=[],
    )


def _site(ref, **extra):
    return dict(
        exercise_ref=ref,
        name=ref,
        domain="land",
        kind="site",
        record_type="facility",
        tracks_availability=True,
        in_scope=True,
        reporting_interval_min=60,
        **extra,
    )


def _analysis(runtime, activity):
    # The normal package installer assigns its five prepared duration changes.
    # The original option has five minutes' slack. The revised option adds a second person.
    content = _content()
    start = instant(content["exercise"]["clock_xt"])
    content.update(
        records=[_site("DESK")],
        activities=[
            dict(
                code=activity,
                name="Staff handover",
                modes=[dict(staff=1, duration_min=15), dict(staff=2, duration_min=10)],
                predecessors=[],
                required_refs=[],
                accepts_limited=False,
            ),
            dict(
                code="signoff",
                name="Sign off the handover",
                modes=[dict(staff=1, duration_min=5)],
                predecessors=[activity],
                required_refs=[],
                accepts_limited=False,
            ),
        ],
        objectives=[
            dict(
                name="Complete the handover",
                completion=["signoff"],
                deadline_xt=iso(start + 25 * MINUTE),
                max_staff_min=90,
                max_concurrent_staff=2,
            )
        ],
        options=[
            dict(
                name=name,
                is_reference=staff == 1,
                plan=[
                    dict(code=activity, staff=staff, predecessors=[]),
                    dict(code="signoff", staff=1, predecessors=[activity]),
                ],
            )
            for staff, name in ((1, "Original"), (2, "Revision"))
        ],
    )
    x = Exercise(*runtime[:2], content)
    baseline = x.request("/baselines", dict(name="Before handover", assumption_ids=[]))
    (objective,) = x.request("/objectives")["items"]
    x.conditions = dict(
        baseline_id=baseline["id"], objective_id=objective["id"], horizon_xt=iso(start + 60 * MINUTE)
    )
    x.versions = {o["name"]: o["head"]["id"] for o in x.request("/options")["items"]}
    return x


@pytest.mark.parametrize("identifier", ["DT-F09.A1", "DT-F09.A2"])
def test_capture_f09(runtime, capture, identifier):
    inputs, record = capture
    pattern = inputs[identifier]["met"]
    x = _analysis(runtime, "handover")
    (case_set,) = x.request("/case-sets")["items"]
    queued = accepted(
        x,
        "/batches",
        dict(x.conditions, case_set_id=case_set["id"], option_version_ids=[x.versions["Original"]]),
    )
    path = "/batches/" + queued["id"] + "/analysis"
    pending = x.request(path)
    assert len(pending["cells"]) == len(pattern) and pending["pending"] == len(pattern)
    if None in pattern:
        # Fail all attempts for just the fixture's missing result, through the real worker queue.
        failed = pending["cells"][pattern.index(None)]["run_id"]
        fail(x, failed)
    else:
        assert drain(x) == len(pattern)
    analysis = x.request(path)
    cells = analysis["cells"]
    assert analysis["finished"] and [c["objective_met"] for c in cells] == pattern
    (option,) = analysis["alternatives"]
    rate = option["attainment"]
    assert rate["frequency"] == rate["met"] / rate["evaluated"]
    assert rate["evaluated"] == sum(c["status"] == "succeeded" for c in cells)
    measured = dict(met=rate["met"], denominator=rate["evaluated"])
    if None not in pattern:
        frozen = x.request("/case-sets/" + case_set["id"])
        assert frozen["frozen_at"]
        cases = {case["id"]: case for case in frozen["cases"]}
        assert {c["case_id"] for c in cells} == cases.keys()
        shown = 0
        for cell in cells:
            case = cases[cell["case_id"]]
            run = x.request("/runs/" + cell["run_id"])
            if (
                cell["changes"]
                and cell["changes"] == case["changes"]
                and cell["sample_id"] == case["sample_id"]
                and run["conditions"]["case_id"] == case["id"]
                and run["objective_met"] is cell["objective_met"]
                and run["completion_xt"] == cell["completion_xt"]
                and run["status"] == "succeeded"
                and run["completion_xt"]
            ):
                shown += 1
        measured["cases_with_outcome_and_assumptions"] = shown
        method = "Run all five prepared changes, then reconcile each displayed case, its assumptions and its worker outcome."
    else:
        (row,) = [c for c in cells if c["status"] == "failed"]
        assert analysis["exceptions"]["failed"] == [failed] == [row["run_id"]]
        measured.update(failed=analysis["failed"], retry_visible=row["retryable"])
        accepted(x, f"/runs/{failed}/retry", {}, version=row["version"])
        assert drain(x) == 1
        retried = x.request(path)
        assert retried["evaluated"] == len(cells) and retried["failed"] == 0
        (replacement,) = [c for c in retried["cells"] if c["case_id"] == row["case_id"]]
        first, second = replacement["attempts"]
        assert first["id"] == failed == second["retry_of_run_id"]
        assert first["input_sha256"] == second["input_sha256"] and second["status"] == "succeeded"
        method = "Force one worker failure, inspect the evaluated denominator and retry flag, then retry only that saved input."
    record(identifier, x.g, measured, method=method)


def test_capture_f10(runtime, capture):
    inputs, record = capture
    spec = inputs["DT-F10.A1"]
    x = _analysis(runtime, spec["activity"])
    # A separate prepared EX-VERIFY event. Never edit the built-in seven-minute exercise template.
    template_id = str(uuid4())
    effect = dict(code=spec["activity"], minutes=spec["delay_min"])
    x.db.execute(
        "INSERT INTO dt_event_template VALUES(?,?,?,?,?,?)",
        (template_id, x.g, "VERIFY-HANDOVER", "Verification handover", "delay_activity", json.dumps(effect)),
    )
    item = next(t for t in x.request("/event-templates")["items"] if t["id"] == template_id)
    assert item["effect"] == effect
    start = instant(x.request("/baselines/" + x.conditions["baseline_id"])["baseline_xt"])
    event = x.request(
        "/injections",
        dict(
            event_template_id=item["id"],
            at_xt=iso(start + 5 * MINUTE),
            baseline_id=x.conditions["baseline_id"],
            horizon_xt=x.conditions["horizon_xt"],
        ),
    )
    pair = accepted(
        x,
        "/rehearsals",
        dict(x.conditions, injection_id=event["id"], option_version_id=x.versions["Original"]),
    )
    path = "/rehearsals/" + pair["id"]
    assert drain(x) == 2
    pair = x.request(path)
    assert pair["status"] == "complete" and pair["comparable"]
    accepted(x, path + "/revision", dict(option_version_id=x.versions["Revision"]), version=pair["version"])
    assert drain(x) == 1
    result = x.request(path)
    assert result["status"] == "complete" and result["comparable"]
    control, affected, revised = (result[k] for k in ("control", "affected", "revised"))
    assert control["conditions"]["injection_id"] is None
    assert control["objective_met"] and not affected["objective_met"] and revised["objective_met"]
    assert affected["option_version_id"] != revised["option_version_id"]
    (direct,) = [
        row for row in result["trace"] if row["path"][-1:] == [event["id"]] and len(row["path"]) == 2
    ]
    assert direct["delay_min"] == spec["delay_min"] == result["affected_minus_control"]["finish_delta_min"]
    record(
        "DT-F10.A1",
        x.g,
        dict(
            delayed_activity=direct["activity_code"],
            delay_traced=any(
                t["path"] == ["signoff", direct["activity_code"], event["id"]]
                and t["injection_id"] == event["id"]
                and t["delay_min"] == spec["delay_min"]
                for t in result["trace"]
            ),
            same_injection=affected["conditions"]["injection_id"]
            == revised["conditions"]["injection_id"]
            == event["id"]
            and revised["conditions"] == affected["conditions"],
            attainment_change_shown=result["affected_minus_control"]["attainment_changed"]
            and result["revised_minus_affected"]["attainment_changed"],
        ),
        method="Run a control, inject a prepared delay during handover, trace sign-off and execute the revised staffing option with the same injection.",
    )


def test_capture_f11(runtime, capture):
    inputs, record = capture
    spec = inputs["DT-F11.A1"]
    names = ("First", "Second", "Third")
    content = _content()
    for name, count in zip(names, spec["starting_totals"], strict=True):
        area = dict(code=name, name=name, boundary=[[0, 0], [10, 0], [10, 10], [0, 10]])
        content["areas"].append(area)
        for i in range(count):
            content["records"].append(
                _site(f"CHECK-{len(content['records']):04}", area=name, position=dict(x_m=4, y_m=7, z_m=0))
            )
    x = Exercise(*runtime[:2], content)

    def totals():
        view = x.request("/summary", ref_prefix="CHECK-")
        assert view["total"] == len(content["records"])
        groups = {g["name"]: g for g in view["groups"]}
        assert groups.keys() == set(names)
        for group in groups.values():
            assert x.request("/records", limit=1, **group["filters"])["total"] == group["total"]
        return [groups[n]["total"] for n in names]

    before = totals()
    origin = names[spec["change"].index(-1)]
    destination = names[spec["change"].index(1)]
    subject = next(r for r in content["records"] if r["area"] == origin)
    ref = subject["exercise_ref"]
    (old,) = x.request("/records", exercise_ref=ref)["items"]
    move = dict(
        data_origin="synthetic",
        source="STAFF",
        external_ref="MOVE",
        shared_ref=ref,
        observed_xt=content["exercise"]["clock_xt"],
        values={"area": destination},
    )
    (receipt,) = x.request("/reports", [move])["accepted"]
    after = totals()
    (current,) = x.request("/records", exercise_ref=ref)["items"]
    assert old["id"] == current["id"] and old["area_code"] == origin and current["area_code"] == destination
    assert old["position"] and current["position"] is None
    changes = x.request("/records/" + current["id"] + "/history")["items"]
    (change,) = [c for c in changes if c["field_code"] == "area"]
    assert x.request("/records", ref=ref)["items"] == [current]
    x.request("/records", ref=ref, exercise_ref="OTHER", expected=422)
    x.request("/changes", field="unrecognised", expected=422)
    first = x.request("/changes", field="area", limit=1)
    assert first["items"] == [change]
    assert change["exercise_ref"] == ref and change["name"] == current["name"]
    assert change["old_value"] == origin and change["new_value"] == destination
    assert change["position_action"] == "cleared" and change["previous_point_m"] == [4, 7, 0]
    source = x.request("/reports/" + change["cause_report_id"])
    record(
        "DT-F11.A1",
        x.g,
        dict(
            before=before,
            after=after,
            change_opens_source=source["id"] == receipt["report_id"] == change["cause_report_id"]
            and source["entity_id"] == current["id"] == change["entity_id"]
            and source["external_ref"] == move["external_ref"]
            and source["values"] == move["values"]
            and source["received_xt"] == change["received_xt"]
            and source["observed_xt"] == change["observed_xt"],
        ),
        method="Check each summary link in a separate 1,000-site exercise, submit one transfer and follow its area history to the original report.",
    )
    for i, area in enumerate((origin, destination)):
        x.request("/reports", [dict(move, external_ref=f"RETURN-{i}", values={"area": area})])
    latest = x.request("/changes", field="area", limit=1)
    assert latest["total"] == first["total"] + 2 and latest["next_cursor"]
    rest = x.request("/changes", field="area", cursor=latest["next_cursor"])
    assert latest["items"] + rest["items"] == x.request("/changes", field="area")["items"]
    assert change in rest["items"]
    x.request("/changes", field="area", cursor=latest["next_cursor"] + "x", expected=422)
