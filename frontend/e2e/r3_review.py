"""Run the receipt-specific review case without adding migration fixtures to a live database."""

import argparse
import json
import socket
import subprocess
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/tests")]


def main():
    from test_r3_evidence import prepare_receipt_history
    from test_wave3 import Demo

    from aimi.app import DEFAULT_WEB, create_app

    parser = argparse.ArgumentParser()
    parser.add_argument("--web", type=Path, default=DEFAULT_WEB)
    parser.add_argument("--screens", type=Path)
    args = parser.parse_args()
    if not (args.web / "index.html").is_file():
        parser.error("Build the production client before this rehearsal.")
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="dt-r3-") as folder, socket.socket() as listener:
        path = Path(folder) / "aimi.sqlite"
        with ExitStack() as stack:
            demo = Demo(stack, path)
            fast, lean = prepare_receipt_history(demo)
        listener.bind(("127.0.0.1", 0))
        config = uvicorn.Config(
            create_app(path, args.web.resolve()), log_level="warning", timeout_graceful_shutdown=5
        )
        server = uvicorn.Server(config)
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 30
            while not server.started:
                if not thread.is_alive() or time.monotonic() >= deadline:
                    raise RuntimeError("R3 test API failed to start.")
                time.sleep(0.1)
            settings = dict(
                url=f"http://127.0.0.1:{listener.getsockname()[1]}",
                secret=demo.people["reviewer"],
                planner=demo.people["demo-planner"],
                generation=demo.north["generation"],
                exercise=demo.north["id"],
                fast=[fast[0]["id"], fast[1]],
                lean=[lean[0]["id"], lean[1]],
                screens=str(args.screens.resolve()) if args.screens else None,
            )
            subprocess.run(
                ["node", str(Path(__file__).with_name("r3-review.mjs"))],
                input=json.dumps(settings).encode(),
                timeout=240,
                check=True,
            )
        finally:
            server.should_exit = True
            thread.join(timeout=30)


if __name__ == "__main__":
    main()
