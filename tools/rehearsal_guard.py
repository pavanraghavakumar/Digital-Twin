"""Loopback-only Python socket checks for the disconnected software trial.

This is also signed as rehearsal/sitecustomize.py for the installed service
processes. Keep this file standard-library only. It is not a host firewall.
"""

import os
import socket
import sys
from pathlib import Path

LOOPBACK = ("127.0.0.1", "::1", b"127.0.0.1", b"::1")


def enable():
    proof = Path(os.environ["AIMI_REHEARSAL_PROOF"])
    if not proof.is_absolute() or not proof.is_dir() or proof.is_symlink() or proof.is_junction():
        raise RuntimeError("Missing private rehearsal evidence directory")
    kind = "verifier"
    if __name__ == "sitecustomize":
        kind = "launcher" if sys.flags.isolated and sys.flags.no_site else "service"
        # Do not let an incomplete release borrow libraries from the verifier,
        # the system site-packages or a user site in a service child.
        sys.path[:] = [
            p for p in sys.path if not {"site-packages", "dist-packages"}.intersection(Path(p).parts)
        ]
        base = Path(__file__).resolve().parent.parent
        if [Path(p).resolve() for p in sys.path[:3]] != [base / p for p in ("rehearsal", "backend", "lib")]:
            raise RuntimeError("Unexpected rehearsal import paths")

    probing = True

    def deny():
        if not probing:
            (proof / f"denied-{os.getpid()}").touch()
        raise PermissionError("Only numeric loopback endpoints are permitted in the rehearsal")

    def address(value):
        if not isinstance(value, tuple) or not value or value[0] not in LOOPBACK:
            deny()

    def audit(event, args):
        if event in ("socket.getaddrinfo", "socket.gethostbyname") and args[0] not in LOOPBACK:
            deny()
        elif event in ("socket.gethostbyaddr", "socket.getnameinfo"):
            deny()
        elif event in ("socket.connect", "socket.bind", "socket.sendto", "socket.sendmsg"):
            if event != "socket.sendmsg" or args[1] is not None:
                address(args[1])

    # CPython can resolve a hostname while parsing a socket address, before
    # raising its connect/bind audit event. Check the original argument first.
    class LocalSocket(socket.socket):
        def connect(self, target):
            address(target)
            return super().connect(target)

        def connect_ex(self, target):
            address(target)
            return super().connect_ex(target)

        def bind(self, target):
            address(target)
            return super().bind(target)

        def sendto(self, data, *args):
            address(args[-1])
            return super().sendto(data, *args)

        if hasattr(socket.socket, "sendmsg"):

            def sendmsg(self, buffers, ancdata=(), flags=0, target=None):
                if target is not None:
                    address(target)
                return super().sendmsg(buffers, ancdata, flags, target)

    sys.addaudithook(audit)
    socket.socket = LocalSocket
    # Synthetic audit events exercise both branches without making a DNS
    # query or sending packets, even if the hook were absent.
    for event, args in (
        ("socket.getaddrinfo", ("example.invalid", 443, 0, 0, 0)),
        ("socket.connect", (None, ("192.0.2.1", 443))),
    ):
        try:
            sys.audit(event, *args)
        except PermissionError:
            continue
        raise RuntimeError("Python socket check did not reject its control event")
    probing = False
    with (proof / f"ready-{os.getpid()}").open("x", encoding="ascii") as marker:
        marker.write(kind)


if __name__ == "sitecustomize":
    try:
        enable()
    except BaseException:
        # site.py normally reports and ignores errors. Never run the child
        # with a missing or partially initialized guard after an error.
        os._exit(78)
