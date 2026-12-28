"""Compare pinned scheduling models on paired synthetic cases outside the development seed."""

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
V2 = "07a003c4af41a7678a8fc3d164ad08660a9fcee1c6c25b1c0ed46f1e251c9887"
TEST_SEEDS = (693311, 693312, 693313)
BUFFER_SEEDS = tuple(range(11830001, 11830013))


def calibration(scores):
    """Equal-width bins, including both endpoints. Empty bins have no estimated rate."""
    bins = [[] for _ in range(10)]
    for score, label in scores:
        if not 0 <= score <= 1 or label not in (0, 1):
            raise ValueError("Invalid schedule score or outcome")
        bins[min(int(score * 10), 9)].append((score, label))
    return [
        dict(
            lower=i / 10,
            n=len(group),
            mean=fmean(p for p, _ in group) if group else None,
            met=sum(y for _, y in group),
        )
        for i, group in enumerate(bins)
    ]


def ordering(groups, column):
    # Only pairs with different realised outcomes have an observable better allocation.
    wins = ties = losses = same = 0
    for a, b in groups.values():
        if a[3] == b[3]:
            same += 1
        elif a[column] == b[column]:
            ties += 1
        elif (a[column] > b[column]) == (a[3] > b[3]):
            wins += 1
        else:
            losses += 1
    return dict(preferred_met=wins, preferred_missed=losses, tied_scores=ties, same_outcome=same)


def summary(rows, version=2, include_bins=True):
    groups = defaultdict(list)
    for row in rows:
        groups[row[0]].append(row)
    if len(groups) < 2 or any(len(group) != 2 for group in groups.values()):
        raise ValueError("Each schedule group needs both allocations")
    changes = [
        fmean((old - y) ** 2 - (new - y) ** 2 for _, old, new, y in pair) for pair in groups.values()
    ]
    improvement = fmean(changes)
    radius = 1.96 * stdev(changes) / math.sqrt(len(groups))
    stats = {}
    for column, key in ((1, f"v{version - 1}"), (2, f"v{version}")):
        scores = [(row[column], row[3]) for row in rows]
        correct = sum((p >= 0.5) == y for p, y in scores)
        stats[key] = dict(
            brier=fmean((p - y) ** 2 for p, y in scores),
            correct=correct,
            accuracy=correct / len(scores),
            outliers=sum(abs(p - y) >= 0.75 for p, y in scores),
        )
        if version == 3:
            bins = calibration(scores)
            stats[key]["mean_absolute_calibration_gap"] = sum(
                abs(b["n"] * b["mean"] - b["met"]) for b in bins if b["n"]
            ) / len(scores)
            stats[key]["ordering"] = ordering(groups, column)
            if include_bins:
                stats[key]["bins"] = bins
    return dict(
        cases=len(rows),
        groups=len(groups),
        brier_improvement=improvement,
        paired_group_95=[improvement - radius, improvement + radius],
        **stats,
    )


def compare(version=2):
    previous = json.loads((ROOT / "docs/measurements/schedule-v2-mvp.json").read_bytes())["model"]
    if checksum(previous) != V2:
        raise ValueError("Unrecognised model")
    if version == 2:
        old = json.loads((ROOT / "docs/measurements/schedule-model.json").read_bytes())["model"]
        if checksum(old) != LEGACY:
            raise ValueError("Unrecognised predecessor")
        current, seeds, names = previous, TEST_SEEDS, learned.FEATURES[:-1]
    elif version == 3:
        old, current, seeds, names = previous, advice.model(), BUFFER_SEEDS, learned.FEATURES
        if set(seeds).intersection((*TEST_SEEDS, 11810901, 11810902, 11810903)):
            raise ValueError("Reused evaluation seed")
    else:
        raise ValueError("Unknown scheduling model")
    if learned.SEED in seeds or len(set(seeds)) != len(seeds):
        raise ValueError("Separate the training seed from every comparison cohort")
    # Preserve prior feature order and verify both columns and outcomes before
    # reusing historical coefficients. No fit against the comparison cohorts.
    def cohort(seed):
        return [(g, d, x[: len(names)], y) for g, d, x, y in learned._scenarios(seed)]

    rows = cohort(learned.SEED)
    if checksum([(g, d, x[:-1], y) for g, d, x, y in rows]) != old["data_sha256"]:
        raise ValueError("The original recipe no longer reproduces its pinned feature values")
    if checksum(rows) != current["data_sha256"]:
        raise ValueError("The active model uses a different dataset")
    prior = [old["coefficients"][f] for f in names[:-1]]
    latest = [current["coefficients"][f] for f in names]
    slices = defaultdict(list)
    fingerprints = {}
    for seed in seeds:
        cases = cohort(seed)
        if len(cases) != 2 * learned.GROUPS:
            raise ValueError("Incomplete synthetic cohort")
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
        method=(
            "All rows of three new deterministic synthetic cohorts. No refit. Scores at or above 0.5 count as met only for descriptive accuracy. Approximate paired 95% interval over group mean Brier differences (v1 minus v2)."
            if version == 2
            else "Twelve fixed synthetic cohorts, all paired alternatives, no refit. Descriptive accuracy "
            "uses 0.5. Approximate 95% interval over group mean Brier differences (v2 minus v3). "
            "Calibration uses ten equal-width bins weighted by count. Ordering compares raw scores "
            "only within pairs with different outcomes. Both versions use the same simulated labels."
        ),
        case_digests=fingerprints,
        results={key: summary(items, version, not key.isdigit()) for key, items in slices.items()},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", type=int, choices=(2, 3), default=2)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    result = compare(args.version)
    args.out = args.out or ROOT / f"artifacts/schedule-v{args.version}-mvp.json"
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps({"measured_utc": datetime.now(UTC).isoformat(), **result}, indent=2) + "\n", "utf8"
    )
    print(json.dumps(result["results"]["all"], indent=2))
