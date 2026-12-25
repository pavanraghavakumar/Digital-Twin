"""Create a separate global administrator. Never accept a password on the command line."""

import argparse
import os
import sqlite3
from pathlib import Path

from aimi.core.admin.provision import create_admin


def main(argv: list[str] | None = None):
    parser = argparse.ArgumentParser(prog="aimi create-admin")
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("AIMI_HOME", Path.home() / ".aimi")))
    parser.add_argument("--username", required=True)
    parser.add_argument("--display-name")
    args = parser.parse_args(argv)
    try:
        create_admin(
            args.home, args.username, args.display_name if args.display_name is not None else args.username
        )
    except OSError, sqlite3.Error, ValueError, RuntimeError:
        parser.error("Could not create the administrator. Check the account name and protected files.")
    print("Administrator created. Change the initial password at first sign-in.")
    return 0
