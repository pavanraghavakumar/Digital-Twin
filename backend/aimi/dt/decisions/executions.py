"""One pinned execution per generation. Projected rows are never copied into recorded results."""

import json
from uuid import uuid4

from aimi.core.http import Problem

from ..picture.common import instant, invalid, iso, receipt
from .comparison import head, one, stored

MINUTE = 60_000
EXPECTED = {
    "Fast": {"INSPECT": (4, 19, 76), "EQUIP": (5, 9, 45), "REPORT": (3, 24, 15)},
    "Lean": {"INSPECT": (2, 24, 48), "EQUIP": (1, 20, 20), "REPORT": (3, 29, 15)},
}
SUBJECTS = {"INSPECT": "TF-02", "EQUIP": "SV-08", "REPORT": "TF-01"}


def validate_script(script, start):
    def check(ok):
        if not ok:
            raise ValueError("Invalid approved branch or receipt.")

    check(script["data_origin"] == "synthetic" and instant(script["effective_xt"]) == start + 30 * MINUTE)
    check(len(script["branches"]) == 2 and {b["name"] for b in script["branches"]} == set(EXPECTED))
    check(
        [
            (
                r["source"],
                r["shared_ref"],
                instant(r["observed_xt"]) - start,
                instant(r["received_xt"]) - start,
                r["values"],
            )
            for r in script["reports"]
        ]
        == [
            ("STF-1", "TF-02", 26 * MINUTE, 40 * MINUTE, {"availability": "known_available"}),
            ("AER-1", "TF-02", 45 * MINUTE, 45 * MINUTE, {"availability": "known_available"}),
        ]
    )
    for branch in script["branches"]:
        expected = EXPECTED[branch["name"]]
        check(
            len(branch["activities"]) == 3
            and {a["activity_code"] for a in branch["activities"]} == set(expected)
        )
        for a in branch["activities"]:
            code = a["activity_code"]
            check(all(type(a[k]) is int for k in ("staff", "staff_min", "completed_min", "receipt_min")))
            check((a["staff"], a["completed_min"], a["staff_min"]) == expected[code])
            check(a["receipt_min"] == a["completed_min"] and a["shared_ref"] == SUBJECTS[code])


def attempts(db, g, did, at):
    one(db, "SELECT id FROM dt_decision WHERE exercise_id=? AND id=? AND decided_xt<=?", g, did, at)
    result = []
    for r in db.execute(
        """SELECT x.*,u.username,d.option_version_id FROM dt_execution x
            JOIN dt_decision d ON d.id=x.decision_id AND d.exercise_id=x.exercise_id
            JOIN core_user u ON u.id=x.started_by WHERE x.exercise_id=? AND x.decision_id=? AND x.started_xt<=?
            ORDER BY x.attempt_no DESC""",
        (g, did, at),
    ):
        done = r["finished_xt"] is not None and r["finished_xt"] <= at
        result.append(
            dict(
                id=r["id"],
                decision_id=did,
                run_id=r["run_id"],
                attempt_no=r["attempt_no"],
                option_version_id=r["option_version_id"],
                reason=r["reason"],
                started_by=r["username"],
                started_xt=iso(r["started_xt"]),
                finished_xt=iso(r["finished_xt"]) if done else None,
                state=r["state"] if done else "active",
            )
        )
    return result


def _port_branch(db, g, run_id):
    from ..training import APPROVED_SERVICE

    rows = db.execute(
        """SELECT json_extract(payload_json,'$.approved_service') FROM dt_package_update
           WHERE exercise_id=? AND json_type(payload_json,'$.approved_service')='object'""",
        (g,),
    ).fetchall()
    if len(rows) != 1 or json.loads(rows[0][0]) != APPROVED_SERVICE:
        raise Problem(409, "EXECUTION_UNAVAILABLE", "Restore the verified service receipt script.")
    run = stored(db, g, run_id)
    start = json.loads(run["conditions_json"])["baseline_xt"]
    steps = db.execute("SELECT * FROM dt_run_activity WHERE run_id=?", (run_id,)).fetchall()
    if (
        len(steps) != 1
        or steps[0]["activity_code"] != "SERVICE"
        or steps[0]["status"] != "completed"
        or steps[0]["staff"] != 4
        or steps[0]["start_xt"] != start
        or steps[0]["end_xt"] != start + 20 * MINUTE
    ):
        raise Problem(
            409, "EXECUTION_UNAVAILABLE", "Approve the four-person, twenty-minute service projection."
        )
    return {"reports": []}, APPROVED_SERVICE


def _branch(db, g, run_id):
    if db.execute(
        "SELECT 1 FROM core_feed WHERE exercise_id=? AND scenario_code='EX-PORT-01'", (g,)
    ).fetchone():
        return _port_branch(db, g, run_id)
    script = db.execute(
        """SELECT payload_json FROM dt_package_update WHERE exercise_id=?
                       AND json_extract(payload_json,'$.mode')='execution'""",
        (g,),
    ).fetchone()
    if not script:
        raise Problem(
            409, "EXECUTION_UNAVAILABLE", "Install the verified execution update for this exercise."
        )
    script = json.loads(script[0])
    run = stored(db, g, run_id)
    base = json.loads(run["conditions_json"])["baseline_xt"]
    rows = {
        r["activity_code"]: r for r in db.execute("SELECT * FROM dt_run_activity WHERE run_id=?", (run_id,))
    }
    # Require the actual planned intervals and staffing, not a mutable name or option label.
    for b in script["branches"]:
        if set(rows) != set(SUBJECTS):
            continue
        if all(
            rows[a["activity_code"]]["staff"] == a["staff"]
            and rows[a["activity_code"]]["status"] == "completed"
            and rows[a["activity_code"]]["end_xt"]
            == base + MINUTE * (a["completed_min"] - (0 if a["activity_code"] == "EQUIP" else 4))
            and rows[a["activity_code"]]["start_xt"]
            == (base if a["activity_code"] != "REPORT" else rows["INSPECT"]["end_xt"])
            for a in b["activities"]
        ):
            return script, b
    raise Problem(
        409, "EXECUTION_UNAVAILABLE", "Choose a saved projection with a matching recorded scenario."
    )


def pin(db, scope, at, *, explicit=None):
    g = scope.generation
    prev = db.execute(
        "SELECT * FROM dt_execution WHERE exercise_id=? ORDER BY rowid DESC LIMIT 1", (g,)
    ).fetchone()
    if prev and prev["state"] == "active":
        if explicit:
            raise Problem(409, "EXECUTION_ACTIVE", "Finish the active execution before starting another.")
        return prev["id"]
    did = head(db, g, at)
    if not did:
        raise Problem(409, "APPROVAL_REQUIRED", "Approve a decision before continuing.")
    if explicit:
        one(db, "SELECT id FROM dt_decision WHERE exercise_id=? AND id=?", g, explicit.decision_id)
        if not prev or did != explicit.decision_id:
            raise Problem(
                409, "VERSION_CONFLICT", "Use the current decision after the previous attempt ends."
            )
    elif prev:
        raise Problem(409, "NEW_ATTEMPT_REQUIRED", "Start a separate attempt and record its reason.")
    d = one(db, "SELECT * FROM dt_decision WHERE exercise_id=? AND id=?", g, did)
    run = stored(db, g, d["primary_run_id"])
    if run["status"] != "succeeded" or run["option_version_id"] != d["option_version_id"]:
        raise invalid("decision_id", "The approved projection is unavailable.")
    exercise = one(
        db,
        "SELECT e.*,f.scenario_code FROM dt_exercise e JOIN core_feed f ON f.exercise_id=e.id WHERE e.id=?",
        g,
    )
    if exercise["scenario_code"] == "EX-NORTH-01":
        if at < exercise["start_xt"] + 30 * MINUTE:
            raise Problem(409, "APPROVAL_REQUIRED", "Reach the review pause before execution.")
    if exercise["scenario_code"] in ("EX-NORTH-01", "EX-PORT-01"):
        _branch(db, g, run["id"])
    key = str(uuid4())
    attempt = db.execute(
        "SELECT coalesce(max(attempt_no),0)+1 FROM dt_execution WHERE decision_id=?", (did,)
    ).fetchone()[0]
    db.execute(
        """INSERT INTO dt_execution(id,exercise_id,decision_id,run_id,attempt_no,started_xt,
        started_by,reason,state) VALUES(?,?,?,?,?,?,?,?,'active')""",
        (
            key,
            g,
            did,
            run["id"],
            attempt,
            at,
            scope.actor,
            explicit.reason if explicit else "First start after approval",
        ),
    )
    receipt(db, g, "execution", key, at)
    return key


def schedule(db, g, execution_id):
    if execution_id is None:
        return [], [], None
    x = one(db, "SELECT * FROM dt_execution WHERE exercise_id=? AND id=? AND state='active'", g, execution_id)
    if not db.execute(
        "SELECT 1 FROM core_feed WHERE exercise_id=? AND scenario_code IN ('EX-NORTH-01','EX-PORT-01')", (g,)
    ).fetchone():
        # Other packages may supply observations in prepared updates.
        return [], [], None
    script, branch = _branch(db, g, x["run_id"])
    rows = []
    outcomes = []
    # Shared late evidence belongs to the exercise, not each attempt.
    for r in script["reports"]:
        if instant(r["received_xt"]) > x["started_xt"]:
            rows.append(r)
    for a in branch["activities"]:
        code = a["activity_code"]
        ref = f"execution:{execution_id}:{code}"
        completed = x["started_xt"] + a["completed_min"] * MINUTE
        recorded = x["started_xt"] + a["receipt_min"] * MINUTE
        rows.append(
            dict(
                data_origin="synthetic",
                source="STF-1",
                shared_ref=a["shared_ref"],
                external_ref=ref,
                observed_xt=iso(completed),
                received_xt=iso(recorded),
                summary=f"{branch['name']} · {code} completed",
                values={"status_note": f"{code} complete · {a['staff_min']} staff-minutes"},
            )
        )
        outcomes.append(
            dict(
                execution_id=execution_id,
                run_id=x["run_id"],
                activity_code=code,
                completed_xt=iso(completed),
                staff_min=a["staff_min"],
                source="STF-1",
                external_ref=ref,
                received_xt=iso(recorded),
            )
        )
    return rows, outcomes, max(instant(a["received_xt"]) for a in outcomes)


def interval(db, g, execution_id, start, end):
    from ..picture_import import scenario

    rows, outcomes, finish = schedule(db, g, execution_id)
    rows = [r for r in rows if start < instant(r["received_xt"]) <= end] + scenario(db, g, start, end)
    rows.sort(key=lambda r: (instant(r["received_xt"]), r["source"], r["external_ref"]))
    return rows, [a for a in outcomes if start < instant(a["received_xt"]) <= end], finish


def record_outcome(db, g, item, *, batch_id=None, update_id=None):
    """Only the transaction publishing the bound source report may publish its outcome."""

    def require(ok):
        if not ok:
            raise invalid(
                "outcomes", "Check the attempt, activity, report and correction order.", "INVALID_OUTCOME"
            )

    require(bool(batch_id) ^ bool(update_id))
    if update_id and isinstance(item, dict) and item.get("binding") == "active":
        # Authored packages cannot predict the UUID assigned on approval. Resolve
        # only an explicitly requested live binding, never repair mismatched IDs.
        require("execution_id" not in item and "run_id" not in item and not item.get("supersedes_id"))
        active = one(
            db,
            """SELECT x.id,x.run_id FROM dt_execution x JOIN core_feed f ON f.exercise_id=x.exercise_id
                   WHERE x.exercise_id=? AND x.state='active' AND f.scenario_code!='EX-NORTH-01'""",
            g,
        )
        item = {k: v for k, v in item.items() if k != "binding"}
        item.update(execution_id=active["id"], run_id=active["run_id"])
    try:
        require(
            isinstance(item, dict)
            and set(item)
            <= {
                "execution_id",
                "run_id",
                "activity_code",
                "completed_xt",
                "staff_min",
                "source",
                "external_ref",
                "received_xt",
                "supersedes_id",
                "data_origin",
            }
            and item.get("data_origin", "synthetic") == "synthetic"
        )
        aid = item["activity_code"]
        stamp = instant(item["completed_xt"])
        require(type(item["staff_min"]) is int and 0 <= item["staff_min"] < 2**63)
        require(
            all(
                isinstance(item[k], str) and item[k]
                for k in ("execution_id", "run_id", "source", "external_ref", "activity_code")
            )
        )
        require(item.get("supersedes_id") is None or isinstance(item["supersedes_id"], str))
        x = one(
            db,
            """SELECT x.* FROM dt_execution x JOIN dt_run_activity a ON x.run_id=a.run_id
               WHERE x.id=? AND x.exercise_id=? AND x.run_id=? AND a.activity_code=?""",
            item["execution_id"],
            g,
            item["run_id"],
            aid,
        )
        report = one(
            db,
            """SELECT r.* FROM dt_report r JOIN dt_source s ON s.id=r.source_id AND s.exercise_id=r.exercise_id
                WHERE r.exercise_id=? AND s.code=? AND r.external_ref=?""",
            g,
            item["source"],
            item["external_ref"],
        )
        require(
            report["entity_id"]
            and report["batch_id"] == batch_id
            and report["package_update_id"] == update_id
            and x["state"] != "cancelled"
            and x["started_xt"] <= stamp <= report["observed_xt"] <= report["received_xt"]
            and (x["finished_xt"] is None or stamp <= x["finished_xt"])
            and (
                aid not in SUBJECTS
                or report["shared_ref"] == SUBJECTS[aid]
                or not db.execute(
                    "SELECT 1 FROM core_feed WHERE exercise_id=? AND scenario_code='EX-NORTH-01'", (g,)
                ).fetchone()
            )
        )
        if "received_xt" in item:
            require(instant(item["received_xt"]) == report["received_xt"])
        if batch_id:
            require(
                db.execute(
                    "SELECT 1 FROM core_feed_batch WHERE exercise_id=? AND id=? AND execution_id=? AND state='pending'",
                    (g, batch_id, x["id"]),
                ).fetchone()
            )
    except ValueError, KeyError, TypeError:
        raise invalid("outcomes", "Invalid completion or source metadata.", "INVALID_OUTCOME") from None
    prior = db.execute(
        """SELECT o.*,r.received_xt FROM dt_outcome o JOIN dt_report r ON r.id=o.source_report_id
        WHERE o.execution_id=? AND o.activity_code=? ORDER BY o.receipt_seq DESC LIMIT 1""",
        (x["id"], aid),
    ).fetchone()
    predecessor = item.get("supersedes_id")
    if prior and prior["source_report_id"] == report["id"]:
        require(
            (prior["completed_xt"], prior["staff_min"], prior["supersedes_id"])
            == (stamp, item["staff_min"], predecessor)
        )
        return prior["id"]
    require(
        (prior is None and predecessor is None and x["state"] == "active")
        or (
            prior
            and prior["id"] == predecessor
            and prior["receipt_seq"] < report["receipt_seq"]
            and prior["received_xt"] <= report["received_xt"]
        )
    )
    return _append_outcome(db, g, x, aid, stamp, item["staff_min"], report, predecessor)


def _append_outcome(db, g, x, aid, stamp, effort, report, predecessor=None):
    """Insert only after the publishing path verifies its own source and attempt binding."""
    key = str(uuid4())
    db.execute(
        """INSERT INTO dt_outcome(id,exercise_id,execution_id,run_id,activity_code,completed_xt,staff_min,
        source_report_id,receipt_seq,supersedes_id) VALUES(?,?,?,?,?,?,?,?,?,?)""",
        (
            key,
            g,
            x["id"],
            x["run_id"],
            aid,
            stamp,
            effort,
            report["id"],
            report["receipt_seq"],
            predecessor,
        ),
    )
    return key
