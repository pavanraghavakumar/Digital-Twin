"""Search bounds, reproducible Pareto choices and immutable plan versions."""

import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier
from uuid import uuid4

import pytest
from test_admin_support import grant
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_picture import stamp
from test_simulation_engine import exercise, step
from test_simulation_support import planning as planning
from test_simulation_support import run

from aimi.dt.options.search import _candidates, search
from aimi.dt.simulation.engine import simulate
from aimi.dt.simulation.inputs import prepare


def test_dt_f05_a1(planning):
    x = planning
    before = run(x)
    assert before["completion_xt"] == stamp(75) and before["staff_min"] == 75
    assert not before["objective_met"] and before["failure_reasons"] == ["timing"]
    key = {"Idempotency-Key": str(uuid4())}
    outcome = x.request("/option-generations", x.conditions, headers=key)
    assert x.request("/option-generations", x.conditions, headers=key) == outcome
    assert (
        x.request("/option-generations", dict(x.conditions, max_staff_min=130), 409, headers=key)["code"]
        == "IDEMPOTENCY_MISMATCH"
    )
    assert outcome["result"] == "feasible" and outcome["search_exhaustive"] and outcome["tested_count"] == 12
    assert [o["name"] for o in outcome["options"]] == ["Fast", "Lean"]
    for option, end, effort in zip(outcome["options"], (50, 55), (120, 75), strict=True):
        assert option["generation_id"] == outcome["id"]
        head = option["head"]
        assert head["evidence"] == dict(
            generation_id=outcome["id"],
            baseline_id=x.ready["id"],
            baseline_sha256=x.ready["content_sha256"],
            objective_id=x.objective["id"],
            reference_version_id=x.current["head"]["id"],
        )
        rationale = head["rationale"]
        assert (rationale["completion_xt"], rationale["staff_min"]) == (stamp(end), effort)
        assert (rationale["delta_min"], rationale["delta_staff_min"]) == (end - 75, effort - 75)
        assert rationale["assumptions"] == ["TF-02 availability = known_available"]
        assert rationale["changes"] and "Current plan" in rationale["reason"]
        assert rationale["reference_version_id"] == x.current["head"]["id"]
        result = run(x, dict(x.run_body, option_version_id=head["id"]))
        assert (
            result["objective_met"]
            and result["completion_xt"] == stamp(end)
            and result["staff_min"] == effort
        )
        assert (
            result["input_sha256"] != before["input_sha256"]
            and result["conditions_sha256"] == before["conditions_sha256"]
        )
    data, library = prepare(x.db, x.g, x.conditions)
    all_results = [simulate(dict(data, plan=p)) for p in _candidates(library)]
    assert {
        r["staff_min"]
        for r in all_results
        if r["completion_xt"] == data["conditions"]["baseline_xt"] + 25 * 60000
    } == {75, 95, 100}
    again = x.request("/option-generations", x.conditions)
    assert [o["head"]["content_sha256"] for o in again["options"]] == [
        o["head"]["content_sha256"] for o in outcome["options"]
    ]
    saved = x.db.execute("SELECT inputs_json FROM dt_generation WHERE id=?", (outcome["id"],)).fetchone()[0]
    assert json.loads(saved)["tested_count"] == 12


def test_dt_f05_a2(planning):
    x = planning
    proposal = x.request("/option-generations", dict(x.conditions, max_staff_min=60))
    assert proposal["result"] == "infeasible" and not proposal["options"] and proposal["search_exhaustive"]
    short = proposal["shortfall"]
    assert short["constraint"] == "staff_min" and short["minimum_verified"]
    assert (short["need"], short["available"], short["difference"]) == (75, 60, 15)
    assert x.request("/options")["total"] == 1
    body = dict(name="My working copy", plan=x.current["head"]["plan"])
    draft = x.request("/options", body)
    root = f"/options/{draft['id']}"
    original = run(x, dict(x.run_body, option_version_id=draft["head"]["id"]))
    patch = dict(plan=short["example"], reason="Run the two inspections together.")
    edited = x.request(root + "/versions", patch)
    collision = x.request(root + "/versions", patch, 409)
    assert collision["code"] == "VERSION_CONFLICT"
    assert edited["version"] == 2 and edited["head"]["version_no"] == 2
    assert edited["head"]["derived_from_id"] == draft["head"]["id"]
    history = x.request(root + "/versions")
    assert history["items"] == [edited["head"], draft["head"]]
    earlier = x.request(root + "/versions/" + draft["head"]["id"])
    assert all(earlier[k] == v for k, v in draft["head"].items())
    assert x.request("/runs/" + original["id"])["result_sha256"] == original["result_sha256"]
    result = run(x, dict(x.run_body, option_version_id=edited["head"]["id"], max_staff_min=short["need"]))
    assert result["objective_met"] and result["completion_xt"] == stamp(55)


def test_two_planners_cannot_fork_one_option_head(planning):
    x = planning
    grant(x.db, "none", "DT_PLANNER", x.xid)
    draft = x.request("/options", dict(name="Shared alternative", plan=x.current["head"]["plan"]))
    root = f"/options/{draft['id']}"
    path = root + "/versions"
    # Both sessions read version one. Neither may see the other's write before
    # preparing its payload, even on a host that schedules the writers serially.
    start = Barrier(2, timeout=30)

    def propose(actor):
        headers = {"Cookie": f"aimi_session={actor}", "Idempotency-Key": str(uuid4())}
        base = x.request(root, headers=headers)
        assert base["head"] == draft["head"] and base["version"] == 1
        headers["If-Match"] = '"1"'
        body = dict(plan=base["head"]["plan"], reason=f"Confirmed by {actor}")
        start.wait()
        return x.client.post(x.base + path, json=body, headers=headers), actor, headers, body

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = sorted(pool.map(propose, ["author", "none"]), key=lambda row: row[0].status_code)
    saved, actor, headers, body = first
    conflict, other, other_headers, other_body = second
    assert (saved.status_code, conflict.status_code) == (200, 409)
    assert conflict.json()["code"] == "VERSION_CONFLICT"
    assert conflict.json()["current_version"] == saved.json()["version"] == 2
    head = saved.json()["head"]
    assert head["created_by"] == actor and head["rationale"]["reason"] == body["reason"]
    assert head["derived_from_id"] == draft["head"]["id"]
    assert saved.json()["data_origin"] == "synthetic" and saved.json()["generation"] == x.g
    assert x.request(path, body, headers=headers) == saved.json()
    history = x.request(path)
    assert history["total"] == 2 and history["items"] == [head, draft["head"]]
    assert x.request(root)["head"] == head
    assert [
        tuple(r)
        for r in x.db.execute(
            "SELECT actor_user_id,actor_role_code FROM core_audit_event WHERE action='dt.option.amended' "
            "AND object_id=? AND exercise_id=?",
            (draft["id"], x.g),
        )
    ] == [(actor, "DT_PLANNER")]
    assert [
        r[0]
        for r in x.db.execute(
            "SELECT seq FROM core_change_event WHERE topic='dt.option.amended' AND object_id=? AND exercise_id=?",
            (draft["id"], x.g),
        )
    ] == [saved.json()["seq"]]

    # The losing draft is still usable after an explicit review against the new head.
    retry = x.request(path, other_body, headers={**other_headers, "If-Match": '"2"'})
    assert retry["version"] == 3 and retry["head"]["derived_from_id"] == head["id"]
    assert (
        retry["head"]["created_by"] == other and retry["head"]["rationale"]["reason"] == other_body["reason"]
    )


def test_lean_edit_failure_cannot_publish_a_revision_or_consume_a_retry_key(planning):
    x = planning
    outcome = x.request("/option-generations", x.conditions)
    lean = next(item for item in outcome["options"] if item["name"] == "Lean")
    initial = lean["head"]
    root = f"/options/{lean['id']}"
    path = root + "/versions"
    first = run(x, dict(x.run_body, option_version_id=initial["id"]))
    patch = dict(plan=x.current["head"]["plan"], reason="Compare the original sequence with Lean.")
    key = {"Idempotency-Key": str(uuid4())}
    x.request(path, patch, 403, headers={"Cookie": "aimi_session=owner"})
    x.request(path, patch, 409, headers={"X-Generation": "superseded"})
    x.request(path, dict(patch, plan=patch["plan"][:-1]), 422)
    x.db.execute("""CREATE TRIGGER reject_edit BEFORE INSERT ON core_audit_event
                   WHEN NEW.action='dt.option.amended' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END""")
    x.request(path, patch, 500, headers=key)
    assert x.request(root)["version"] == 1 and x.request(path)["items"] == [initial]
    assert not x.db.execute(
        "SELECT 1 FROM core_change_event WHERE topic='dt.option.amended' AND object_id=?", (lean["id"],)
    ).fetchone()
    assert not x.db.execute(
        "SELECT 1 FROM core_audit_event WHERE action='dt.option.amended' AND object_id=?", (lean["id"],)
    ).fetchone()
    assert not x.db.execute(
        "SELECT 1 FROM core_idempotency WHERE key=?", (key["Idempotency-Key"],)
    ).fetchone()
    x.db.execute("DROP TRIGGER reject_edit")

    edited = x.request(path, patch, headers=key)
    assert edited["version"] == 2 and edited["head"]["derived_from_id"] == initial["id"]
    assert edited["head"]["content_sha256"] != initial["content_sha256"]
    assert edited["head"]["evidence"] == initial["evidence"]
    later = run(x, dict(x.run_body, option_version_id=edited["head"]["id"]))
    assert later["option_version_id"] == edited["head"]["id"]
    assert later["completion_xt"] == stamp(75) and not later["objective_met"]
    x.request(root + "/dismiss", {}, headers={"If-Match": '"2"'})
    assert x.request(path)["items"] == [edited["head"], initial]
    assert x.request("/runs/" + first["id"])["result_sha256"] == first["result_sha256"]
    assert first["completion_xt"] == stamp(55) and first["objective_met"]


def test_reference_switch_dismiss_page_permissions_and_no_reference(planning):
    x = planning
    custom = x.request("/options", {"name": "Reference B", "plan": x.current["head"]["plan"]})
    root = f"/options/{custom['id']}"
    chosen = x.request(root + "/set-reference", {})
    assert chosen["is_reference"] and chosen["version"] == 2
    first = x.request("/options", limit=1)
    assert not first["items"][0]["is_reference"] and first["total"] == 2 and first["next_cursor"]
    second = x.request("/options", limit=1, cursor=first["next_cursor"])
    assert second["items"][0]["is_reference"] and second["next_cursor"] is None
    x.request("/runs", expected=422, cursor=first["next_cursor"])
    x.request(root + "/versions/" + x.current["head"]["id"], expected=404)
    dismissed = x.request(root + "/dismiss", {}, headers={"If-Match": '"2"'})
    assert dismissed["status"] == "dismissed" and not dismissed["is_reference"]
    assert x.request(root)["head"] == custom["head"]
    assert (
        x.request(root + "/set-reference", {}, 409, headers={"If-Match": '"3"'})["code"] == "OPTION_DISMISSED"
    )
    fast = x.request("/option-generations", x.conditions)["options"][0]
    assert "No reference" in fast["head"]["rationale"]["reason"]
    assert fast["head"]["rationale"]["delta_staff_min"] is None
    x.client.cookies.set("aimi_session", "owner")
    assert x.request(root + "/versions")["total"] == 1
    x.request(root + "/dismiss", {}, 403)
    x.request("/option-generations", x.conditions, 403)
    x.request("/options", {"name": "Forbidden", "plan": x.current["head"]["plan"]}, 403)
    assert x.request("/options")["total"] == 4


def test_objective_history_new_and_concurrent_supersessions(planning):
    x = planning
    first = run(x)
    body = {
        "name": "New target",
        "completion": ["REPORT"],
        "deadline_xt": stamp(56),
        "supersedes_id": x.objective["id"],
    }
    successor = x.request("/objectives", body)
    assert successor["current"] and successor["supersedes_id"] == x.objective["id"]
    assert x.request("/objectives", body, 409)["code"] == "OBJECTIVE_CHANGED"
    assert not x.request("/objectives")["items"][1]["current"]
    assert run(x)["input_sha256"] == first["input_sha256"]
    for kw in [
        dict(deadline_xt="not UTC"),
        dict(deadline_xt=stamp(-1)),
        dict(completion=["REPORT", "REPORT"]),
        dict(completion=["OTHER"]),
        dict(max_concurrent_staff=-1),
    ]:
        x.request("/objectives", dict(body, **kw), 422)
    x.request("/objectives", dict(body, supersedes_id="objective"), 404)
    assert x.request("/objectives")["total"] == 2


def test_invalid_modes_missing_predecessors_and_named_cycles_are_atomic(planning):
    x = planning
    base = x.current["head"]["plan"]
    rows = {r["code"]: r for r in deepcopy(base)}
    rows["INSPECT"]["predecessors"] = ["EQUIP"]
    cycle = x.request("/options", dict(name="Broken", plan=list(rows.values())), 422)
    assert cycle["code"] == "PLAN_CYCLE" and all(c in str(cycle["errors"]) for c in ["INSPECT", "EQUIP"])
    for field, value in [
        ("code", "WRONG"),
        ("predecessors", ["MISSING"]),
        ("required_refs", []),
        ("required_refs", ["TF-02", "FOREIGN"]),
        ("staff", 8),
        ("staff", 0),
        ("staff", True),
        ("duration_min", 0),
        ("duration_min", 8),
        ("earliest_xt", "not UTC"),
    ]:
        plan = [dict(a, **{field: value}) if a["code"] == "INSPECT" else a for a in base]
        x.request("/options", dict(name="Invalid", plan=plan), 422)
    for plan in [base[:-1], base + base[:1], [dict(a, predecessors=[]) for a in base]]:
        x.request("/options", dict(name="Invalid", plan=plan), 422)
    assert x.request("/options")["total"] == 1
    assert x.request("/options/" + x.current["id"] + "/versions")["total"] == 1


def library(modes):
    return {
        "A": dict(
            predecessors=[],
            modes=[{"staff": s, "duration_min": d} for s, d in modes],
            accepts_limited=False,
            required_refs=[],
        )
    }


@pytest.mark.parametrize(
    ("count", "budget", "status", "complete"),
    [(2000, 1, "infeasible", True), (2001, 1, "inconclusive", False), (2001, 100, "feasible", False)],
)
def test_exact_search_cap_and_partial_feasibility(count, budget, status, complete):
    data = exercise(step(), max_staff_min=budget)
    result = search(data, library([(n, 2) for n in range(1, count + 1)]))
    assert result["result"] == status and result["search_exhaustive"] == complete
    assert result["tested_count"] == 2000
    assert bool(result["shortfall"]) == (status == "infeasible")


def test_frontier_dominance_tie_breaking_bounds_and_limit(planning):
    x = planning

    def short(**kwargs):
        return x.request("/option-generations", dict(x.conditions, **kwargs))["shortfall"]

    assert short(baseline_id=x.restricted["id"])["blocked_records"] == ["TF-02"]
    delayed = short(deadline_xt=stamp(40))
    assert (delayed["constraint"], delayed["need"], delayed["available"], delayed["difference"]) == (
        "deadline_min",
        20,
        10,
        10,
    )
    assert short(max_concurrent_staff=1)["constraint"] == "max_concurrent_staff"
    combined = short(max_staff_min=10, deadline_xt=stamp(37))
    assert not combined["minimum_verified"] and combined["constraint"] == "combined"
    plans = search(exercise(step()), library([(2**i, 10 - i) for i in range(7)]))["options"]
    assert len(plans) == 5
    assert [r["rationale"]["staff_min"] for r in plans] == [256, 160, 96, 56, 32]
    # A one-person cap makes either order identical. Keep the explicitly selected B-first plan.
    lib = library([(1, 1)])
    lib["B"] = lib["A"]
    data = exercise(step("A"), step("B"), max_concurrent_staff=1)
    reference = {
        "id": "v1",
        "name": "Reference",
        "plan": [step("A", 1, 1, predecessors=["B"]), step("B", 1, 1)],
    }
    answer = search(data, lib, reference)
    assert answer["options"][0]["rationale"]["changes"] == []
    assert len(answer["options"]) == 1


def test_generation_checks_reference_again_before_publication(planning, monkeypatch, tmp_path):
    from contextlib import closing

    from aimi.core.db import connect
    from aimi.dt.options import routes

    x = planning
    original = routes.search

    def racing_search(*args):
        result = original(*args)
        # A separate writer can commit while the bounded search runs.
        with closing(connect(tmp_path / "aimi.sqlite")) as db:
            db.execute("UPDATE dt_option SET is_reference=0,version=version+1 WHERE id=?", (x.current["id"],))
        return result

    monkeypatch.setattr(routes, "search", racing_search)
    assert x.request("/option-generations", x.conditions, 409)["code"] == "REFERENCE_CHANGED"
    assert x.request("/options")["total"] == 1
    assert x.db.execute("SELECT count(*) FROM dt_generation WHERE exercise_id=?", (x.g,)).fetchone()[0] == 0


def test_reference_without_finish_reports_only_real_deltas_and_reduced_plan(planning):
    x = planning
    abbreviated = [
        dict(code=r["code"], staff=r["staff"], predecessors=r["predecessors"])
        for r in x.current["head"]["plan"]
    ]
    inspect = next(a for a in abbreviated if a["code"] == "INSPECT")
    inspect.update(required_refs=["TF-02", "SV-07"], earliest_xt=stamp(40))
    ref = x.request("/options", dict(name="Needs stale record", plan=abbreviated))
    x.request(f"/options/{ref['id']}/set-reference", {})
    proposals = x.request("/option-generations", x.conditions)
    assert proposals["result"] == "feasible"
    for option in proposals["options"]:
        reason = option["head"]["rationale"]
        assert reason["delta_min"] is None and "Finish changes" not in reason["reason"]
        assert any("requires TF-02" in c for c in reason["changes"])
        assert any("as soon as" in c for c in reason["changes"])
    inspect["earliest_xt"] = stamp(30.5)
    late = x.request("/options", dict(name="Off-minute", plan=abbreviated))
    x.request("/runs", dict(x.run_body, option_version_id=late["head"]["id"]), 422)


def test_partial_objective_shortfall_ignores_unrequired_late_finish():
    data = exercise(step("A"), step("B"), deadline=1)
    data["conditions"]["completion"] = ["A"]
    lib = library([(1, 3)])
    lib["B"] = library([(1, 9)])["A"]
    missed = search(data, lib)
    assert missed["shortfall"]["need"] == 3 and missed["shortfall"]["difference"] == 2


def test_large_dependency_space_stops_without_claiming_unsampled_failure():
    lib = {str(i): library([(1, 3)])["A"] for i in range(7)}
    data = exercise(*(step(k) for k in lib), max_staff_min=1)
    result = search(data, lib)
    assert (
        result["result"] == "inconclusive"
        and not result["search_exhaustive"]
        and result["tested_count"] == 2000
    )
