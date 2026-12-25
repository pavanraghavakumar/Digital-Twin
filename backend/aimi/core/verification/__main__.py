"""Validate a review packet without granting sign-off."""

import argparse
from pathlib import Path

from . import blockers, read_round


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    try:
        errors = blockers(read_round(args.report))
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    for error in errors:
        print(error)
    if errors:
        raise SystemExit(1)
    print("Recorded checks are consistent. Release approval remains with the designated reviewers.")


if __name__ == "__main__":
    main()
