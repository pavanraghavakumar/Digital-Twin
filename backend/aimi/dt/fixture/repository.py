import json
from contextlib import closing
from pathlib import Path

from sqlalchemy import column, create_engine, func, select, table
from sqlalchemy.pool import NullPool

from aimi.core.db import connect, immediate
from aimi.core.http import Problem

from .schemas import Fixture

PREFIX = "probe.staff."
PUBLIC_KEYS = tuple(f"{PREFIX}{i:03}" for i in range(1, 52))
settings = table("core_setting", column("key"), column("value_json"), column("version"))


def seed(path: Path) -> None:
    # This namespace is confined to public synthetic contract examples.
    with closing(connect(path)) as db:
        immediate(
            db,
            lambda c: c.executemany(
                "INSERT OR IGNORE INTO core_setting(key,value_json,updated_at) VALUES(?,?,0)",
                [(key, json.dumps({1: 75, 2: 120}.get(i))) for i, key in enumerate(PUBLIC_KEYS, 1)],
            ),
        )


def to_fixture(row) -> Fixture:
    code = row[0].removeprefix(PREFIX)
    return Fixture(
        id=code,
        label=f"Contract example {code}",
        basis="scripted",
        staff_minutes=json.loads(row[1]),
        version=row[2],
    )


def page(path: Path, last: str, limit: int) -> tuple[list[Fixture], int]:
    engine = create_engine("sqlite://", creator=lambda: connect(path), poolclass=NullPool)
    with engine.connect() as db:
        db.exec_driver_sql("BEGIN")
        # Never expose other settings, including similarly named keys or case variants.
        scope = settings.c.key.in_(PUBLIC_KEYS)
        total = db.scalar(select(func.count()).select_from(settings).where(scope))
        rows = db.execute(
            select(settings)
            .where(scope, settings.c.key > PREFIX + last)
            .order_by(settings.c.key)
            .limit(limit + 1)
        )
        return [to_fixture(row) for row in rows], total


def get(db, code: str) -> Fixture:
    if PREFIX + code not in PUBLIC_KEYS:
        raise Problem(404, "NOT_FOUND", "The requested item is unavailable.")
    row = db.execute(
        "SELECT key,value_json,version FROM core_setting WHERE key=?", (PREFIX + code,)
    ).fetchone()
    if row is None:
        raise Problem(404, "NOT_FOUND", "The requested item is unavailable.")
    return to_fixture(row)
