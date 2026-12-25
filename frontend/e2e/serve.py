"""Launch only the local test API with a fresh disposable real SQLite store."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def main():
    from aimi.app import create_app
    from aimi.core.db import initialize
    from aimi.dt.fixture.repository import seed

    if not (ROOT / "frontend/dist/aimi/browser/index.html").is_file():
        raise RuntimeError("Build the Angular bundle with npm run build before running Playwright.")
    with TemporaryDirectory(prefix="aimi-e2e-") as work:
        path = Path(work) / "test.db"
        initialize(path).close()
        seed(path)
        uvicorn.run(create_app(path), host="127.0.0.1", port=18873, log_level="warning")


if __name__ == "__main__":
    main()
