"""Use only effective attempts, retain every recorded predecessor for drill-down."""

import json
from collections import Counter, defaultdict
from itertools import combinations
from math import floor, sqrt
from statistics import fmean

from ..picture.common import instant, iso
from ..simulation.engine import MINUTE
from ..simulation.inputs import one, require
from .cases import case_set


def frequency(met, n, seeded):
    """Wilson score limits for observed binary attainment, without a normal approximation at 0 or 1."""
    result = dict(
        met=met,
        evaluated=n,
        method="Wilson 95% score interval",
        limitation=(
            "Conditional on sampled synthetic inputs and evaluated cases."
            if seeded
            else "Descriptive only. The prepared cases are not a random population sample."
        ),
    )
    if not n:
        return dict(result, frequency=None, lower_95=None, upper_95=None, label="No evaluated cases")
    z = 1.959963984540054
    rate = met / n
    shift = z * z / n
    width = z * sqrt(rate * (1 - rate) / n + shift / (4 * n))
    wording = "sampled readiness" if seeded else "tested"
    return dict(
        result,
        frequency=rate,
        # At the boundaries the Wilson root is exact. Subtracting nearly
        # equal floating-point terms otherwise excludes 0/3 or 10/10.
        lower_95=0.0 if met == 0 else (rate + shift / 2 - width) / (1 + shift),
        upper_95=1.0 if met == n else (rate + shift / 2 + width) / (1 + shift),
        label=f"Met in {met} of {n} {wording} cases",
    )


def stats(values):
    values = sorted(values)

    def quantile(q):
        if not values:
            return None
        index = (len(values) - 1) * q
        lower = floor(index)
        return values[lower] + (index - lower) * (values[min(lower + 1, len(values) - 1)] - values[lower])

    return dict(
        count=len(values),
        minimum=quantile(0),
        maximum=quantile(1),
        p05=quantile(0.05),
        median=quantile(0.5),
        p95=quantile(0.95),
        mean=fmean(values) if values else None,
        distribution=[dict(value=k, count=n) for k, n in sorted(Counter(values).items())],
    )


def finish_range(code, observations):
    times = [v[0] for v in observations]
    return dict(
        activity_code=code,
        count=len(times),
        earliest_xt=iso(min(times)) if times else None,
        latest_xt=iso(max(times)) if times else None,
        case_ids=[v[1] for v in observations],
        run_ids=[v[2] for v in observations],
        message=None if times else "No completed observations",
    )


def counts(rows):
    n = len(rows)
    states = Counter(row["status"] for row in rows)
    completed = [row for row in rows if row["status"] == "succeeded"]
    complete = sum(row["completion_xt"] is not None for row in completed)
    return dict(
        total=n,
        pending=states["queued"] + states["running"],
        failed=states["failed"],
        cancelled=states["cancelled"],
        evaluated=len(completed),
        complete=complete,
        incomplete=len(completed) - complete,
        missing=n - len(completed),
        met=sum(bool(row["objective_met"]) for row in completed),
    )


def difference(ref, key, grouped):
    left, right = grouped[ref], grouped[key]
    pairs = [(a, b) for a, b in zip(left, right, strict=True) if a["status"] == b["status"] == "succeeded"]
    results = Counter((a["objective_met"], b["objective_met"]) for a, b in pairs)
    return dict(
        reference_version_id=ref,
        option_version_id=key,
        evaluated=len(pairs),
        both_met=results[True, True],
        neither_met=results[False, False],
        only_reference_met=results[True, False],
        only_option_met=results[False, True],
        case_ids=[a["case_id"] for a, b in pairs],
        finish_delta_min=stats(
            (instant(b["completion_xt"]) - instant(a["completion_xt"])) // MINUTE
            for a, b in pairs
            if a["completion_xt"] is not None and b["completion_xt"] is not None
        ),
        effort_delta_staff_min=stats(b["staff_min"] - a["staff_min"] for a, b in pairs),
    )


def summary(db, g, key, detail=False):
    batch = one(
        db,
        """SELECT b.*,s.sample_count,x.cancelled_at,t.baseline_xt
            FROM dt_batch b JOIN dt_case_set s ON s.id=b.case_set_id AND s.exercise_id=b.exercise_id
            JOIN dt_baseline t ON t.id=b.baseline_id AND t.exercise_id=b.exercise_id
            LEFT JOIN dt_batch_cancellation x ON x.batch_id=b.id AND x.exercise_id=b.exercise_id
            WHERE b.id=? AND b.exercise_id=?""",
        key,
        g,
    )
    versions = {
        r["id"]: dict(r)
        for r in db.execute(
            """SELECT v.id,o.name,v.plan_json FROM dt_batch_option m
        JOIN dt_option_version v ON v.id=m.option_version_id JOIN dt_option o ON o.id=v.option_id
        WHERE m.batch_id=? AND o.exercise_id=? ORDER BY m.rowid""",
            (key, g),
        )
    }
    attempts = defaultdict(list)
    for r in db.execute(
        """SELECT r.id,r.version,r.option_version_id,r.case_id,r.status,r.objective_met,
            r.completion_xt,r.staff_min,r.error_code,r.input_sha256,r.result_sha256,r.retry_of_run_id,
            r.failure_reasons_json FROM dt_run r JOIN dt_case c ON r.case_id=c.id
            WHERE r.batch_id=? AND r.exercise_id=? AND c.case_set_id=? ORDER BY c.case_no,r.rowid""",
        (key, g, batch["case_set_id"]),
    ):
        item = dict(r)
        if item["error_code"] == "BATCH_CANCELLED":
            item["status"] = "cancelled"
        attempts[r["option_version_id"], r["case_id"]].append(item)
    require(
        len(versions) > 0
        and len(attempts) == len(versions) * batch["sample_count"]
        and all(k[0] in versions for k in attempts),
        "batch_id",
        "Inconsistent batch membership.",
    )
    progress = counts([v[-1] for v in attempts.values()])
    cancelled = batch["cancelled_at"] is not None
    out = dict(
        progress,
        id=key,
        version=2 if cancelled else 1,
        case_set_id=batch["case_set_id"],
        objective_id=batch["objective_id"],
        baseline_id=batch["baseline_id"],
        horizon_xt=iso(batch["horizon_xt"]),
        option_version_ids=list(versions),
        finished=progress["pending"] == 0,
        created_at=iso(batch["created_at"]),
        cancelled_at=iso(batch["cancelled_at"]),
    )
    if not detail:
        return out
    dataset = case_set(db, g, batch["case_set_id"])
    milestones = defaultdict(list)
    for row in db.execute(
        """SELECT a.run_id,a.activity_code,a.end_xt FROM dt_run_activity a JOIN dt_run r
                ON a.run_id=r.id WHERE r.batch_id=? AND r.exercise_id=? AND r.status='succeeded'
                AND a.status='completed' ORDER BY a.activity_code""",
        (key, g),
    ):
        milestones[row["run_id"]].append((row["activity_code"], row["end_xt"]))
    grouped = defaultdict(list)
    alternatives = []
    exceptions = {k: [] for k in ("pending", "failed", "cancelled", "incomplete")}
    for vid, v in versions.items():
        completed = defaultdict(list)
        efforts = []
        for case in dataset["cases"]:
            history = attempts[vid, case["id"]]
            r = history[-1]
            status = r["status"]
            run_id = r["id"]
            if status == "succeeded":
                efforts.append(r["staff_min"])
                for code, finish in milestones[run_id]:
                    completed[code].append((finish, case["id"], run_id))
                if r["completion_xt"] is not None:
                    completed[None].append((r["completion_xt"], case["id"], run_id))
                else:
                    exceptions["incomplete"].append(run_id)
            else:
                exceptions[status if status in exceptions else "pending"].append(run_id)
            grouped[vid].append(
                dict(
                    case_id=case["id"],
                    case_no=case["case_no"],
                    name=case["name"],
                    sample_id=case["sample_id"],
                    changes=case["changes"],
                    option_version_id=vid,
                    run_id=run_id,
                    version=r["version"],
                    status=status,
                    objective_met=None if r["objective_met"] is None else bool(r["objective_met"]),
                    completion_xt=iso(r["completion_xt"]),
                    staff_min=r["staff_min"],
                    failure_reasons=json.loads(r["failure_reasons_json"] or "[]"),
                    retryable=status == "failed" and not cancelled,
                    attempts=[
                        {
                            k: a[k]
                            for k in (
                                "id",
                                "version",
                                "status",
                                "retry_of_run_id",
                                "error_code",
                                "input_sha256",
                                "result_sha256",
                            )
                        }
                        for a in history
                    ],
                )
            )
        actual = counts(grouped[vid])
        alternatives.append(
            dict(
                actual,
                option_version_id=vid,
                name=v["name"],
                attainment=frequency(actual["met"], actual["evaluated"], dataset["method"] == "seeded"),
                plan=finish_range(None, completed[None]),
                activities=[
                    finish_range(code, completed[code])
                    for code in sorted(r["code"] for r in json.loads(v["plan_json"]))
                ],
                finish_min=stats((e[0] - batch["baseline_xt"]) // MINUTE for e in completed[None]),
                effort_staff_min=stats(efforts),
            )
        )
    return dict(
        out,
        case_set=dataset,
        alternatives=alternatives,
        exceptions=exceptions,
        cells=[v for row in zip(*grouped.values(), strict=True) for v in row],
        pairs=[difference(a, b, grouped) for a, b in combinations(versions, 2)],
        direction="Option minus reference. Compare only paired evaluated cases, with two finishes for time.",
        quantile_method="Linear interpolation at (n - 1) × q, elapsed minutes from baseline.",
    )
