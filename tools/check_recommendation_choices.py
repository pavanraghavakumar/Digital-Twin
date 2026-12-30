"""Replay the published synthetic schedule pairs through the actual recommendation policy."""

import json
import sys
from collections import defaultdict
from dataclasses import dataclass
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT)]

from tools import evaluate_offline_models as evaluator  # noqa: E402
from tools.compare_schedule_models import BUFFER_SEEDS  # noqa: E402

from aimi.dt.batches.cases import materialize  # noqa: E402
from aimi.dt.options import advice, learned  # noqa: E402
from aimi.dt.picture.common import checksum  # noqa: E402
from aimi.dt.simulation.engine import ENGINE, simulate  # noqa: E402

SOURCE = ROOT / "docs/measurements/schedule-v3-mvp.json"
DIAGNOSTIC = (11830012, 223)
NOMINAL = materialize(
    dict(
        name="Nominal", cases=[dict(name="No change", changes=[dict(kind="duration", code="0", minutes=0)])]
    ),
    {"0": {}},
)


@dataclass(frozen=True)
class Choice:
    eligible: int
    total_met: int
    score: float | None
    met: bool | None
    least_effort_met: bool | None


def rank_pair(alternatives, conditions, availability, model):
    """Neither hidden durations nor labels enter this call."""
    if len(alternatives) != 2:
        raise ValueError("Expected exactly two alternatives")
    plans = [
        dict(
            option_name=f"Plan {i}",
            plan=steps,
            conditions=dict(conditions, baseline_sha256=checksum([conditions["baseline_xt"], availability])),
            assumptions=[],
            availability=availability,
        )
        for i, steps in enumerate(alternatives)
    ]
    result = advice.rank(plans, NOMINAL, model)
    rows = result["candidates"]
    eligible = [
        i
        for i, r in enumerate(rows)
        if r["feasible"] and not r["limitations"] and r["support"] == "synthetic_only"
    ]
    expected = min(eligible, key=lambda i: (-rows[i]["score"], rows[i]["staff_min"], i), default=None)
    if len(rows) != 2 or result["winner"] != expected or not result["approval_required"]:
        raise ValueError("Unexpected recommendation policy")
    comparator = min(eligible, key=lambda i: (rows[i]["staff_min"], i), default=None)
    return rows, result["winner"], comparator, len(eligible)


def outcomes(alternatives, conditions, availability, delays):
    changes = [dict(kind="duration", code=str(i), minutes=d) for i, d in enumerate(delays)]
    frozen = dict(conditions=dict(conditions, changes=changes), availability=availability)
    return [simulate(dict(frozen, plan=steps))["objective_met"] for steps in alternatives]


def rate(count, n):
    return dict(n=n, fraction=count / n if n else None, wilson_95=evaluator.wilson_95(count, n))


def attainment(rows):
    met = sum(r.met for r in rows)
    return dict(met=met, missed=len(rows) - met, **rate(met, len(rows)))


def comparison(rows):
    """Compare policies only where both could choose either schedule, preserving each pair."""
    differences = [r.met - r.least_effort_met for r in rows]
    gain = sum(differences) / len(rows) if rows else None
    interval = None
    if len(set(differences)) > 1:
        interval = evaluator.paired_intervals(
            lambda sample, _: dict(gain=sum(sample) / len(sample)), differences, None, ["gain"]
        )["gain_95"]
    return dict(
        n=len(rows),
        model_met=sum(r.met for r in rows),
        least_effort_met=sum(r.least_effort_met for r in rows),
        model_only_met=differences.count(1),
        least_effort_only_met=differences.count(-1),
        paired_gain=gain,
        paired_gain_95=interval,
    )


def summary(rows):
    issued = [r for r in rows if r.eligible]
    below = [r for r in issued if r.score < 0.5]
    both = [r for r in issued if r.eligible == 2]
    different = [r for r in both if r.total_met == 1]
    return dict(
        groups=len(rows),
        zero_eligible=len(rows) - len(issued),
        one_eligible=len(issued) - len(both),
        two_eligible=len(both),
        abstained_with_success=sum(not r.eligible and r.total_met > 0 for r in rows),
        coverage=dict(issued=len(issued), **rate(len(issued), len(rows))),
        recommended=attainment(issued),
        one_eligible_attainment=attainment([r for r in issued if r.eligible == 1]),
        below_0_5_share_of_issued=rate(len(below), len(issued)),
        below_0_5=attainment(below),
        at_least_0_5=attainment([r for r in issued if r.score >= 0.5]),
        misses_neither_plan_met=sum(r.total_met == 0 for r in issued),
        misses_ineligible_alternative_met=sum(
            r.total_met == 1 and not r.met and r.eligible == 1 for r in issued
        ),
        avoidable_misses=sum(not r.met for r in different),
        two_eligible_different_outcomes=attainment(different),
        two_eligible_comparison=comparison(both),
    )


def diagnostic(plans, conditions, availability, candidates, winner):
    """A post hoc example. Keep its additional draws outside every cohort statistic."""
    draws = [
        outcomes(plans, conditions, availability, delays) for delays in product((0, 0, 1, 2, 4), repeat=3)
    ]
    return dict(
        seed=DIAGNOSTIC[0],
        group=DIAGNOSTIC[1],
        method="Post hoc example only. All combinations of three independent draws from [0, 0, 1, 2, 4] minutes.",
        winner_index=winner,
        scores=[r["score"] for r in candidates],
        draws=len(draws),
        met=[sum(column) for column in zip(*draws, strict=True)],
    )


def run():
    published = json.loads(SOURCE.read_bytes())
    model = advice.model()
    if (
        model != published["model"]
        or checksum(model) != published["model_sha256"]
        or set(published["case_digests"]) != {str(s) for s in BUFFER_SEEDS}
        or len(set(BUFFER_SEEDS)) != len(BUFFER_SEEDS)
        or learned.SEED in BUFFER_SEEDS
    ):
        raise ValueError("Expected the published model and comparison seeds")
    weights = [model["coefficients"][k] for k in learned.FEATURES]
    slices = defaultdict(list)
    example = None
    digests = {}
    for seed in BUFFER_SEEDS:
        cohort = []
        for group, domain, plans, conditions, availability, latent in learned.scenario_pairs(seed):
            candidates, winner, baseline, count = rank_pair(plans, conditions, availability, model)
            met = outcomes(plans, conditions, availability, latent)
            for row, label in zip(candidates, met, strict=True):
                x = [row["features"][k] for k in learned.FEATURES]
                if row["score"] != learned._predict(weights, x):
                    raise ValueError("Nominal candidate score changed")
                cohort.append((group, domain, x, int(label)))
            observation = Choice(
                count,
                sum(met),
                candidates[winner]["score"] if winner is not None else None,
                met[winner] if winner is not None else None,
                met[baseline] if baseline is not None else None,
            )
            slices["all"].append(observation)
            slices[domain].append(observation)
            if (seed, group) == DIAGNOSTIC:
                example = diagnostic(plans, conditions, availability, candidates, winner)
        digests[str(seed)] = checksum(cohort)
        if len(cohort) != 2 * learned.GROUPS or digests[str(seed)] != published["case_digests"][str(seed)]:
            raise ValueError(f"Published features or outcomes changed for seed {seed}")
    return dict(
        origin="synthetic_qa",
        validation_status="Unvalidated",
        independent_validation=False,
        release="hold",
        model_version=model["version"],
        model_sha256=checksum(model),
        engine=ENGINE,
        case_digests=digests,
        scope="Reused synthetic cohorts and simulator. No historical observations or human decisions.",
        method=(
            "Rank one nominal case per pair before applying the same hidden delays to both plans. "
            "A score of 0.5 partitions issued recommendations for description only. "
            "Compare with minimum nominal staff-minutes, then submission order, when both are eligible. "
            "An avoidable miss means the other eligible plan met the objective on this draw."
        ),
        uncertainty=(
            "Pointwise Wilson 95% intervals per group proportion. Paired gain is the difference in "
            f"attainment fractions. Its 95% percentile interval uses {evaluator.SAMPLES:,} paired group "
            f"resamples with seed {evaluator.SEED} and is omitted for constant differences. "
            "Sparse disagreements limit precision."
        ),
        results={key: summary(rows) for key, rows in slices.items()},
        diagnostic=example,
    )


if __name__ == "__main__":
    print(json.dumps(run(), indent=2, allow_nan=False))
