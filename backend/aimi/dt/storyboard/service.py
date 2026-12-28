"""Prepare once through F04. Subsequent story reads use only saved, checked milestones."""

import hashlib
import json
from types import SimpleNamespace

from aimi.core.http import Problem

from ..access import missing
from ..picture.baseline import capture
from ..picture.common import checksum, encoded, instant, iso
from ..simulation.engine import ENGINE, MINUTE
from .authored import CODE, DEADLINE, OPTIONS, SCENE, START, TEAM_CODES, VERSIONS, digest
from .validation import binding, reviewed_manifest, script, verified_scene

START_MS = instant(START)
END_MS = START_MS + 45 * MINUTE
DEADLINE_MS = instant(DEADLINE)


def ensure(valid, field="run"):
    if not valid:
        raise Problem(
            422,
            "STORY_UNAVAILABLE",
            "A matching saved fictional schedule is unavailable.",
            errors=[{"field": field, "message": "Restore or prepare the reviewed Lantern Basin pair."}],
        )


def prepare(db, generation, actor, now):
    from ..simulation.jobs import seed_run

    if not db.in_transaction:
        raise ValueError("An installation transaction is required.")
    version = db.execute(
        """SELECT p.package_version FROM dt_package p JOIN dt_exercise e ON e.package_id=p.id
           WHERE e.id=? AND p.code=?""",
        (generation, CODE),
    ).fetchone()
    ensure(version and version[0] in VERSIONS, "package")
    objective = db.execute(
        "SELECT id FROM dt_objective WHERE exercise_id=? AND deadline_xt=?", (generation, DEADLINE_MS)
    ).fetchall()
    options = db.execute(
        """SELECT o.name,v.id FROM dt_option o JOIN dt_option_version v ON o.id=v.option_id
                      WHERE o.exercise_id=? AND v.version_no=1""",
        (generation,),
    ).fetchall()
    ensure(
        len(objective) == 1 and len(options) == 3 and {o["name"] for o in options} == OPTIONS.keys(),
        "options",
    )
    baseline = capture(
        db,
        SimpleNamespace(generation=generation, actor=actor, correlation_id="story-setup"),
        {"name": "Lantern Basin opening", "assumption_ids": []},
        START_MS,
        now,
    )
    ids = {}
    for name, oid in options:
        rid = seed_run(db, generation, actor, now, baseline["id"], objective[0]["id"], oid, END_MS)
        story = OPTIONS[name][0]
        result = db.execute(
            """INSERT INTO dt_story_binding(run_id,scene_id,story,bindings_json)
            SELECT id,scene_id,?,? FROM dt_run WHERE exercise_id=? AND id=? AND status='succeeded'
            AND scene_id IS NOT NULL""",
            (story, encoded(binding(story, version[0])), generation, rid),
        )
        ensure(result.rowcount == 1)
        ids[name] = rid
    return ids


def identify(db, generation, scene_id):
    if scene_id != SCENE:
        missing()
    return verified_scene(db, generation)


def timeline(rows):
    """A null end denotes incomplete. Never use the planned end as an observed milestone."""
    by_code = {r["activity_code"]: r for r in rows}
    ensure(len(rows) == 3 and by_code.keys() == {"INTRO", "LUMA", "VALE"}, "activities")
    intro = by_code["INTRO"]
    ensure(
        intro["status"] == "completed"
        and intro["start_xt"] == START_MS
        and intro["end_xt"] == START_MS + 30 * MINUTE
        and intro["staff"] == 1
        and intro["staff_min"] == 30
    )
    items = []
    for team, code in TEAM_CODES.items():
        row = by_code[code]
        start, end = row["start_xt"], row["end_xt"]
        ensure(
            start == intro["end_xt"] and row["staff"] == 1 and row["status"] in ("completed", "incomplete"),
            code,
        )
        ensure((end is None) == (row["status"] == "incomplete"), code)
        ensure(end is None or (start < end <= END_MS and (end - start) % MINUTE == 0), code)
        ensure(row["staff_min"] == ((end if end is not None else END_MS) - start) // MINUTE, code)
        items.append(
            dict(
                team=team,
                activity_code=code,
                status=row["status"],
                started_min=30,
                completed_min=None if end is None else (end - START_MS) // MINUTE,
                start_xt=iso(start),
                end_xt=iso(end),
                staff_min=row["staff_min"],
            )
        )
    return items


def evidence(db, generation, package, rid):
    run = db.execute(
        """SELECT r.*,b.story,b.bindings_json,v.plan_json,o.name AS option_name,
        ob.deadline_xt,ob.completion_json,h.baseline_xt,h.content_sha256 AS baseline_digest
        FROM dt_run r JOIN dt_story_binding b ON b.run_id=r.id AND b.scene_id=r.scene_id
        JOIN dt_option_version v ON v.id=r.option_version_id
        JOIN dt_option o ON o.id=v.option_id AND o.exercise_id=r.exercise_id
        JOIN dt_objective ob ON ob.id=r.objective_id AND ob.exercise_id=r.exercise_id
        JOIN dt_baseline h ON h.id=r.baseline_id AND h.exercise_id=r.exercise_id AND h.package_id=r.package_id
        WHERE r.id=? AND r.exercise_id=? AND r.scene_id=? AND r.package_id=?""",
        (rid, generation, package["sid"], package["id"]),
    ).fetchone()
    if not run:
        missing()
    key = run["story"]
    ensure(
        run["status"] == "succeeded"
        and run["data_origin"] == "synthetic"
        and run["engine_version"] == ENGINE
        and run["option_name"] in OPTIONS
        and OPTIONS[run["option_name"]][0] == key
        and json.loads(run["bindings_json"]) == binding(key, package["package_version"]),
        "binding",
    )
    ensure(
        run["baseline_xt"] == START_MS
        and run["deadline_xt"] == DEADLINE_MS
        and run["horizon_xt"] == END_MS
        and json.loads(run["completion_json"]) == list(TEAM_CODES.values()),
        "objective",
    )
    conditions = json.loads(run["conditions_json"])
    inputs = json.loads(run["inputs_json"])
    ensure(
        checksum(conditions) == run["conditions_sha256"]
        and checksum(inputs) == run["input_sha256"]
        and inputs["conditions"] == conditions
        and conditions["scene_id"] == package["sid"]
        and conditions["scene_revision"] == package["revision"]
        and conditions["package_id"] == package["id"]
        and conditions["package_sha256"] == package["sha256"]
        and conditions["engine_version"] == ENGINE
        and conditions["baseline_sha256"] == run["baseline_digest"]
        and not conditions["changes"]
        and conditions["deadline_xt"] == DEADLINE_MS
        and conditions["baseline_xt"] == START_MS
        and conditions["horizon_xt"] == END_MS
        and conditions["max_concurrent_staff"] == 2,
        "pinned_inputs",
    )
    duration = OPTIONS[run["option_name"]][1]
    for plan in [json.loads(run["plan_json"]), inputs["plan"]]:
        ensure(
            len(plan) == 3
            and {r["code"]: r["duration_min"] for r in plan} == {"INTRO": 30, "LUMA": 7, "VALE": duration}
            and all(
                r["staff"] == 1
                and r["predecessors"] == ([] if r["code"] == "INTRO" else ["INTRO"])
                and not r.get("required_refs")
                for r in plan
            ),
            "plan",
        )
    rows = [
        dict(r)
        for r in db.execute(
            """SELECT activity_code,status,start_xt,end_xt,staff,staff_min,
            planned_start_xt,planned_end_xt,delay_cause FROM dt_run_activity WHERE run_id=? ORDER BY activity_code""",
            (rid,),
        )
    ]
    result = dict(
        activities=rows,
        staff_min=run["staff_min"],
        completion_xt=run["completion_xt"],
        objective_met=bool(run["objective_met"]),
        failure_reasons=json.loads(run["failure_reasons_json"]),
    )
    ensure(checksum(result) == run["result_sha256"], "result")
    milestones = timeline(rows)
    ensure(
        bool(run["objective_met"])
        == all(m["completed_min"] is not None and m["completed_min"] <= 40 for m in milestones),
        "objective",
    )
    identity = dict(
        data_origin="synthetic",
        exercise=CODE,
        generation=generation,
        package_id=package["id"],
        package_version=package["package_version"],
        scene_id=SCENE,
        scene_revision=package["revision"],
        scene_sha256=reviewed_manifest(package["package_version"])["files"]["scene.json"]["sha256"],
        content_review="original-local-inventory-v1",
        manifest_sha256=digest(reviewed_manifest(package["package_version"])),
        baseline_id=run["baseline_id"],
        objective_id=run["objective_id"],
        baseline_xt=iso(START_MS),
        deadline_xt=iso(DEADLINE_MS),
        horizon_xt=iso(END_MS),
    )
    return identity, dict(
        **identity,
        story=key,
        run_id=rid,
        option_version_id=run["option_version_id"],
        engine_version=ENGINE,
        input_sha256=run["input_sha256"],
        result_sha256=run["result_sha256"],
        status="succeeded",
        milestones=milestones,
    )


def catalogue(db, generation, scene_id):
    package, _ = identify(db, generation, scene_id)
    rows = db.execute(
        """SELECT o.name,r.id FROM dt_story_binding b JOIN dt_run r ON r.id=b.run_id
         JOIN dt_option_version v ON v.id=r.option_version_id JOIN dt_option o ON o.id=v.option_id
         WHERE r.exercise_id=? AND r.package_id=? AND r.scene_id=? AND r.status='succeeded'""",
        (generation, package["id"], package["sid"]),
    ).fetchall()
    ids = dict(rows)
    ensure(len(rows) == 3 and ids.keys() == OPTIONS.keys(), "pair")
    metadata = [evidence(db, generation, package, rid)[0] for rid in ids.values()]
    ensure(all(m == metadata[0] for m in metadata), "pair")
    return dict(**metadata[0], story_a=ids["Story A"], story_b=ids["Story B"], changed_a=ids["Changed A"])


def board(db, generation, scene_id, rid):
    package, scene = identify(db, generation, scene_id)
    _, saved = evidence(db, generation, package, rid)
    body = script(scene, saved["story"])
    return dict(
        **saved,
        handoff_s=18,
        reveal_s=22,
        deadline_s=40,
        duration_s=45,
        script_json=body,
        script_sha256=hashlib.sha256(body.encode()).hexdigest(),
    )


def deadline_frame(saved, scene):
    milestones = saved["milestones"]
    ensure(
        len(milestones) == 2 and {m["team"]: m["activity_code"] for m in milestones} == TEAM_CODES,
        "milestones",
    )
    poses = []
    count = 0
    for m in milestones:
        team = m["team"]
        end = m["completed_min"]
        ensure(
            (end is None and m["status"] == "incomplete")
            or (type(end) is int and m["started_min"] < end <= 45 and m["status"] == "completed"),
            team,
        )
        arrived = end is not None and end <= 40
        count += int(arrived)
        origin = [21, 21 if team == "Luma" else 13]
        target = scene["targets"][team]
        progress = 0 if end is None else min(1, (40 - m["started_min"]) / (end - m["started_min"]))
        x, y = [round(a + (b - a) * progress, 6) for a, b in zip(origin, target, strict=True)]
        poses.append(
            dict(
                team=team,
                x_m=x,
                y_m=y,
                label="Lantern Hall" if arrived else "Glass Yard" if end is None else "In transit",
            )
        )
    branch = next(b for b in scene["branches"] if b["key"] == saved["story"])
    return dict(
        **saved,
        instant_xt=saved["deadline_xt"],
        count=count,
        attained=count == 2,
        projected=poses,
        scripted_damage=[c["target"] for c in branch["cues"] if c["action"] == "impact"],
        scripted_verdict=branch["verdict"],
    )


def pair(db, generation, scene_id, left, right):
    package, scene = identify(db, generation, scene_id)
    first, a = evidence(db, generation, package, left)
    second, b = evidence(db, generation, package, right)
    ensure(first == second and left != right and a["story"] == "A" and b["story"] == "B", "pair")
    return dict(**first, left=deadline_frame(a, scene), right=deadline_frame(b, scene))
