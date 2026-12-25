"""Offline, no-clobber v2.3 rehearsal."""

import json
import sqlite3
from argparse import ArgumentParser
from pathlib import Path

from aimi.core.archives.files import ArchiveError
from aimi.core.recovery.legacy import migrate


def main(argv: list[str] | None = None):
    parser = ArgumentParser(prog="aimi migrate")
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--target", required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        result = migrate(args.source, args.target)
    except ArchiveError as exc:
        parser.error(str(exc))
    except (OSError, sqlite3.DatabaseError) as exc:
        parser.error(f"Unable to stage a consistent copy ({type(exc).__name__}). The source was preserved.")
    print(json.dumps(result, indent=2))
    return 0
