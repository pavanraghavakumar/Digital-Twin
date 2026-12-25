"""One-time provisioning. Do not write secrets to the console, audit, logs or command line."""

import json
import os
import secrets
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import uuid4

from aimi.core.db import audit, immediate, initialize
from aimi.core.db.transaction import utc_ms
from aimi.core.permissions.migration import (
    ADMIN,
    AUDITOR,
    OWNER,
    PLANNER,
    REVIEWER,
    ROLES,
    SERVICE,
    SERVICE_ID,
    VIEWER,
    migrate,
)

DEMO_USERS = {
    ADMIN: "admin",
    AUDITOR: "auditor",
    PLANNER: "demo-planner",
    OWNER: "demo-owner",
    REVIEWER: "reviewer",
    VIEWER: "viewer",
    SERVICE: "ingest",
}
MARKER = "provision.demo.completed"


def _windows_file(path: Path) -> int:
    """Create a new file with a protected DACL for the caller's SID before writing any bytes."""
    import ctypes as ct
    import msvcrt
    from ctypes import wintypes as wt

    adv = ct.WinDLL("advapi32", use_last_error=True)
    kernel = ct.WinDLL("kernel32", use_last_error=True)
    # Windows 10+ offers a pseudo-handle for the current process token.
    token = wt.HANDLE(-4)
    size = wt.DWORD()
    adv.GetTokenInformation(token, 1, None, 0, ct.byref(size))
    info = ct.create_string_buffer(size.value)
    if not adv.GetTokenInformation(token, 1, info, size, ct.byref(size)):
        raise ct.WinError(ct.get_last_error())
    sid = wt.LPWSTR()
    if not adv.ConvertSidToStringSidW(ct.c_void_p.from_buffer(info), ct.byref(sid)):
        raise ct.WinError(ct.get_last_error())
    try:
        descriptor = ct.c_void_p()
        if not adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(
            f"D:P(A;;FA;;;{sid.value})", 1, ct.byref(descriptor), None
        ):
            raise ct.WinError(ct.get_last_error())
    finally:
        kernel.LocalFree(sid)

    class Attributes(ct.Structure):
        _fields_ = [("length", wt.DWORD), ("descriptor", ct.c_void_p), ("inherit", wt.BOOL)]

    attrs = Attributes(ct.sizeof(Attributes), descriptor, False)
    kernel.CreateFileW.restype = wt.HANDLE
    try:
        handle = kernel.CreateFileW(str(path), 0x40000000, 0, ct.byref(attrs), 1, 0x80, None)
        if handle == wt.HANDLE(-1).value:
            raise ct.WinError(ct.get_last_error())
        try:
            return msvcrt.open_osfhandle(handle, os.O_BINARY | os.O_WRONLY)
        except BaseException:
            kernel.CloseHandle(wt.HANDLE(handle))
            raise
    finally:
        kernel.LocalFree(descriptor)


@contextmanager
def _private_files(files: dict[Path, dict]):
    """Never replace an existing file, even if another setup process is running."""
    created = []
    try:
        for path, values in files.items():
            fd = (
                _windows_file(path)
                if os.name == "nt"
                else os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            )
            with os.fdopen(fd, "w", encoding="utf8") as output:
                created.append((path, os.fstat(output.fileno())))
                json.dump(values, output, indent=2)
                output.flush()
                os.fsync(output.fileno())
        yield
    except BaseException:
        for path, stat in created:
            try:
                if os.path.samestat(path.lstat(), stat):
                    path.unlink()
            except FileNotFoundError:
                pass
        raise


def _provision(home: Path, *, admin: tuple[str, str] | None = None, scope_ids: tuple[str, ...] = ()) -> bool:
    from aimi.core.auth import hash_password

    home = home.resolve()
    with closing(initialize(home / "aimi.sqlite")) as db:

        def already_seeded(c):
            return (
                c.execute("SELECT 1 FROM core_audit_event WHERE action=? LIMIT 1", (MARKER,)).fetchone()
                is not None
            )

        if not admin and already_seeded(db):
            return False
        accounts = {ADMIN: admin[0]} if admin else DEMO_USERS
        missing = set(scope_ids) - {r[0] for r in db.execute("SELECT id FROM dt_exercise_scope")}
        if missing:
            raise ValueError("Unknown setup scope.")
        for name in accounts.values():
            if db.execute("SELECT 1 FROM core_user WHERE username=?", (name,)).fetchone():
                raise ValueError("Account name is already in use. Existing account was preserved.")
        passwords = {name: secrets.token_urlsafe(24) for name in accounts.values()}
        hashes = {name: hash_password(password) for name, password in passwords.items()}
        if admin:
            files = {home / f"admin-{admin[0]}.json": passwords}
        else:
            service = accounts[SERVICE]
            files = {
                home / "credentials.json": {k: v for k, v in passwords.items() if k != service},
                home / "service-credentials.json": {"username": service, "password": passwords[service]},
            }
        op = str(uuid4())
        correlation = str(uuid4())

        def create(c):
            if not admin and already_seeded(c):
                raise ValueError("Another setup finished first.")
            migrate(c)
            stamp = utc_ms()
            scopes = tuple(dict.fromkeys(scope_ids)) or tuple(
                r[0] for r in c.execute("SELECT id FROM dt_exercise_scope ORDER BY id")
            )

            def record(action, kind, identity, detail, scope=None):
                state = (
                    c.execute(
                        """SELECT e.id,e.clock_xt FROM dt_exercise_scope s
                    JOIN dt_exercise e ON e.id=s.active_id WHERE s.id=?""",
                        (scope,),
                    ).fetchone()
                    if scope
                    else None
                )
                audit(
                    c,
                    action=action,
                    object_type=kind,
                    object_id=identity,
                    correlation_id=correlation,
                    operation_id=op,
                    scope_id=scope,
                    generation=state[0] if state else None,
                    exercise_xt=state[1] if state else None,
                    new=detail,
                    now=stamp,
                )
                c.execute(
                    "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES(?,?,?,?)",
                    (stamp, action, identity, state[0] if state else None),
                )

            for role, name in accounts.items():
                user_id = SERVICE_ID if role == SERVICE else str(uuid4())
                display = admin[1] if admin else ROLES[role][0]
                c.execute(
                    """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
                    VALUES(?,?,?,?,?,?)""",
                    (user_id, name, display, hashes[name], int(role != SERVICE), stamp),
                )
                record("user.created", "user", user_id, {"username": name, "display_name": display})
                for scope in scopes if ROLES[role][1] == "exercise" else (None,):
                    grant = str(uuid4())
                    c.execute(
                        """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
                        VALUES(?,?,?,?,?)""",
                        (grant, user_id, role, scope, stamp),
                    )
                    record(
                        "role.granted",
                        "role_assignment",
                        grant,
                        {"role_code": role, "user_id": user_id},
                        scope,
                    )
            if not admin:
                record(MARKER, "provision", "demo", {"identities": len(accounts)})

        with _private_files(files):
            immediate(db, create, correlation_id=correlation)
        return True


def seed(home: Path, *, scope_ids: tuple[str, ...] = ()) -> bool:
    return _provision(home, scope_ids=scope_ids)


def create_admin(home: Path, username: str, display_name: str) -> bool:
    from .schemas import UserIdentity

    identity = UserIdentity(username=username, display_name=display_name)
    return _provision(home, admin=(identity.username, identity.display_name))
