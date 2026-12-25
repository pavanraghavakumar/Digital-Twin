"""Provision the local synthetic demonstration exactly once."""

import argparse
import os
import sqlite3
from pathlib import Path

from aimi.core.admin.provision import seed


def main(argv: list[str] | None = None):
    parser = argparse.ArgumentParser(prog="aimi seed")
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("AIMI_HOME", Path.home() / ".aimi")))
    parser.add_argument(
        "--scope", action="append", default=[], help="Existing logical exercise ID. Repeat for each exercise."
    )
    args = parser.parse_args(argv)
    try:
        changed = seed(args.home, scope_ids=tuple(args.scope))
    except OSError, sqlite3.Error, ValueError, RuntimeError:
        parser.error(
            "Could not provision identities. Check the store, account names, scopes and protected files."
        )
    print(
        "Provisioned local identities. Change human passwords before rehearsal."
        if changed
        else "Already provisioned. Accounts and grants unchanged."
    )
    return 0
