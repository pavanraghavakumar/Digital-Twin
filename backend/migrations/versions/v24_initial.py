"""v2.4 baseline. Never apply the fresh script to a legacy store."""

from pathlib import Path
from sqlite3 import complete_statement

from alembic import op

revision = "v24_initial"
down_revision = None


def upgrade() -> None:
    conn = op.get_bind()
    if conn.exec_driver_sql(
        "SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name != 'alembic_version' LIMIT 1"
    ).first():
        raise RuntimeError("Refusing to install the fresh schema over an existing store")
    # Section 7.1 is applied at connection admission. Keep 7.3 and 7.4 inside
    # Alembic's transaction. sqlite3.executescript would commit before DDL.
    source = (Path(__file__).parents[1] / "v24_initial.sql").read_text(encoding="utf-8")
    ddl = source[source.index("CREATE TABLE core_user") :]
    statement = ""
    for line in ddl.splitlines(keepends=True):
        statement += line
        if complete_statement(statement):
            conn.exec_driver_sql(statement)
            statement = ""
    if statement.strip():
        raise RuntimeError("Incomplete migration statement")


def downgrade() -> None:
    raise RuntimeError("Restore the verified pre-upgrade snapshot instead of dropping evidence")
