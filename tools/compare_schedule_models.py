"""Reproduce both fitted schedules on paired synthetic cases outside the development seed."""

import argparse
import json
import math
import sys
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from statistics import fmean, stdev

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from aimi.dt.options import advice, learned  # noqa: E402
from aimi.dt.picture.common import checksum  # noqa: E402

LEGACY = "588ee2f5428f68ed3a1cb1b89a7d70f62e8603df9125cb4a5a4ef573b79922eb"
TEST_SEEDS = (693311, 693312, 693313)


def summary(rows):
    groups = defaultdict(list)
    for key, old, new, actual in rows:
        groups[key].append((old - actual) ** 2 - (new - actual) ** 2)
    if len(groups) < 2 or any(len(group) != 2 for group in groups.values()):
        raise ValueError("Each schedule group needs both allocations")
    changes = [fmean(group) for group in groups.values()]
    improvement = fmean(changes)
    radius = 1.96 * stdev(changes) / math.sqrt(len(groups))
    stats = {}
    for column, version in ((1, "v1"), (2, "v2")):
        scores = [(row[column], row[3]) for row in rows]
        correct = sum((p >= 0.5) == y for p, y in scores)
        stats[version] = dict(
            brier=fmean((p - y) ** 2 for p, y in scores),
            correct=correct,
            accuracy=correct / len(scores),
            outliers=sum(abs(p - y) >= 0.75 for p, y in scores),
        )
    return dict(
        cases=len(rows),
        groups=len(groups),
        brier_improvement=improvement,
        paired_group_95=[improvement - radius, improvement + radius],
        **stats,
    )


def compare():
    old = json.loads((ROOT / "docs/measurements/schedule-model.json").read_bytes())["model"]
    current = advice.model()
    if checksum(old) != LEGACY or checksum(current) != advice.MODEL_SHA256:
        raise ValueError("Unrecognised model")
    if learned.SEED in TEST_SEEDS or len(set(TEST_SEEDS)) != len(TEST_SEEDS):
        raise ValueError("Separate the training seed from every comparison cohort")
    # Identical order and values for the original seven columns are necessary
    # to apply the original coefficients to v2's additional scenarios.
    rows = list(learned._scenarios())
    if checksum([(g, d, x[:-1], y) for g, d, x, y in rows]) != old["data_sha256"]:
        raise ValueError("The original recipe no longer reproduces its pinned feature values")
    if checksum(rows) != current["data_sha256"]:
        raise ValueError("The active model uses a different dataset")
    prior = [old["coefficients"][f] for f in learned.FEATURES[:-1]]
    latest = [current["coefficients"][f] for f in learned.FEATURES]
    slices = defaultdict(list)
    fingerprints = {}
    for seed in TEST_SEEDS:
        cases = list(learned._scenarios(seed))
        fingerprints[str(seed)] = checksum(cases)
        for group, domain, x, y in cases:
            pair = ((seed, group), learned._predict(prior, x[:-1]), learned._predict(latest, x), y)
            for label in ("all", domain, str(seed)):
                slices[label].append(pair)
    return dict(
        model=current,
        model_sha256=checksum(current),
        predecessor_sha256=checksum(old),
        synthetic_only=True,
        independent_validation=False,
        method="All rows of three new deterministic synthetic cohorts. No refit. Scores at or above 0.5 count as met only for descriptive accuracy. Approximate paired 95% interval over group mean Brier differences (v1 minus v2).",
        case_digests=fingerprints,
        results={key: summary(items) for key, items in slices.items()},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "artifacts/schedule-v2-mvp.json")
    args = parser.parse_args()
    result = compare()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps({"measured_utc": datetime.now(UTC).isoformat(), **result}, indent=2) + "\n", "utf8"
    )
    print(json.dumps(result["results"]["all"], indent=2))
