"""Session checks use UTC milliseconds, never the exercise clock."""

import hmac
import secrets
import sqlite3
from collections import OrderedDict
from threading import Lock

from fastapi import Request

from aimi.core.http import Problem, digest
from aimi.core.http.operations import utc_iso
from aimi.core.permissions import SERVICE_ID

IDLE_MS = 60 * 60 * 1000
ABSOLUTE_MS = 12 * IDLE_MS
BOOT_SECONDS = 120
LOCK_MS = 60_000
SESSION = "aimi_session"
BOOT = "aimi_prelogin"


class Challenges:
    """One API process. A restart invalidates all unconsumed challenges."""

    def __init__(self):
        self._tokens = OrderedDict()
        self._unknown = OrderedDict()
        self._lock = Lock()

    def issue(self, request: Request) -> tuple[str, str]:
        cookie, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        now = request.app.state.now()
        with self._lock:
            self._tokens.pop(digest(request.cookies.get(BOOT, "")), None)
            while self._tokens and (len(self._tokens) >= 1024 or next(iter(self._tokens.values()))[0] <= now):
                self._tokens.popitem(last=False)
            self._tokens[digest(cookie)] = (now + BOOT_SECONDS * 1000, digest(csrf))
        return cookie, csrf

    def consume(self, request: Request) -> None:
        supplied = digest(request.headers.get("X-CSRF-Token", ""))
        with self._lock:
            pair = self._tokens.pop(digest(request.cookies.get(BOOT, "")), None)
            valid = pair and secrets.compare_digest(pair[1], supplied)
            if not valid:
                # A token presented in the wrong cookie context cannot subsequently be reused.
                owner = next(
                    (
                        key
                        for key, (_, csrf) in self._tokens.items()
                        if secrets.compare_digest(csrf, supplied)
                    ),
                    None,
                )
                self._tokens.pop(owner, None)
        if not valid or pair[0] <= request.app.state.now():
            raise Problem(403, "CSRF_FAILED", "Refresh sign-in and try again.")

    def discard(self, request: Request) -> None:
        """A malformed request can be rejected before the login dependency runs."""
        with self._lock:
            self._tokens.pop(digest(request.cookies.get(BOOT, "")), None)

    def unknown_failure(self, username: str, now: int) -> int:
        # Mirror lockout for unknown names without persisting user input or growing without bound.
        key = digest(username.casefold())
        with self._lock:
            count, until = self._unknown.pop(key, (0, 0))
            count, until = next_failure(count, until, now)
            if len(self._unknown) >= 1024:
                self._unknown.popitem(last=False)
            self._unknown[key] = (count, until)
            return until


def next_failure(count: int, until: int, now: int) -> tuple[int, int]:
    if until > now:
        return count, until
    count = 1 if until else count + 1
    return count, now + LOCK_MS if count >= 5 else 0


def csrf_for(token: str) -> str:
    # Re-derive for /me after a reload, without keeping plaintext or rotating other tabs' tokens.
    return hmac.digest(token.encode(), b"aimi/session-csrf/v1", "sha256").hex()


def launched_service(request: Request) -> bool:
    launch = request.app.state.feed_token
    header = request.headers.get("Authorization", "")
    return bool(launch and secrets.compare_digest(header.encode(), ("Bearer " + launch).encode()))


def session(db: sqlite3.Connection, request: Request, *, first_use=False, touch=True) -> sqlite3.Row:
    now = request.app.state.now()
    key = digest(request.cookies.get(SESSION, ""))
    row = db.execute(
        """SELECT s.*,u.username,u.display_name,u.must_change_password,u.version,u.locked_until_at
           FROM core_session s JOIN core_user u ON s.user_id=u.id
           WHERE s.token_hash=? AND s.revoked_at IS NULL AND u.status='active'""",
        (key,),
    ).fetchone()
    if not row or not request.cookies.get(SESSION):
        raise Problem(401, "SESSION_EXPIRED", "Sign in to continue.")
    locked = (row["locked_until_at"] or 0) > now
    if (
        locked
        or row["expires_at"] <= now
        or row["last_seen_at"] <= now - IDLE_MS
        or row["created_at"] <= now - ABSOLUTE_MS
    ):
        # The caller's transaction will roll back. Persist expiry with the rejection.
        # Recheck deadlines after concurrent refreshes. A lock observed by this session
        # ends it even if the account unlocks before the rejection is recorded.
        def expire(connection):
            connection.execute(
                """UPDATE core_session SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL
                   AND (? OR expires_at<=? OR last_seen_at<=? OR created_at<=?)""",
                (now, key, locked, now, now - IDLE_MS, now - ABSOLUTE_MS),
            )

        request.state.on_rejection = expire
        raise Problem(401, "SESSION_EXPIRED", "Sign in to continue.")
    request.state.user_id = row["user_id"]
    if row["user_id"] == SERVICE_ID and not launched_service(request):
        raise Problem(403, "PERMISSION_DENIED", "Invalid feed identity.")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        supplied = request.headers.get("X-CSRF-Token")
        if not supplied or not secrets.compare_digest(digest(supplied), row["csrf_hash"]):
            raise Problem(403, "CSRF_FAILED", "Refresh this session and try again.")
    if row["must_change_password"] and not first_use:
        raise Problem(403, "PASSWORD_CHANGE_REQUIRED", "Change your password to continue.")
    if touch:
        updated = db.execute(
            """UPDATE core_session SET last_seen_at=max(last_seen_at,?)
               WHERE token_hash=? AND revoked_at IS NULL AND expires_at>? AND last_seen_at>?
               RETURNING last_seen_at""",
            (now, key, now, now - IDLE_MS),
        ).fetchone()
        if not updated:
            raise Problem(401, "SESSION_EXPIRED", "Sign in to continue.")
        request.state.idle_expires_at = utc_iso(min(updated[0] + IDLE_MS, row["expires_at"]))
    return row
