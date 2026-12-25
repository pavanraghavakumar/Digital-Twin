"""Only the application may admit a migration target after its storage checks."""

from alembic import context

connection = context.config.attributes.get("connection")
if connection is None or not connection.in_transaction():
    raise RuntimeError("Use aimi.core.db.initialize(path) for a new local database")
context.configure(connection=connection, transactional_ddl=True)
with context.begin_transaction():
    context.run_migrations()
