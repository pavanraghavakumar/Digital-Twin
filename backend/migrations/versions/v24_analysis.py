"""Add immutable statistical and model evidence to fresh and verified v2.4 stores."""

from alembic import op

from aimi.core.db.connection import analysis_ddl

revision = "v24_analysis"
down_revision = "v24_initial"


def upgrade() -> None:
    conn = op.get_bind()
    for statement in analysis_ddl():
        conn.exec_driver_sql(statement)


def downgrade() -> None:
    raise RuntimeError("Restore a verified prior archive instead of discarding evidence")
