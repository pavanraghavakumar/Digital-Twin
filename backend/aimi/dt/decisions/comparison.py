"""Read only frozen values. Ranking never changes the stored evidence order."""

import json
from uuid import uuid4

from aimi.core.http import Problem
from aimi.core.permissions import check_approval

from ..picture.common import checksum, encoded, invalid, iso, missing, receipt


def one(db, query, *args):
    row = db.execute(query, args).fetchone()
    if row is None:
        raise missing()
    return row


def distinct(ids, required):
    if len(set(ids)) != len(ids) or required not in ids:
        raise invalid("run_ids", "Include the required run exactly once and remove duplicates.")


def stored(db, g, rid):
    return one(
        db,
        """SELECT r.*,o.name AS plan_name,j.deadline_xt,b.created_by AS planner,
        COALESCE(json_extract(r.inputs_json,'$.study_only'),0) OR
        EXISTS(SELECT 1 FROM dt_rehearsal h WHERE h.exercise_id=r.exercise_id
               AND r.id IN (h.original_run_id,h.event_run_id,h.revised_run_id)) AS rehearsal,
        b.content_sha256 AS snapshot_digest,
        EXISTS(SELECT 1 FROM dt_receipt_order z WHERE z.exercise_id=r.exercise_id
              AND z.kind='baseline' AND z.object_id=r.baseline_id) AS sealed_baseline,
        (SELECT c.case_set_id FROM dt_case c JOIN dt_case_set s ON s.id=c.case_set_id
              WHERE c.id=r.case_id AND s.exercise_id=r.exercise_id AND s.frozen_at IS NOT NULL) AS case_set_id
        FROM dt_run r JOIN dt_option_version v ON v.id=r.option_version_id
        JOIN dt_option o ON o.id=v.option_id AND o.exercise_id=r.exercise_id
        JOIN dt_objective j ON j.id=r.objective_id AND j.exercise_id=r.exercise_id
        JOIN dt_baseline b ON b.id=r.baseline_id AND b.exercise_id=r.exercise_id
        WHERE r.exercise_id=? AND r.id=?""",
        g,
        rid,
    )


def verify_evidence(row):
    """Only publish new evidence backed by a sealed snapshot and frozen inputs.

    Restoring an archive changes operational IDs but preserves both content
    hashes. Historical milestones without those seals remain readable.
    """
    inputs = json.loads(row["inputs_json"])
    common = json.loads(row["conditions_json"])
    if (
        not row["sealed_baseline"]
        or (row["case_id"] is not None and row["case_set_id"] is None)
        or not isinstance(inputs, dict)
        or not isinstance(common, dict)
        or common.get("baseline_sha256") != row["snapshot_digest"]
        or inputs.get("conditions") != common
        or checksum(inputs) != row["input_sha256"]
        or checksum(common) != row["conditions_sha256"]
    ):
        raise invalid(
            "run_ids",
            "Select runs with a sealed baseline, verified frozen inputs and a frozen case set when applicable.",
            "INVALID_EVIDENCE",
        )


def conditions(row):
    frozen = json.loads(row["conditions_json"])
    # Check the actual bound identifiers as well as the canonical digest. Projected
    # staffing and predecessor choices deliberately belong to the plan alone.
    return {
        "deadline_xt": row["deadline_xt"],
        **frozen,
        **{
            k: row[k]
            for k in (
                "baseline_id",
                "objective_id",
                "horizon_xt",
                "case_id",
                "case_set_id",
                "injection_id",
                "package_id",
                "engine_version",
            )
        },
    }


def pretty(k, v):
    if k.endswith("_xt") and type(v) is int:
        return iso(v)
    return v


def diff(left, right, prefix=""):
    out = []
    for key in sorted(left.keys() | right.keys()):
        a, b = left.get(key), right.get(key)
        if key in left and key in right and encoded(a) == encoded(b):
            continue
        if isinstance(a, dict) and isinstance(b, dict):
            out.extend(diff(a, b, prefix + key + "."))
        else:
            out.append(dict(field=prefix + key, reference=pretty(key, a), value=pretty(key, b)))
    return out


def delta(actual, reference, unit=1):
    if actual is None or reference is None:
        return None
    difference = actual - reference
    # Keep fractional-minute differences for valid sub-minute observations.
    return difference // unit if difference % unit == 0 else difference / unit


def comparison(db, g, cid):
    data = one(
        db,
        """SELECT c.*,u.username FROM dt_comparison c JOIN core_user u ON u.id=c.created_by
        WHERE c.id=? AND c.exercise_id=?""",
        cid,
        g,
    )
    ids = [
        r[0]
        for r in db.execute(
            "SELECT run_id FROM dt_comparison_run WHERE comparison_id=? ORDER BY rowid", (cid,)
        )
    ]
    ref = stored(db, g, data["reference_run_id"])
    common = conditions(ref)
    results = []
    for rid in [ref["id"], *(key for key in ids if key != ref["id"])]:
        row = stored(db, g, rid)
        differences = diff(common, conditions(row))
        # Restore preserves the original evidence bytes while rekeying live references.
        if (
            not differences
            and row["conditions_sha256"] != ref["conditions_sha256"]
            and json.loads(row["conditions_json"]) == json.loads(ref["conditions_json"])
        ):
            differences = [
                dict(
                    field="conditions_sha256",
                    reference=ref["conditions_sha256"],
                    value=row["conditions_sha256"],
                )
            ]
        success = row["status"] == "succeeded"
        finish = row["completion_xt"] if success else None
        effort = row["staff_min"] if success else None
        comparable = not differences and success and ref["status"] == "succeeded"
        reasons = json.loads(row["failure_reasons_json"] or "[]")
        if not success:
            reasons = [row["error_code"] or row["status"]]
        activities = [
            dict(
                activity_code=a["activity_code"],
                start_xt=iso(a["start_xt"]),
                finish_xt=iso(a["end_xt"]),
                staff=a["staff"],
                status=a["status"],
                staff_min=a["staff_min"],
            )
            for a in db.execute(
                """SELECT * FROM dt_run_activity WHERE run_id=?
                        ORDER BY start_xt IS NULL,start_xt,activity_code""",
                (rid,),
            )
        ]
        results.append(
            dict(
                run_id=rid,
                option_version_id=row["option_version_id"],
                plan_name=row["plan_name"],
                status=row["status"],
                baseline_id=row["baseline_id"],
                objective_id=row["objective_id"],
                objective_met=None if row["objective_met"] is None else bool(row["objective_met"]),
                finish_xt=iso(finish),
                staff_min=effort,
                delta_min=delta(finish, ref["completion_xt"], 60000) if comparable else None,
                delta_staff_min=delta(effort, ref["staff_min"]) if comparable else None,
                rank=None,
                matched=not differences,
                study_only=bool(row["case_id"] or row["batch_id"] or row["injection_id"] or row["rehearsal"]),
                differences=differences,
                failure_reasons=reasons,
                deadline_xt=iso(conditions(row)["deadline_xt"]),
                horizon_xt=iso(row["horizon_xt"]),
                activities=activities,
            )
        )
    ranked = sorted(
        (r for r in results if r["matched"] and r["status"] == "succeeded" and r["finish_xt"]),
        key=lambda r: (not r["objective_met"], r["finish_xt"], r["staff_min"], r["run_id"]),
    )
    for position, row in enumerate(ranked, 1):
        row["rank"] = position
    return dict(
        id=cid,
        name=data["name"],
        reference_run_id=ref["id"],
        created_by=data["username"],
        created_at=iso(data["created_at"]),
        runs=results,
    )


def save_comparison(db, scope, body, at, now):
    distinct(body.run_ids, body.reference_run_id)
    g = scope.generation
    for key in body.run_ids:
        row = stored(db, g, key)
        verify_evidence(row)
        if row["status"] not in ("succeeded", "failed"):
            raise invalid("run_ids", "Wait for every selected computation to finish.")
        if key == body.reference_run_id and row["status"] != "succeeded":
            raise invalid("reference_run_id", "Choose a successful reference computation.")
    cid = str(uuid4())
    db.execute(
        "INSERT INTO dt_comparison VALUES(?,?,?,?,?,?)",
        (cid, g, body.name, body.reference_run_id, scope.actor, now),
    )
    db.executemany("INSERT INTO dt_comparison_run VALUES(?,?)", [(cid, k) for k in body.run_ids])
    receipt(db, g, "comparison", cid, at)
    return comparison(db, g, cid)


def head(db, g, at):
    row = db.execute(
        """SELECT id FROM dt_decision WHERE exercise_id=? AND decided_xt<=?
                      ORDER BY decided_xt DESC,rowid DESC LIMIT 1""",
        (g, at),
    ).fetchone()
    return row[0] if row else None


def decision(db, g, key, at):
    d = one(
        db,
        """SELECT d.*,u.username,o.name AS plan_name FROM dt_decision d
        JOIN core_user u ON u.id=d.decided_by JOIN dt_option_version v ON v.id=d.option_version_id
        JOIN dt_option o ON o.id=v.option_id AND o.exercise_id=d.exercise_id
        WHERE d.id=? AND d.exercise_id=? AND d.decided_xt<=?""",
        key,
        g,
        at,
    )
    runs = [
        r[0]
        for r in db.execute("SELECT run_id FROM dt_decision_run WHERE decision_id=? ORDER BY rowid", (key,))
    ]
    return dict(
        id=key,
        comparison_id=d["comparison_id"],
        option_version_id=d["option_version_id"],
        primary_run_id=d["primary_run_id"],
        plan_name=d["plan_name"],
        rationale=d["rationale"],
        outstanding_assumptions=json.loads(d["outstanding_assumptions_json"]),
        reconsider_condition=d["reconsider_condition"],
        decided_by=d["username"],
        decided_xt=iso(d["decided_xt"]),
        decided_at=iso(d["decided_at"]),
        supersedes_decision_id=d["supersedes_decision_id"],
        revision_reason=d["revision_reason"],
        run_ids=runs,
        current=head(db, g, at) == key,
    )


def decisions(db, g, at):
    return [
        decision(db, g, r[0], at)
        for r in db.execute(
            "SELECT id FROM dt_decision WHERE exercise_id=? AND decided_xt<=? ORDER BY decided_xt DESC,rowid DESC",
            (g, at),
        )
    ]


def approve(db, scope, body, at, now):
    g = scope.generation
    distinct(body.run_ids, body.primary_run_id)
    try:
        check_approval(db, scope, body.option_version_id)
    except Problem as exc:
        if exc.status != 403:
            raise
        raise Problem(
            409, "INDEPENDENT_APPROVAL_REQUIRED", "Approval needs an independent decision owner."
        ) from exc
    if bool(body.supersedes_decision_id) != bool(body.revision_reason):
        raise invalid("revision_reason", "Provide a reason only when revising the current decision.")
    if body.supersedes_decision_id:
        decision(db, g, body.supersedes_decision_id, at)
    if head(db, g, at) != body.supersedes_decision_id:
        raise Problem(409, "VERSION_CONFLICT", "The decision changed. Review its latest revision.")
    saved = comparison(db, g, body.comparison_id)
    if not db.execute(
        """SELECT 1 FROM dt_receipt_order WHERE exercise_id=? AND kind='comparison' AND object_id=?""",
        (g, body.comparison_id),
    ).fetchone():
        raise invalid("comparison_id", "Choose a sealed comparison for a new decision.", "INVALID_EVIDENCE")
    members = {r["run_id"]: r for r in saved["runs"]}
    for key in body.run_ids:
        run = stored(db, g, key)
        verify_evidence(run)
        if run["case_id"] or run["batch_id"] or run["injection_id"] or run["rehearsal"]:
            raise invalid(
                "run_ids",
                "Approve the original plan under its ordinary conditions. A study or rehearsal cannot be approved.",
                "INVALID_EVIDENCE",
            )
        if key not in members or run["status"] != "succeeded" or not members[key]["matched"]:
            raise invalid(
                "run_ids",
                "Use successful runs under the reference conditions in this comparison.",
                "INVALID_EVIDENCE",
            )
        if scope.actor in (run["requested_by"], run["planner"]):
            raise Problem(
                409, "INDEPENDENT_APPROVAL_REQUIRED", "Approval needs an independent decision owner."
            )
    primary = members[body.primary_run_id]
    if primary["option_version_id"] != body.option_version_id or primary["finish_xt"] is None:
        raise invalid(
            "primary_run_id",
            "The primary projection must complete the selected option version.",
            "INVALID_EVIDENCE",
        )
    key = str(uuid4())
    db.executemany("INSERT INTO dt_decision_run VALUES(?,?)", [(key, r) for r in body.run_ids])
    db.execute(
        """INSERT INTO dt_decision(id,exercise_id,option_version_id,comparison_id,primary_run_id,
        rationale,outstanding_assumptions_json,reconsider_condition,decided_by,decided_xt,decided_at,
        supersedes_decision_id,revision_reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            key,
            g,
            body.option_version_id,
            body.comparison_id,
            body.primary_run_id,
            body.rationale,
            encoded(body.outstanding_assumptions),
            body.reconsider_condition,
            scope.actor,
            at,
            now,
            body.supersedes_decision_id,
            body.revision_reason,
        ),
    )
    receipt(db, g, "decision", key, at)
    return decision(db, g, key, at)
