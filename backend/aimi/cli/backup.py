"""Interactive offline administrator backup. Passwords never appear in process arguments."""

import json
import sqlite3
from argparse import ArgumentParser
from contextlib import closing
from getpass import getpass
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from aimi.core.archives.files import ArchiveError
from aimi.core.archives.service import ArchiveStore
from aimi.core.db import StorageError, initialize


def main(argv: list[str] | None = None):
    parser = ArgumentParser(prog="aimi backup")
    parser.add_argument("--db", required=True, type=Path)
    parser.add_argument("--actor", required=True)
    parser.add_argument("--scope")
    args = parser.parse_args(argv)
    try:
        # A typo, old store or empty SQLite file must never trigger fresh setup or a WAL change.
        with closing(initialize(args.db, create=False)) as db:
            record = db.execute("SELECT password_hash FROM core_user WHERE id=?", (args.actor,)).fetchone()
            secret = getpass("Administrator password: ")
            try:
                if not record or not PasswordHasher().verify(record[0], secret):
                    parser.error("Administrator authentication failed.")
            except InvalidHashError, VerificationError:
                parser.error("Administrator authentication failed.")
            finally:
                del secret

        def reauthorize(db):
            # The prompt and online backup can both outlive a password rotation.
            if not db.execute(
                "SELECT 1 FROM core_user WHERE id=? AND password_hash=?", (args.actor, record[0])
            ).fetchone():
                raise ArchiveError("Administrator authentication failed.", 403, "PERMISSION_DENIED")

        result = ArchiveStore(args.db, args.actor, reauthorize=reauthorize).create(args.scope)
    except ArchiveError as exc:
        parser.error(str(exc))
    except StorageError, sqlite3.Error, OSError:
        parser.error("Check the v2.4 database, integrity and available backup storage.")
    print(json.dumps(result))
    return 0
