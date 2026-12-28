"""Resolve a complete, generation-local, immutable set of simulation inputs."""

import json
from graphlib import CycleError, TopologicalSorter

from aimi.core.http import Problem

from ..picture.baseline import baseline
from ..picture.common import AVAILABILITY, checksum, instant, invalid, iso, missing
from .engine import ENGINE, MINUTE


def require(condition, field, message):
    if not condition:
        raise invalid(field, message)


def time_value(value, field):
    try:
        return instant(value)
    except ValueError as exc:
        raise invalid(field, str(exc)) from None


def one(db, sql, *args):
    row = db.execute(sql, args).fetchone()
    if row is None:
        raise missing()
    return row


def templates(db, g):
    return {
        r["code"]: dict(
            code=r["code"],
            name=r["name"],
            modes=json.loads(r["modes_json"]),
            predecessors=sorted(json.loads(r["predecessors_json"])),
            required_refs=sorted(json.loads(r["required_refs_json"])),
            accepts_limited=bool(r["accepts_limited"]),
        )
        for r in db.execute("SELECT * FROM dt_activity_template WHERE exercise_id=? ORDER BY code", (g,))
    }


def check_graph(steps):
    graph = {row["code"]: set(row["predecessors"]) for row in steps}
    require(len(graph) == len(steps) and graph, "plan", "Use one entry per activity code.")
    for code, prior in graph.items():
        unknown = prior - graph.keys()
        require(
            not unknown, "predecessors", f"{code} has unknown predecessors: {', '.join(sorted(unknown))}."
        )
    try:
        TopologicalSorter(graph).prepare()
    except CycleError as exc:
        members = " → ".join(exc.args[1])
        raise Problem(
            422,
            "PLAN_CYCLE",
            "Resolve the activity dependency cycle.",
            errors=[{"field": "predecessors", "message": members}],
        ) from None


def plan_steps(rows, library, refs):
    check_graph(rows)
    require({r["code"] for r in rows} == library.keys(), "plan", "Include every template exactly once.")
    result = []
    for row in sorted(rows, key=lambda r: r["code"]):
        code = row["code"]
        rule = library[code]
        prior = row["predecessors"]
        require(
            len(prior) == len(set(prior)) and set(rule["predecessors"]) <= set(prior),
            "predecessors",
            f"Keep the prerequisites for {code} without duplicates.",
        )
        needs = row.get("required_refs")
        if needs is None:
            needs = rule["required_refs"]
        require(
            len(needs) == len(set(needs)) and set(rule["required_refs"]) <= set(needs) <= set(refs),
            "required_refs",
            f"Choose registered requirements and keep all required records for {code}.",
        )
        modes = {m["duration_min"] for m in rule["modes"] if m["staff"] == row["staff"]}
        duration = row.get("duration_min")
        if duration is None and len(modes) == 1:
            duration = next(iter(modes))
        require(
            type(row["staff"]) is int
            and row["staff"] > 0
            and type(duration) is int
            and duration > 0
            and duration in modes,
            "staff",
            f"Choose a listed staff and duration pair for {code}.",
        )
        earliest = row.get("earliest_xt")
        result.append(
            dict(
                code=code,
                staff=row["staff"],
                duration_min=duration,
                predecessors=sorted(prior),
                required_refs=sorted(needs),
                accepts_limited=rule["accepts_limited"],
                earliest_xt=time_value(earliest, "earliest_xt") if earliest is not None else None,
            )
        )
    return result


def wire_plan(steps):
    return [
        {
            **{k: r[k] for k in ("code", "staff", "predecessors", "duration_min", "required_refs")},
            "earliest_xt": iso(r.get("earliest_xt")),
        }
        for r in steps
    ]


def objective_row(row):
    return dict(
        id=row["id"],
        name=row["name"],
        completion=sorted(json.loads(row["completion_json"])),
        deadline_xt=iso(row["deadline_xt"]),
        max_staff_min=row["max_staff_min"],
        max_concurrent_staff=row["max_concurrent_staff"],
        supersedes_id=row["supersedes_id"],
        current=bool(row["current"]),
        created_by=row["created_by"],
        created_at=iso(row["created_at"]),
    )


OBJECTIVES = """SELECT o.*,NOT EXISTS(SELECT 1 FROM dt_objective next WHERE next.supersedes_id=o.id)
        AS current FROM dt_objective o WHERE o.exercise_id=?"""


def validate_completion(completion, library):
    require(
        completion and len(set(completion)) == len(completion) and set(completion) <= set(library),
        "completion",
        "Choose distinct activities from this exercise.",
    )


def changes_for(db, g, case_id, injection_id, changes, library, refs, start, end):
    sample = case_set = injected = None
    events = []
    for item in changes or []:
        require(isinstance(item, dict), "changes", "Use an event object.")
        events.append(item.copy())
    if case_id:
        row = one(
            db,
            """SELECT c.*,s.method,s.generator_version,s.seed FROM dt_case c JOIN dt_case_set s
               ON s.id=c.case_set_id WHERE s.exercise_id=? AND c.id=?""",
            g,
            case_id,
        )
        case_set = row["case_set_id"]
        sample = dict(
            case_no=row["case_no"],
            seed=row["seed"],
            generator_version=row["generator_version"],
            method=row["method"],
        )
        delta = json.loads(row["changes_json"])
        require(isinstance(delta, list), "case_id", "The case must contain a list of changes.")
        events.extend(delta)
    if injection_id:
        row = one(
            db,
            """SELECT i.at_xt,t.effect_kind,t.effect_json FROM dt_injection i JOIN dt_event_template t
              ON i.event_template_id=t.id WHERE t.exercise_id=? AND i.id=?""",
            g,
            injection_id,
        )
        injected = row["at_xt"]
        effect = json.loads(row["effect_json"])
        require(isinstance(effect, dict), "injection_id", "Use a prepared event object.")
        events.append({**effect, "kind": row["effect_kind"], "at_xt": injected})
    for event in events:
        require(isinstance(event, dict), "changes", "Use an event object.")
        when = event.get("at_xt", start)
        when = time_value(when, "at_xt") if isinstance(when, str) else when
        require(
            type(when) is int and start <= when <= end and (when - start) % MINUTE == 0,
            "at_xt",
            "Changes must be whole exercise minutes inside the horizon.",
        )
        event["at_xt"] = when
        kind = event.get("kind")
        if kind == "duration":
            valid = (
                isinstance(event.get("code"), str)
                and event["code"] in library
                and type(event.get("minutes")) is int
                and 0 <= event["minutes"] <= 1440
                and when == start
            )
        elif kind == "headcount":
            valid = type(event.get("people")) is int and 1 <= event["people"] <= 10000 and when == start
        elif kind == "delay_activity":
            valid = (
                isinstance(event.get("code"), str)
                and event["code"] in library
                and type(event.get("minutes")) is int
                and event["minutes"] > 0
            )
        elif kind in ("staff", "reduce_staff"):
            valid = type(event.get("amount")) is int and event["amount"] > 0
        elif kind in ("availability", "record_unavailable"):
            valid = (
                isinstance(event.get("ref"), str)
                and event["ref"] in refs
                and isinstance(event.get("value", "known_unavailable"), str)
                and event.get("value", "known_unavailable") in AVAILABILITY
            )
        else:
            valid = False
        if "duration_min" in event:
            valid = (
                valid
                and kind in ("reduce_staff", "record_unavailable")
                and type(event["duration_min"]) is int
                and 0 < event["duration_min"] <= 1440
            )
        require(
            valid and isinstance(event.get("code", ""), str),
            "changes",
            "Invalid activity, record or amount in the selected change.",
        )
    return dict(
        case_id=case_id,
        case_set_id=case_set,
        sample_id=sample,
        injection_id=injection_id,
        injection_xt=injected,
        changes=sorted(events, key=lambda e: (e["at_xt"], e.get("code", ""), checksum(e))),
    )


def prepare(db, g, body, *, changes=None):
    snap = baseline(db, g, body["baseline_id"])
    start = instant(snap["baseline_xt"])
    horizon = time_value(body["horizon_xt"], "horizon_xt")
    require(
        horizon > start and (horizon - start) % MINUTE == 0,
        "horizon_xt",
        "Choose a positive whole-minute horizon after the baseline.",
    )
    if body.get("injection_id"):
        context = db.execute(
            """SELECT baseline_id,horizon_xt FROM dt_injection_context
                            WHERE injection_id=? AND exercise_id=?""",
            (body["injection_id"], g),
        ).fetchone()
        if context:
            require(
                (context["baseline_id"], context["horizon_xt"]) == (snap["id"], horizon),
                "injection_id",
                "Use the baseline and horizon sealed with the selected event.",
            )
    objective = objective_row(one(db, OBJECTIVES + " AND o.id=?", g, body["objective_id"]))
    # "current" is a read-time annotation. Supersession never changes the saved objective.
    objective.pop("current")
    library = templates(db, g)
    validate_completion(objective["completion"], library)
    deadline = time_value(body.get("deadline_xt") or objective["deadline_xt"], "deadline_xt")
    require(deadline >= start, "deadline_xt", "The deadline cannot precede the baseline.")
    package = one(
        db,
        """SELECT p.id,p.code,p.package_version,p.sha256 FROM dt_package p
        JOIN dt_exercise e ON e.package_id=p.id WHERE e.id=? AND p.id=?""",
        g,
        snap["package_id"],
    )
    scene = db.execute(
        "SELECT id,scene_code,revision FROM dt_scene WHERE package_id=? ORDER BY scene_code LIMIT 1",
        (package["id"],),
    ).fetchone()
    refs = {r["exercise_ref"]: r["decision_availability"] for r in snap["records"]}
    expected = {
        r[0]
        for r in db.execute("SELECT exercise_ref FROM dt_entity WHERE exercise_id=? AND in_scope=1", (g,))
    }
    require(
        refs
        and refs.keys() == expected
        and db.execute(
            "SELECT 1 FROM dt_receipt_order WHERE exercise_id=? AND kind='baseline' AND object_id=?",
            (g, snap["id"]),
        ).fetchone(),
        "baseline_id",
        "The baseline is not complete and sealed.",
    )
    require(
        all(set(t["required_refs"]) <= refs.keys() for t in library.values()),
        "required_refs",
        "Every required record must belong to the baseline.",
    )
    assumptions = [
        f"{r['exercise_ref']} {f['field_code']} = {f['effective_value']}"
        for r in snap["records"]
        for f in r["fields"]
        if f["adopted_id"]
    ]
    assumptions.extend(
        f"{r['exercise_ref']} availability = {f['effective_value']} (frozen live input)"
        for r in snap["records"]
        for f in r["fields"]
        if f["evidence"].get("business_availability")
    )
    conditions = dict(
        baseline_id=snap["id"],
        baseline_sha256=snap["content_sha256"],
        baseline_xt=start,
        objective_id=objective["id"],
        completion=objective["completion"],
        deadline_xt=deadline,
        horizon_xt=horizon,
        max_staff_min=body.get("max_staff_min") or objective["max_staff_min"],
        max_concurrent_staff=body.get("max_concurrent_staff") or objective["max_concurrent_staff"],
        package_id=package["id"],
        package_sha256=package["sha256"],
        scene_id=scene["id"] if scene else None,
        scene_revision=scene["revision"] if scene else None,
        engine_version=ENGINE,
        units={"time": "ms", "duration": "min", "effort": "staff_min"},
        **changes_for(
            db, g, body.get("case_id"), body.get("injection_id"), changes, library, refs, start, horizon
        ),
    )
    from ..collection import activity_bindings

    bindings = activity_bindings(db, g, package["code"], library)
    return dict(
        conditions=conditions,
        baseline=snap,
        objective=objective,
        availability=refs,
        assumptions=sorted(assumptions),
        bindings=bindings,
        package_version=package["package_version"],
        scene_code=scene["scene_code"] if scene else None,
    ), library


def freeze(db, g, body, *, changes=None):
    data, library = prepare(db, g, body, changes=changes)
    row = one(
        db,
        """SELECT v.*,o.name,o.exercise_id FROM dt_option_version v JOIN dt_option o
        ON o.id=v.option_id WHERE o.exercise_id=? AND v.id=?""",
        g,
        body["option_version_id"],
    )
    plan = plan_steps(json.loads(row["plan_json"]), library, data["availability"])
    start = data["conditions"]["baseline_xt"]
    require(
        all(a["earliest_xt"] is None or (a["earliest_xt"] - start) % MINUTE == 0 for a in plan),
        "earliest_xt",
        "Use whole minutes relative to baseline.",
    )
    return dict(
        data,
        option_id=row["option_id"],
        option_version_id=row["id"],
        option_name=row["name"],
        version_no=row["version_no"],
        plan=plan,
    )
