"""Write helpers. Always call inside a guarded transaction after authorization."""

import base64
import hashlib
import hmac
import json
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from . import Problem


def utc_iso(ms: int) -> str:
    return (
        datetime.fromtimestamp(ms / 1000, timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def encode_cursor(scope: str, generation: str, last: str, secret: bytes) -> str:
    payload = json.dumps([scope, generation, last], separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(hmac.digest(secret, payload, "sha256") + payload).decode().rstrip("=")


def decode_cursor(value: str | None, scope: str, generation: str, secret: bytes) -> str:
    if value is None:
        return ""
    try:
        blob = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
        payload = blob[32:]
        if not hmac.compare_digest(blob[:32], hmac.digest(secret, payload, "sha256")):
            raise ValueError
        s, g, last = json.loads(payload)
        if s != scope or g != generation or not isinstance(last, str):
            raise ValueError
        return last
    except ValueError, TypeError, UnicodeError:
        raise Problem(
            422,
            "VALIDATION_FAILED",
            "Refresh this list.",
            errors=[{"field": "cursor", "message": "Cursor is invalid for this exercise or generation."}],
        ) from None


def match_version(header: str | None, current: int) -> None:
    if not header:
        raise Problem(
            422,
            "VALIDATION_FAILED",
            "A version is required.",
            errors=[{"field": "If-Match", "message": "Refresh the item before editing it."}],
        )
    if header != f'"{current}"':
        raise Problem(
            409,
            "VERSION_CONFLICT",
            "The resource changed. Review the current version.",
            current_version=current,
            errors=[{"field": "version", "message": f"Refresh to version {current}."}],
        )


@dataclass(frozen=True)
class Operation:
    actor: str
    method: str
    route: str
    key: str
    scope: str = ":global:"
    generation: str = ":global:"


def once(
    db: sqlite3.Connection,
    operation: Operation,
    payload: dict[str, Any],
    now: int,
    perform: Callable[[], tuple[int, dict]],
    *,
    generation_receipt: bool = False,
) -> tuple[int, dict]:
    """Cache the returned status and JSON in the business transaction, after a fresh grant check."""
    return once_with_digest(
        db, operation, payload, now, lambda _: perform(), generation_receipt=generation_receipt
    )


def once_with_digest(
    db: sqlite3.Connection,
    operation: Operation,
    payload: dict[str, Any],
    now: int,
    perform: Callable[[str], tuple[int, dict]],
    *,
    generation_receipt: bool = False,
) -> tuple[int, dict]:
    """Give an audited mutation the exact server-computed request hash used for replay."""
    if not db.in_transaction:
        raise RuntimeError("Retry records must share the write transaction")
    if not operation.key.strip() or len(operation.key) > 128:
        raise Problem(422, "VALIDATION_FAILED", "A non-empty Idempotency-Key is required.")
    signature = hashlib.sha256(
        json.dumps(payload, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()
    ).hexdigest()
    key = (
        operation.actor,
        operation.method,
        operation.route,
        operation.scope,
        operation.generation,
        operation.key,
    )
    selector = "user_id=? AND method=? AND route=? AND scope_key=? AND generation_key=? AND key=?"
    row = db.execute(
        "SELECT request_hash,response_status,response_json,created_at FROM core_idempotency WHERE "
        + selector,
        key,
    ).fetchone()
    # A receipt can be submitted through reports as well as feed endpoints. Store
    # its retention class with the server-generated digest, never in the client key.
    durable = row is not None and row[0].startswith("feed:")
    if row and (durable or generation_receipt or row[3] > now - 86400000):
        if row[0].removeprefix("feed:") != signature:
            raise Problem(409, "IDEMPOTENCY_MISMATCH", "This key was used for different content.")
        if generation_receipt and not durable:
            db.execute(
                "UPDATE core_idempotency SET request_hash=? WHERE " + selector,
                ("feed:" + signature, *key),
            )
        return row[1], json.loads(row[2])
    if row:
        db.execute("DELETE FROM core_idempotency WHERE " + selector, key)
    status, body = perform(signature)
    if generation_receipt:
        signature = "feed:" + signature
    db.execute(
        """INSERT INTO core_idempotency(user_id,method,route,scope_key,generation_key,key,
      request_hash,response_status,response_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)""",
        (*key, signature, status, json.dumps(body, allow_nan=False), now),
    )
    return status, body
