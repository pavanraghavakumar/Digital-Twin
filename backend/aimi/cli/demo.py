"""Supervise only the process set created for this run. Never kill by port or name."""

import json
import math
import os
import re
import secrets
import socket
import subprocess
import sys
import time
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import uuid4

import httpx
import psutil

from .preflight import inventory

STATE = "processes.json"
MODULES = {"feed": "aimi.feed", "worker": "aimi.worker", "api": "aimi.cli.server"}


@contextmanager
def locked(home):
    home.mkdir(exist_ok=True, parents=True)
    with (home / "launcher.lock").open("a+b") as lock:
        try:
            lock.seek(0)
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise RuntimeError("Another start or stop is in progress.") from exc
        yield


def owned(info):
    try:
        p = psutil.Process(info["pid"])
        cmd = p.cmdline()
        if (
            p.create_time() != info["created"]
            or cmd[1:3] != ["-m", info["module"]]
            or cmd[-2:] != ["--stop-file", info["stop"]]
        ):
            return None
        return p if p.is_running() and p.status() != psutil.STATUS_ZOMBIE else None
    except psutil.NoSuchProcess:
        return None


def validate_state(home, state):
    error = RuntimeError("Invalid shutdown state. Inspect the local process registry.")
    if not isinstance(state, dict) or not set(state).issubset(MODULES):
        raise error
    run_ids = set()
    for component, info in state.items():
        if not isinstance(info, dict) or info.get("module") != MODULES[component]:
            raise error
        if (
            type(info.get("pid")) is not int
            or info["pid"] <= 0
            or info["pid"] > 2**32 - 1
            or type(info.get("created")) not in (int, float)
            or not 0 < info["created"] < 1e12
            or not math.isfinite(info["created"])
            or not isinstance(info.get("stop"), str)
            or "\x00" in info["stop"]
        ):
            raise error
        marker = Path(info.get("stop", ""))
        if (
            marker.parent != home
            or marker.is_symlink()
            or not re.fullmatch(f"stop-{component}-[0-9a-f]{{32}}", marker.name)
        ):
            raise error
        run_ids.add(marker.name[-32:])
    if len(run_ids) > 1:
        raise error


def shutdown(home, state):
    validate_state(home, state)
    processes = []
    markers = []
    for component in MODULES:
        if component not in state:
            continue
        info = state[component]
        marker = Path(info["stop"])
        markers.append(marker)
        p = owned(info)
        if p:
            processes.append(p)
            # Windows venv launchers can be shims. Track their children before requesting shutdown.
            try:
                processes.extend(p.children(recursive=True))
            except psutil.NoSuchProcess:
                pass
            marker.touch()
    _, alive = psutil.wait_procs(processes, timeout=12)
    for p in alive:
        try:
            if p.is_running():
                p.terminate()
        except psutil.NoSuchProcess:
            pass
    _, alive = psutil.wait_procs(alive, timeout=5)
    if alive:
        raise RuntimeError("A child did not stop. Inspect the local process registry.")
    for marker in markers:
        marker.unlink(missing_ok=True)
    (home / STATE).unlink(missing_ok=True)


def stop(home):
    with locked(home):
        registry = home / STATE
        if registry.exists():
            shutdown(home, json.loads(registry.read_text(encoding="utf8")))


def start(home: Path, web: Path, port: int, timeout: float):
    check = inventory(home, web)
    if check["runtime_errors"]:
        raise RuntimeError(" ".join(check["runtime_errors"]))
    for warning in check["review_holds"]:
        print("Presentation review pending:", warning, file=sys.stderr)
    with locked(home):
        registry = home / STATE
        if registry.exists():
            previous = json.loads(registry.read_text(encoding="utf8"))
            validate_state(home, previous)
            if any(owned(i) for i in previous.values()):
                raise RuntimeError("A stack is already running. Stop it before restarting.")
            shutdown(home, previous)
        with socket.socket() as test:
            try:
                test.bind(("127.0.0.1", port))
            except OSError as exc:
                raise RuntimeError(f"API port {port} is occupied. Choose another local port.") from exc
        from aimi.core.admin.provision import MARKER
        from aimi.core.db import REVISION, initialize
        from aimi.core.permissions import SERVICE_ID
        from aimi.core.recovery import recover_pending
        from aimi.dt.fixture.repository import seed
        from aimi.dt.packages import collect_orphans, seed_examples

        from .seed import seed as provision

        db = home / "aimi.sqlite"
        with closing(initialize(db)) as store:
            fresh = (
                store.execute("SELECT 1 FROM core_user WHERE id!='demo-package-installer' LIMIT 1").fetchone()
                is None
            )
            provisioned = store.execute(
                "SELECT 1 FROM core_audit_event WHERE action=? LIMIT 1", (MARKER,)
            ).fetchone()
            service_blocked = store.execute(
                "SELECT 1 FROM core_user WHERE id=? AND (status='disabled' OR locked_until_at>?)",
                (SERVICE_ID, time.time_ns() // 1_000_000),
            ).fetchone()
        recover_pending(db)
        collect_orphans(db)
        if fresh:
            seed_examples(db, include_lantern=True, include_training=True, include_collection=True)
            provision(home)
        credentials = home / "service-credentials.json"
        if not credentials.is_file() or credentials.is_symlink():
            if fresh or provisioned:
                raise RuntimeError(
                    "The protected service credential file is unavailable. Restore the matching private "
                    "file from your secure backup. Repeat setup cannot recover a service password."
                )
            raise RuntimeError("Missing service credentials. Run aimi seed for an unprovisioned store.")
        if provisioned:
            from .collection import extend_demo

            extend_demo(db)
        seed(db)
        run = uuid4().hex
        heartbeat = home / ("worker-" + run + ".json")
        token = secrets.token_urlsafe(32)
        state = {}
        children = {}

        def spawn(name, module, *args):
            marker = str(home / f"stop-{name}-{run}")
            env = {**os.environ, "PYTHONUTF8": "1"}
            if name != "worker":
                env["AIMI_FEED_TOKEN"] = token
            try:
                process = subprocess.Popen(
                    [sys.executable, "-m", module, *map(str, args), "--stop-file", marker],
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    start_new_session=os.name != "nt",
                )
                created = psutil.Process(process.pid).create_time()
            except (OSError, psutil.NoSuchProcess) as exc:
                raise RuntimeError(
                    f"{name} failed to start. Check the locked runtime and local execution permissions."
                ) from exc
            children[name] = process
            state[name] = {
                "pid": process.pid,
                "created": created,
                "module": module,
                "stop": marker,
            }
            temp = home / "processes.new"
            temp.write_text(json.dumps(state), encoding="utf8")
            temp.replace(registry)

        try:
            spawn(
                "api", "aimi.cli.server", "--db", db, "--port", port, "--web", web, "--heartbeat", heartbeat
            )
            spawn("worker", "aimi.worker", "--db", db, "--heartbeat", heartbeat)
            spawn("feed", "aimi.feed", "--port", port, "--credentials", credentials)
            until = time.monotonic() + timeout
            url = f"http://127.0.0.1:{port}"
            detail = "API not responding"
            with httpx.Client(trust_env=False, timeout=2) as client:
                while time.monotonic() < until:
                    for name, child in children.items():
                        if child.poll() is not None:
                            raise RuntimeError(
                                f"{name} failed to start (exit {child.returncode}). Check the locked runtime."
                            )
                    try:
                        probe = client.get(url + "/health").raise_for_status().json()
                        if (
                            probe["database"] == "ok"
                            and probe["schema"] == REVISION
                            and (probe["feed"] != "offline" or service_blocked)
                            and probe["worker"] == "running"
                        ):
                            if probe["feed"] == "offline":
                                print(
                                    "Feed sign-in is disabled or temporarily locked. Administration is available.",
                                    file=sys.stderr,
                                )
                            return url
                        detail = ", ".join(
                            k + "=" + str(probe[k]) for k in ("database", "schema", "worker", "feed")
                        )
                    except httpx.HTTPError:
                        pass
                    time.sleep(0.3)
            raise RuntimeError("Health deadline exceeded. " + detail)
        except BaseException:
            shutdown(home, state)
            raise
