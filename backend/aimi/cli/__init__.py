"""Command dispatch without importing the application in the feed process."""

import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["build-package"]:
        from .packages import build

        return build(argv[1:])
    if argv[:1] == ["rebuild-projections"]:
        from aimi.dt.picture.rebuild import main as rebuild

        return rebuild(argv[1:])
    if argv[:2] == ["demo", "reset"]:
        from .packages import reset

        return reset(argv[2:])
    if argv and argv[0] == "seed":
        from .seed import main as command

        return command(argv[1:])
    if argv and argv[0] == "create-admin":
        from .create_admin import main as command

        return command(argv[1:])
    if argv and argv[0] == "backup":
        from .backup import main as command

        return command(argv[1:])
    if argv and argv[0] == "migrate":
        from .migrate import main as command

        return command(argv[1:])
    from ..core.archives.files import ArchiveError
    from .demo import start, stop
    from .preflight import inventory

    parser = argparse.ArgumentParser(
        prog="aimi",
        description="Offline synthetic demonstration. Additional commands: backup, migrate, seed, create-admin.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo")
    demo.add_argument("action", choices=["start", "stop"])
    demo.add_argument("--port", type=int, default=8765)
    demo.add_argument("--timeout", type=float, default=90)
    pre = commands.add_parser("preflight")
    pre.add_argument(
        "--probe-browser", action="store_true", help="Probe local Chrome for WebGL 2 acceleration."
    )
    for subparser in [demo, pre]:
        subparser.add_argument(
            "--home", type=Path, default=Path(os.environ.get("AIMI_HOME", Path.home() / ".aimi"))
        )
        subparser.add_argument(
            "--web", type=Path, default=Path(__file__).resolve().parents[3] / "frontend/dist/aimi/browser"
        )
    args = parser.parse_args(argv)
    home = args.home.resolve()
    web = args.web.resolve()
    try:
        if args.command == "preflight":
            from .webgl import probe

            gpu = probe() if args.probe_browser else {}
            result = inventory(home, web, gpu.get("accelerated"))
            print(json.dumps({**result, "graphics": gpu}, indent=2))
            return int(bool(result["runtime_errors"] or result["review_holds"]))
        if args.action == "stop":
            stop(home)
            print("Offline stack stopped. Data retained.")
        else:
            if not 1024 <= args.port <= 65535 or not 1 <= args.timeout <= 600:
                parser.error("Choose port 1024–65535 and timeout 1–600 seconds.")
            print(start(home, web, args.port, args.timeout) + "/login")
    except sqlite3.Error:
        print(
            "The database could not be opened or verified. Preserve the original and check the last verified archive.",
            file=sys.stderr,
        )
        return 1
    except (OSError, RuntimeError, ValueError, ArchiveError) as exc:
        print(f"Startup or shutdown failed: {exc}", file=sys.stderr)
        return 1
    return 0
