"""SQLite admission, transactional guards and scoped repositories."""

from .connection import (
    EXPECTED_COUNTS,
    REVISION,
    StorageError,
    check_pragmas,
    connect,
    initialize,
    schema_counts,
    verify,
)
from .transaction import (
    AccessScope,
    Conflict,
    Head,
    Lease,
    audit,
    create_exercise,
    immediate,
    receipt_history,
    record_receipt,
    resolve,
    write,
)

__all__ = [
    "EXPECTED_COUNTS",
    "REVISION",
    "StorageError",
    "check_pragmas",
    "connect",
    "initialize",
    "schema_counts",
    "verify",
    "AccessScope",
    "Conflict",
    "Head",
    "Lease",
    "audit",
    "create_exercise",
    "immediate",
    "receipt_history",
    "record_receipt",
    "resolve",
    "write",
]
