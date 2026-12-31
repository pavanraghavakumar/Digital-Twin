"""Run the native Firefox ESR checks on a disposable API and six test roles."""

import argparse
import hashlib
import os
import re
import secrets
import socket
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def check_build(web: Path, origin: str) -> None:
    expected = (web / "index.html").read_text(encoding="utf8")
    with httpx.Client(base_url=origin, trust_env=False, timeout=15) as client:
        served = client.get("/login").raise_for_status().text
        entry = re.sub(r' (?:ngCspNonce|nonce)="[^"]+"', "", served)
        if expected.splitlines() != entry.splitlines():
            raise RuntimeError("The login page differs from the selected production build.")
        match = re.search(r'<script src="(main-[\w-]+\.js)"', entry)
        if not match:
            raise RuntimeError("No production entry script in the login page.")
        script = match.group(1)
        bundle = client.get("/" + script).raise_for_status().content
        if bundle != (web / script).read_bytes():
            raise RuntimeError("The served entry script differs from the selected production build.")
        print("PASS served frontend", script, "SHA-256", hashlib.sha256(bundle).hexdigest(), flush=True)


def main():
    from serve import seed_access

    from aimi.app import DEFAULT_WEB, create_app
    from aimi.cli.server import loopback_config
    from aimi.core.db import initialize
    from aimi.dt.fixture.repository import seed
    from aimi.dt.packages import seed_examples

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", type=Path, default=DEFAULT_WEB)
    parser.add_argument("--screens", type=Path)
    args = parser.parse_args()
    if not (args.web / "index.html").is_file():
        parser.error("Build the production frontend first.")
    for key in ("FIREFOX_ESR", "GECKODRIVER"):
        if not Path(os.environ.get(key, "")).is_file():
            parser.error(f"Set {key} to a local executable.")
    # The supervised smoke test has separate account settings. Never forward
    # those credentials into a test database or use a supplied service URL.
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("AIMI_")}
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
        env["AIMI_ESR_SCREENS"] = str(args.screens.resolve())
    with TemporaryDirectory(prefix="dt-esr-") as folder, socket.socket() as listener:
        path = Path(folder) / "test.db"
        secret = secrets.token_urlsafe(32)
        seed_examples(path, include_lantern=True, include_training=True, include_collection=True)
        with closing(initialize(path)) as db:
            seed_access(db, secret)
        seed(path)
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        app = create_app(path, args.web.resolve())
        server = uvicorn.Server(loopback_config(app, port))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 30
            while not server.started:
                if not thread.is_alive() or time.monotonic() >= deadline:
                    raise RuntimeError("Firefox ESR test API did not start.")
                time.sleep(0.1)
            env.update(AIMI_BASE_URL=f"http://127.0.0.1:{port}", AIMI_ESR_FIXTURE_SECRET=secret)
            check_build(args.web, env["AIMI_BASE_URL"])
            subprocess.run(
                ["node", str(Path(__file__).with_name("firefox-esr.mjs"))],
                env=env,
                check=True,
                timeout=480,
            )
        finally:
            server.should_exit = True
            thread.join(timeout=30)
            if thread.is_alive():
                raise RuntimeError("Firefox ESR test API did not stop.")


if __name__ == "__main__":
    main()
