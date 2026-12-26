"""Branch thresholds apply independently to each implemented calculation package."""

import json
from pathlib import Path

MODULES = ("fusion", "picture", "simulation", "options", "batches")


def report(root: Path, coverage: dict) -> dict[str, str]:
    statuses = {}
    failures = []
    by_name = {Path(name).resolve(): v["summary"] for name, v in coverage["files"].items()}
    for name in MODULES:
        sources = [
            p.resolve() for p in (root / name).rglob("*.py") if p.name != "__init__.py" or p.stat().st_size
        ]
        # The authorised-source algorithm lives next to its isolated journal.
        # Exercise projection remains independently gated in the picture package.
        if name == "fusion" and (algorithm := root / "information" / "fusion.py").is_file():
            sources.append(algorithm.resolve())
        if not sources:
            statuses[name] = "not implemented"
            continue
        if missing := [p.name for p in sources if p not in by_name]:
            failures.append(f"{name} missing coverage for {missing}")
            continue
        entries = [by_name[p] for p in sources]
        branches = sum(entry["num_branches"] for entry in entries)
        hit = sum(entry["covered_branches"] for entry in entries)
        if not branches:
            statuses[name] = "no branch points"
            continue
        statuses[name] = f"{hit}/{branches} branches ({100 * hit / branches:.1f}%)"
        if hit * 10 < branches * 9:
            failures.append(f"{name} below 90%: {statuses[name]}")
    if failures:
        raise ValueError("\n".join(failures))
    return statuses


if __name__ == "__main__":
    print(report(Path(__file__).parent / "dt", json.loads(Path("coverage.json").read_text(encoding="utf8"))))
