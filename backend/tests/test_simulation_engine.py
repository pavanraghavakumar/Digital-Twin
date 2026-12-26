"""Scheduling properties independent of storage, timestamps, UUIDs and machine speed."""

from copy import deepcopy

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from aimi.dt.simulation.engine import MINUTE, simulate


def step(code="A", staff=2, duration=5, **extra):
    return dict({"code": code, "staff": staff, "duration_min": duration, "predecessors": []}, **extra)


def exercise(*plan, start=0, stop=30, deadline=20, available=None, **extra):
    conditions = dict(
        baseline_xt=start * MINUTE,
        horizon_xt=stop * MINUTE,
        deadline_xt=deadline * MINUTE,
        completion=[a["code"] for a in plan],
        **extra,
    )
    return dict(conditions=conditions, plan=list(plan), availability=available or {}, assumptions=[])


def activity(result, code):
    return next(row for row in result["activities"] if row["activity_code"] == code)


@given(
    st.lists(st.tuples(st.integers(1, 8), st.integers(1, 35), st.integers(0, 40)), min_size=1, max_size=10),
    st.integers(1, 15),
)
@settings(max_examples=90, deadline=None, derandomize=True)
def test_pure_repeat_tie_order_charge_and_capacity(rows, people):
    plan = [
        step(str(i), staff, dur, earliest_xt=early * MINUTE) for i, (staff, dur, early) in enumerate(rows)
    ]
    data = exercise(*plan, max_concurrent_staff=people)
    before = deepcopy(data)
    result = simulate(data)
    assert data == before
    assert result == simulate(dict(data, plan=plan[::-1], elapsed_us=178, run_id="random-uuid"))
    intervals = result["activities"]
    assert result["staff_min"] == sum(
        (a["end_xt"] if a["end_xt"] is not None else 30 * MINUTE) // MINUTE * a["staff"]
        - a["start_xt"] // MINUTE * a["staff"]
        for a in intervals
        if a["start_xt"] is not None
    )
    for t in range(30):
        assert (
            sum(
                a["staff"]
                for a in intervals
                if a["start_xt"] is not None and a["start_xt"] <= t * MINUTE < (a["end_xt"] or 30 * MINUTE)
            )
            <= people
        )


def test_horizon_charge_all_failure_reasons_and_blockers():
    result = simulate(
        exercise(
            step("A", 4, earliest_xt=7 * MINUTE),
            step("B", 1, 10),
            step("C", 1, 1, required_refs=["H"]),
            step("D", 1, 1, predecessors=["A"]),
            step("E", 1, 1, earliest_xt=11 * MINUTE),
            step("F", 6, 1),
            stop=10,
            deadline=9,
            max_concurrent_staff=5,
        )
    )
    assert result["completion_xt"] is None and result["staff_min"] == 22
    assert result["failure_reasons"] == ["insufficient_resources", "incomplete_activity", "timing"]
    a = activity(result, "A")
    assert a["staff_min"] == 12 and a["status"] == "incomplete" and a["end_xt"] is None
    assert activity(result, "B")["status"] == "completed"
    for code, cause in [
        ("C", "unavailable:H"),
        ("D", "predecessor:A"),
        ("E", "earliest_start"),
        ("F", "staff"),
    ]:
        row = activity(result, code)
        assert row["status"] == "not_started" and row["delay_cause"] == cause and row["staff_min"] == 0
    exact = simulate(exercise(step(), stop=5, deadline=5, max_staff_min=10))
    assert exact["objective_met"] and exact["completion_xt"] == 5 * MINUTE


def test_no_enabling_event_means_zero_effort_and_no_invented_finish():
    data = exercise(
        step("A", staff=3),
        step("B", required_refs=["H"]),
        step("C", predecessors=["A"]),
        max_concurrent_staff=2,
        available={"H": "known_unavailable"},
        stop=24 * 60,
    )
    frozen = deepcopy(data)
    result = simulate(data)
    assert data == frozen and simulate(frozen) == result
    assert result["completion_xt"] is None and result["staff_min"] == 0
    assert not result["objective_met"]
    assert result["failure_reasons"] == ["insufficient_resources", "incomplete_activity"]
    assert [r["delay_cause"] for r in result["activities"]] == ["staff", "unavailable:H", "predecessor:A"]
    for row in result["activities"]:
        assert row["status"] == "not_started" and row["staff_min"] == 0
        assert row["start_xt"] is None and row["end_xt"] is None


def test_shortage_expires_before_a_start_and_exact_horizon_finish_respects_effort_limit():
    data = exercise(
        step("A", 4, 5),
        step("B", 4, 5, predecessors=["A"]),
        max_concurrent_staff=4,
        max_staff_min=40,
        deadline=12,
        stop=12,
        changes=[dict(kind="reduce_staff", at_xt=4 * MINUTE, amount=1, duration_min=3)],
    )
    original = deepcopy(data)
    result = simulate(data)
    assert original == data
    assert activity(result, "A")["end_xt"] == 5 * MINUTE
    assert activity(result, "B")["start_xt"] == 7 * MINUTE
    assert activity(result, "B")["delay_cause"] == "temporary:staff"
    assert result["objective_met"] and result["staff_min"] == 40
    assert result["completion_xt"] == 12 * MINUTE
    original["conditions"]["max_staff_min"] = 39
    over = simulate(original)
    assert not over["objective_met"] and over["failure_reasons"] == ["insufficient_resources"]
    assert over["activities"] == result["activities"]
    assert over["result_sha256"] != result["result_sha256"]


def test_finishes_apply_then_simultaneous_changes_then_stable_starts():
    data = exercise(
        step("B"),
        step("A"),
        step("C", required_refs=["H"]),
        step("D", 2, 2, predecessors=["C"]),
        available={"H": "known_limited"},
        max_concurrent_staff=2,
        changes=[
            {"kind": "reduce_staff", "amount": 2, "at_xt": 5 * MINUTE},
            {"kind": "staff", "amount": 2, "at_xt": 7 * MINUTE},
            {"kind": "availability", "ref": "H", "value": "known_available", "at_xt": 7 * MINUTE},
            {"kind": "delay_activity", "code": "A", "minutes": 5, "at_xt": 5 * MINUTE},
        ],
    )
    result = simulate(data)
    assert [a["start_xt"] for a in result["activities"]] == [i * MINUTE for i in [0, 7, 12, 17]]
    assert [a["delay_cause"] for a in result["activities"]] == [None, "staff", "staff", "predecessor_delay"]
    limited = simulate(
        exercise(step(required_refs=["H"], accepts_limited=True), available={"H": "known_limited"})
    )
    assert limited["objective_met"]
    blocked = simulate(
        exercise(step(required_refs=["H"]), changes=[{"kind": "record_unavailable", "ref": "H"}])
    )
    assert not blocked["objective_met"] and blocked["staff_min"] == 0


def test_pending_delay_is_free_active_delay_retains_assigned_staff():
    data = exercise(
        step("A"),
        step("B", earliest_xt=4 * MINUTE),
        changes=[
            {"kind": "delay_activity", "code": "A", "minutes": 4, "at_xt": 3 * MINUTE},
            {"kind": "delay_activity", "code": "B", "minutes": 3, "at_xt": MINUTE},
        ],
    )
    before = deepcopy(data)
    result = simulate(data)
    assert data == before and simulate(data) == result
    a, b = result["activities"]
    assert a["end_xt"] == 9 * MINUTE and a["staff_min"] == 18
    assert b["start_xt"] == 7 * MINUTE and b["staff_min"] == 10
    assert a["delay_cause"] == b["delay_cause"] == "delay_activity"
    data["conditions"]["horizon_xt"] = 6 * MINUTE
    assert activity(simulate(data), "B")["delay_cause"] == "delay_activity"


@pytest.mark.parametrize(
    "plan", [[], [step(), step()], [step(staff=True)], [step(duration=0)], [step(predecessors=["A"])]]
)
def test_refuse_malformed_frozen_plan(plan):
    with pytest.raises(ValueError):
        simulate(exercise(*plan))
