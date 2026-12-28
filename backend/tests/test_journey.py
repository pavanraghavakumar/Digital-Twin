"""Verify real scoped read models, saved generation limits and decision provenance."""

from test_decision_path import approve, setup
from test_picture import stamp
from test_wave3 import demo as demo


def test_journey_tracks_selected_plan_and_only_its_own_approval(demo):
    d = setup(demo)
    fast = d.plans["Fast"]
    lean = d.plans["Lean"]
    pin = "/journey?kind=run&key="
    before = d.call(pin + fast["id"])
    assert before["baseline"]["id"] == d.ready["id"]
    assert before["run_status"] == "succeeded" and before["version_id"] == fast["option_version_id"]
    assert before["comparison_id"] == d.comparison["id"] and before["decision_id"] is None
    decision = approve(d)
    assert d.call(pin + lean["id"])["decision_id"] is None
    assert d.call(pin + fast["id"], client=d.reviewer)["decision_id"] == decision["id"]
    assert d.call("/journey?kind=comparison&key=" + d.comparison["id"])["decision_id"] == decision["id"]
    replacement = approve(d, "Lean", decision)
    assert d.call(pin + lean["id"])["decision_id"] == replacement["id"]
    assert d.call(pin + fast["id"])["decision_id"] is None
    original = d.call("/journey?kind=decision&key=" + decision["id"])
    assert original["decision_id"] == decision["id"] and original["run_id"] == fast["id"]
    assert original["execution_state"] is None and original["review_notes"] == 0


def test_journey_refuses_stale_links_and_restores_generation_limits(demo):
    d = setup(demo)
    assert d.call("/journey")["run_id"] == d.ids[-1]
    baseline = d.call("/journey?kind=baseline&key=" + d.restricted["id"])
    assert baseline["baseline"]["id"] == d.restricted["id"] and baseline["run_id"] is None
    for kind in ("option", "baseline", "version", "run", "decision", "comparison"):
        unknown = d.call("/journey?kind=" + kind + "&key=unavailable")
        assert not unknown["available"] and unknown["run_id"] is None and unknown["option"] is None
    for suffix in ("kind=run", "key=orphan", "kind=run&key=x&key=y", "kind=option&kind=run&key=x"):
        d.call("/journey?" + suffix, code=422)
    conditions = dict(
        d.conditions, deadline_xt=stamp(85), horizon_xt=stamp(130), max_staff_min=130, max_concurrent_staff=8
    )
    item = d.call("/option-generations", conditions)["options"][0]
    assert item["head"]["generated_inputs"] == conditions
    for kind, key in (("option", item["id"]), ("version", item["head"]["id"])):
        selected = d.call(f"/journey?kind={kind}&key={key}")
        assert selected["option"]["id"] == item["id"] and selected["run_id"] is None
