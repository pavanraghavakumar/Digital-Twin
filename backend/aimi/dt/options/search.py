"""Finite, deterministic search over staffing modes and legal dependency orders."""

from collections import deque
from itertools import product

from ..picture.common import iso
from ..simulation.engine import MINUTE, simulate
from ..simulation.inputs import wire_plan

CAP = 2000


def _orders(library):
    """Breadth-first traversal. Never serialise prerequisites that could run together by default."""
    root = {k: tuple(sorted(v["predecessors"])) for k, v in sorted(library.items())}
    pending = deque([root])
    seen = {tuple(root.items())}
    while pending:
        order = pending.popleft()
        yield order
        if len(seen) > CAP:
            continue
        ancestors = {k: set(v) for k, v in order.items()}
        for pivot in order:
            for code in order:
                if pivot in ancestors[code]:
                    ancestors[code].update(ancestors[pivot])
        for code in order:
            for prior in order:
                if prior == code or prior in ancestors[code] or code in ancestors[prior]:
                    continue
                child = {**order, code: tuple(sorted((*order[code], prior)))}
                key = tuple(child.items())
                if key not in seen and len(seen) <= CAP:
                    seen.add(key)
                    pending.append(child)


def _candidates(library):
    modes = [sorted({(m["staff"], m["duration_min"]) for m in library[k]["modes"]}) for k in sorted(library)]
    for order in _orders(library):
        for combination in product(*modes):
            yield [
                dict(
                    code=code,
                    staff=staff,
                    duration_min=duration,
                    predecessors=list(order[code]),
                    required_refs=sorted(library[code]["required_refs"]),
                    accepts_limited=library[code]["accepts_limited"],
                    earliest_xt=None,
                )
                for code, (staff, duration) in zip(order, combination, strict=True)
            ]


def _differences(plan, reference):
    if reference is None:
        return []
    prior = {r["code"]: r for r in reference["plan"]}
    changes = []
    for row in plan:
        code = row["code"]
        old = prior[code]
        if (row["staff"], row["duration_min"]) != (old["staff"], old["duration_min"]):
            changes.append(f"{code} uses {row['staff']} staff for {row['duration_min']} minutes.")
        if row["predecessors"] != old["predecessors"]:
            changes.append(f"{code} follows {', '.join(row['predecessors']) or 'no preceding activity'}.")
        if row["required_refs"] != old.get("required_refs", []):
            changes.append(f"{code} requires {', '.join(row['required_refs']) or 'no records'}.")
        if old.get("earliest_xt") is not None:
            changes.append(f"{code} can start as soon as prerequisites are met.")
    return changes


def _reason(assumptions, ref, base, changes, result):
    dt = effort = None
    reason = "Meets the deadline and resource limits. No tested plan improves time or effort without increasing the other."
    if ref is None:
        reason += " No reference plan is available."
    else:
        if base["completion_xt"] is not None:
            dt = (result["completion_xt"] - base["completion_xt"]) // MINUTE
        effort = result["staff_min"] - base["staff_min"]
        reason += f" Compared with {ref['name']}, effort changes by {effort:+d} staff-minutes."
        if dt is not None:
            reason += f" Finish changes by {dt:+d} minutes."
    return dict(
        reason=reason,
        changes=changes,
        assumptions=assumptions,
        reference_version_id=ref["id"] if ref else None,
        delta_min=dt,
        delta_staff_min=effort,
        completion_xt=iso(result["completion_xt"]),
        staff_min=result["staff_min"],
    )


def _bound(constraint, need=None, available=None, blocked=None, example=None, *, verified=True):
    difference = need - available if need is not None else None
    if difference is not None:
        message = f"{constraint} requires {need}. Available {available}. Shortfall {difference}."
    elif blocked:
        message = "Required records unavailable: " + ", ".join(blocked) + "."
    else:
        message = "No plan meets the combined limits. The minimum relaxation is undetermined."
    return dict(
        constraint=constraint,
        need=need,
        available=available,
        difference=difference,
        blocked_records=blocked or [],
        message=message,
        minimum_verified=verified,
        example=wire_plan(example) if example else None,
    )


def _infeasible(data, library, effort_choice, time_choice):
    c = data["conditions"]
    blocked = sorted(
        {
            ref
            for a in library.values()
            for ref in a["required_refs"]
            if data["availability"][ref] != "known_available"
            and not (a["accepts_limited"] and data["availability"][ref] == "known_limited")
        }
    )
    if blocked:
        return _bound("availability", blocked=blocked)
    if effort_choice:
        return _bound("staff_min", effort_choice[0], c["max_staff_min"], example=effort_choice[1])
    if time_choice:
        return _bound(
            "deadline_min",
            (time_choice[0] - c["baseline_xt"]) // MINUTE,
            (c["deadline_xt"] - c["baseline_xt"]) // MINUTE,
            example=time_choice[1],
        )
    people = max(min(m["staff"] for m in activity["modes"]) for activity in library.values())
    if c["max_concurrent_staff"] and people > c["max_concurrent_staff"]:
        return _bound("max_concurrent_staff", people, c["max_concurrent_staff"], verified=False)
    return _bound("combined", verified=False)


def search(data, library, reference=None):
    """Never infer infeasibility from a truncated search. Keep one canonical plan per point."""
    base = simulate(dict(data, plan=reference["plan"])) if reference else None
    frontier = {}
    tested = 0
    exhaustive = True
    effort_choice = time_choice = None
    c = data["conditions"]
    for plan in _candidates(library):
        if tested == CAP:
            exhaustive = False
            break
        tested += 1
        result = simulate(dict(data, plan=plan))
        finish = result["completion_xt"]
        effort = result["staff_min"]
        if finish is None:
            continue
        if not result["objective_met"]:
            if result["failure_reasons"] == ["insufficient_resources"] and (
                not effort_choice or effort < effort_choice[0]
            ):
                effort_choice = effort, plan
            if result["failure_reasons"] == ["timing"]:
                # Only milestones selected by the objective constrain its deadline.
                required_finish = max(
                    a["end_xt"] for a in result["activities"] if a["activity_code"] in c["completion"]
                )
                if not time_choice or required_finish < time_choice[0]:
                    time_choice = required_finish, plan
            continue
        key = finish, effort
        if any(point != key and point[0] <= finish and point[1] <= effort for point in frontier):
            continue
        differences = _differences(plan, reference)
        priority = (
            len(differences),
            tuple((r["code"], r["staff"], r["duration_min"], tuple(r["predecessors"])) for r in plan),
        )
        if key in frontier and frontier[key][0] <= priority:
            continue
        frontier = {p: v for p, v in frontier.items() if not (finish <= p[0] and effort <= p[1])}
        frontier[key] = (
            priority,
            dict(
                plan=wire_plan(plan),
                rationale=_reason(data["assumptions"], reference, base, differences, result),
            ),
        )
    options = [frontier[k][1] for k in sorted(frontier)[:5]]
    status = "feasible" if options else "infeasible" if exhaustive else "inconclusive"
    return dict(
        result=status,
        search_exhaustive=exhaustive,
        tested_count=tested,
        options=options,
        shortfall=_infeasible(data, library, effort_choice, time_choice) if status == "infeasible" else None,
    )
