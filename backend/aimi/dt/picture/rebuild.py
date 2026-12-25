"""Read-only comparison against independently replayed immutable reports."""

import argparse
import os
from contextlib import closing
from pathlib import Path

from aimi.core.db import initialize

from .projection import check_projections


def main(argv=None):
    parser = argparse.ArgumentParser(prog="aimi rebuild-projections")
    parser.add_argument("--check", action="store_true", required=True)
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("AIMI_HOME", Path.home() / ".aimi")))
    parser.add_argument("--generation")
    args = parser.parse_args(argv)
    path = args.home / "aimi.sqlite"
    if not path.is_file():
        parser.error("Choose an initialized store.")
    with closing(initialize(path)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        generations = [
            r[0]
            for r in db.execute(
                "SELECT id FROM dt_exercise WHERE ? IS NULL OR id=?", (args.generation, args.generation)
            )
        ]
        if not generations:
            parser.error("No matching exercise generation.")
        errors = [(g, item) for g in generations for item in check_projections(db, g)]
    for key, item in errors:
        print(key, item)
    print(f"Checked {len(generations)} generations. Differences: {len(errors)}.")
    return int(bool(errors))
