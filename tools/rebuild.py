"""Run two cache-only installs in clean trees and compare runtime and web artifacts."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NPM = shutil.which("npm.cmd" if os.name == "nt" else "npm") or "npm"
SKIP = shutil.ignore_patterns(
    ".git",
    "node_modules",
    ".venv",
    "__pycache__",
    ".angular",
    "dist",
    "artifacts",
    ".pytest_cache",
    ".ruff_cache",
    ".hypothesis",
    ".coverage",
    "coverage",
    "test-results",
    "playwright-report",
    "*.sqlite*",
    "*.log",
    "*.tmp",
)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(work, *args):
    print(f"[{work.name}]", *args, flush=True)
    return subprocess.run(
        args,
        cwd=work,
        check=True,
        env={**os.environ, "UV_OFFLINE": "1", "NG_CLI_ANALYTICS": "false", "npm_config_offline": "true"},
    )


def trial(root):
    start = time.perf_counter()
    be = root / "backend"
    fe = root / "frontend"
    py = be / (".venv/Scripts/python.exe" if os.name == "nt" else ".venv/bin/python")
    run(be, "uv", "sync", "--locked", "--offline")
    run(fe, NPM, "ci", "--offline", "--no-audit", "--no-fund")
    run(be, py, "-m", "aimi.contract", "--check")
    run(fe, NPM, "run", "check:api")
    run(fe, NPM, "run", "generate")
    run(fe, NPM, "run", "check:api")
    run(fe, NPM, "run", "build")
    run(be, py, "-m", "pytest", "-q", "tests/test_http.py", "tests/test_launcher.py")
    bundle = fe / "dist/aimi/browser"
    assert (bundle / "index.html").is_file()
    dep = json.loads(
        subprocess.check_output(["uv", "pip", "list", "--format", "json", "--python", str(py)], cwd=be)
    )
    return {
        "seconds": round(time.perf_counter() - start, 1),
        "python": {x["name"]: x["version"] for x in dep},
        "npm_lock": digest(fe / "package-lock.json"),
        "uv_lock": digest(be / "uv.lock"),
        "openapi": digest(root / "contracts/openapi.json"),
        "types": digest(fe / "src/app/core/openapi.ts"),
        "bundle": {
            p.relative_to(bundle).as_posix(): digest(p) for p in sorted(bundle.rglob("*")) if p.is_file()
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/rebuild.json")
    args = parser.parse_args()
    args.output.parent.mkdir(exist_ok=True, parents=True)
    results = []
    with tempfile.TemporaryDirectory(prefix="aimi-clean-") as folder:
        snapshot = Path(folder) / "source"
        for part in ["contracts", "backend", "frontend", "fixtures", "tools"]:
            shutil.copytree(ROOT / part, snapshot / part, ignore=SKIP)
        for n in (1, 2):
            work = Path(folder) / str(n)
            shutil.copytree(snapshot, work)
            results.append(trial(work))
            args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf8")
        diff = [k for k in results[0] if k != "seconds" and results[0][k] != results[1][k]]
        if diff:
            raise SystemExit("Different clean build output: " + ", ".join(diff))
        print("Two matching offline builds and API smoke runs.", flush=True)
