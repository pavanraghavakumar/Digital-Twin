"""Read expensive verification inputs before locking. Recheck the snapshot at commit."""

from pathlib import Path

from sqlalchemy import column, create_engine, select, table
from sqlalchemy.pool import NullPool

from aimi.core.db import connect

users = table(
    "core_user",
    *(column(name) for name in ("id", "username", "password_hash", "status", "version", "locked_until_at")),
)


def snapshot(path: Path, *, username: str | None = None, user_id: str | None = None):
    engine = create_engine("sqlite://", creator=lambda: connect(path), poolclass=NullPool)
    key = users.c.id == user_id if user_id is not None else users.c.username == username
    with engine.connect() as db:
        return db.execute(select(users).where(key)).mappings().one_or_none()
