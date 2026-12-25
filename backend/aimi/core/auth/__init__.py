"""Local credentials and transaction-bound session management."""

import secrets
import sqlite3
from threading import BoundedSemaphore

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError

# Bound local Argon2 memory pressure even when several browsers sign in together.
_workers = BoundedSemaphore(2)
_hasher = PasswordHasher(type=Type.ID)


def hash_password(password: str) -> str:
    if not 10 <= len(password) <= 256:
        raise ValueError("Use 10 to 256 characters.")
    with _workers:
        return _hasher.hash(password)


# An unknown, disabled or legacy identity still costs one full verification.
_dummy = hash_password(secrets.token_urlsafe(32))


def verify_password(encoded: str | None, password: str) -> bool:
    usable = bool(encoded and encoded.startswith("$argon2id$"))
    with _workers:
        try:
            return _hasher.verify(encoded if usable else _dummy, password) and usable
        except VerificationError, InvalidHashError:
            return False


def revoke_sessions(db: sqlite3.Connection, user_id: str, now: int) -> int:
    if not db.in_transaction:
        raise ValueError("Revocation must share the account transaction.")
    return db.execute(
        "UPDATE core_session SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", (now, user_id)
    ).rowcount
