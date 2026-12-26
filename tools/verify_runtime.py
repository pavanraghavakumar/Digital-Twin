"""Check the actual loopback stack against this checkout without using an operator session."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from aimi.cli.preflight import check_web  # noqa: E402
from aimi.core.db import REVISION  # noqa: E402


def compare(client, web, contract):
    if error := check_web(web):
        raise ValueError(error)
    health = client.get("/api/v1/health").raise_for_status().json()
    if (health["database"], health["schema"], health["worker"]) != ("ok", REVISION, "running"):
        raise ValueError("Database, schema or worker is not ready. Check local service status.")
    actual = client.get("/api/v1/openapi.json").raise_for_status().json()
    if actual != contract:
        missing = len(contract["paths"].keys() - actual["paths"].keys())
        raise ValueError(
            f"API differs from this checkout ({missing} missing routes). Restart the local stack."
        )
    expected = (web / "index.html").read_text(encoding="utf8")
    for route in ("/", "/login", "/dt/exercises", "/admin/settings"):
        response = client.get(route).raise_for_status()
        html = re.sub(r' (?:ngCspNonce|nonce)="[^"]+"', "", response.text)
        if html.splitlines() != expected.splitlines():
            raise ValueError(f"Wrong application entry on {route}. Check the --web directory.")
    catalog = {}
    for asset in sorted(web.rglob("*")):
        if asset.is_symlink() or asset.is_junction():
            raise ValueError("Web bundle must not contain linked assets")
        if not asset.is_file() or asset == web / "index.html":
            continue
        name = asset.relative_to(web).as_posix()
        response = client.get("/" + quote(name)).raise_for_status()
        if response.content != asset.read_bytes():
            raise ValueError(f"Served asset mismatch for {name}")
        catalog[name] = hashlib.sha256(response.content).hexdigest()
    return dict(
        schema=health["schema"],
        worker=health["worker"],
        feed=health["feed"],
        routes=len(contract["paths"]),
        assets=len(catalog),
        entry_sha256=hashlib.sha256(expected.encode()).hexdigest(),
        assets_sha256=hashlib.sha256(json.dumps(catalog, sort_keys=True).encode()).hexdigest(),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Choose the registered local port (1024–65535)")
    web = ROOT / "frontend/dist/aimi/browser"
    contract = json.loads((ROOT / "contracts/openapi.json").read_bytes())
    with httpx.Client(base_url=f"http://127.0.0.1:{args.port}", timeout=30, trust_env=False) as client:
        print(json.dumps(compare(client, web, contract), indent=2))


if __name__ == "__main__":
    main()
