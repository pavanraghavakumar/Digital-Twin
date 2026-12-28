"""One local and CI driver. Run with the locked backend interpreter."""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BE = ROOT / "backend"
FE = ROOT / "frontend"
PY = sys.executable
NPM = shutil.which("npm.cmd" if os.name == "nt" else "npm") or "npm"


def run(cwd, *args, extra_env=None):
    print(f"[{cwd.name}] {' '.join(map(str, args))}", flush=True)
    code = subprocess.run(
        args,
        cwd=cwd,
        env={
            **os.environ,
            "NG_CLI_ANALYTICS": "false",
            "PYTHONUTF8": "1",
            "npm_config_offline": "true",
            **(extra_env or {}),
        },
    ).returncode
    if code:
        raise SystemExit(code)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument(
        "stage",
        nargs="?",
        choices=["all", "backend", "frontend", "smoke", "contracts", "packages"],
        default="all",
    )
    stage = cli.parse_args().stage
    if stage in ("all", "backend"):
        run(BE, PY, "-m", "ruff", "check", ".", "../tools")
        run(BE, PY, "-m", "aimi.boundaries")
        run(BE, PY, "-m", "pytest", "-q", "--cov=aimi", "--cov-branch", "--cov-report=json:coverage.json")
        run(BE, PY, "-m", "aimi.quality")
    if stage in ("all", "contracts", "backend"):
        run(BE, PY, "-m", "aimi.contract", "--check")
    if stage in ("all", "contracts", "frontend"):
        run(FE, NPM, "run", "check:api")
    if stage in ("all", "packages"):
        run(ROOT, PY, "tools/assets.py", "check")
        run(ROOT, PY, "tools/scene_inventory.py")
        run(ROOT, PY, "tools/verify_wave45.py")
        run(ROOT, PY, "tools/verify_product.py")
        run(ROOT, PY, "tools/validate.py")
        run(ROOT, PY, "tools/rehearse.py")
    if stage in ("all", "frontend"):
        for target in ("lint", "test", "build"):
            run(FE, NPM, "run", target)
    if stage in ("all", "smoke"):
        run(FE, NPM, "run", "e2e", extra_env={"AIMI_E2E_REGISTER": "0", "AIMI_E2E_RETRY": "0"})
        if not os.environ.get("AIMI_BASE_URL"):
            # A fresh server keeps the thousand added records out of the ten-record rehearsal.
            run(
                FE,
                NPM,
                "run",
                "e2e",
                "--",
                "e2e/register.spec.ts",
                extra_env={"AIMI_E2E_REGISTER": "1", "AIMI_E2E_RETRY": "0"},
            )
            run(
                FE,
                NPM,
                "run",
                "e2e",
                "--",
                "e2e/analysis-retry.spec.ts",
                extra_env={"AIMI_E2E_REGISTER": "0", "AIMI_E2E_RETRY": "1"},
            )
            run(
                FE,
                NPM,
                "run",
                "e2e",
                "--",
                "e2e/collection.spec.ts",
                "e2e/collection-accessibility.spec.ts",
                "e2e/training-review.spec.ts",
                extra_env={"AIMI_E2E_REGISTER": "0", "AIMI_E2E_RETRY": "0", "AIMI_E2E_COLLECTION": "1"},
            )
        # Keep the authenticated race separate from the public shell and any operator home.
        chrome = Path("C:/Program Files/Google/Chrome/Application/chrome.exe")
        channel = os.getenv("AIMI_BROWSER") or ("chrome" if chrome.is_file() else "chromium")
        run(ROOT, PY, "tools/session_smoke.py", "--channel", channel)
