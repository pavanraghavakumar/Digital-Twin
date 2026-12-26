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


def _scene_assets(frontend: Path) -> set[str]:
    # The preview URL is constructed at runtime. Read the catalogue as data rather
    # than executing app code or relying on a list of files already in dist.
    catalogue = frontend / "src/app/dt/encounters/battles.ts"
    if not catalogue.is_file() or catalogue.is_symlink():
        raise ValueError("Missing local scene catalogue: battles.ts")
    array = re.search(
        r"\bexport\s+const\s+battles\b[^=]*=\s*\[(.*?)\]\s*;",
        catalogue.read_text(encoding="utf8"),
        re.DOTALL,
    )
    ids = re.findall(r"""\bid\s*:\s*['"]([a-z0-9_-]+)['"]""", array[1]) if array else []
    if len(ids) != 24 or len(set(ids)) != len(ids):
        raise ValueError("Expected 24 unique scene IDs in battles.ts")
    # world.ts builds these filenames from the selected lighting and surface.
    return {
        "coastal-twin.png",
        "combat-aerial.jpg",
        "combat-elevation.bin",
        "exercise-terrain.webp",
        "battles/credits.txt",
        "battles/industrial_sunset_02_puresky_1k.hdr",
        "battles/kloofendal_48d_partly_cloudy_puresky_1k.hdr",
        *(f"battles/{key}.webp" for key in ids),
        *(
            f"battles/{surface}_{channel}_1k.jpg"
            for surface in ("aerial_grass_rock", "aerial_rocks_02")
            for channel in ("diff", "nor_gl")
        ),
    }


def _asset_files(root: Path) -> dict[str, Path]:
    # Match exact public URL spelling even on a case-insensitive build machine.
    files = {}
    if not root.is_dir() or root.is_symlink() or root.is_junction():
        raise ValueError(f"Expected a local asset directory: {root}")
    for path in root.rglob("*"):
        if path.is_symlink() or path.is_junction():
            raise ValueError(f"Linked asset not allowed: {path.relative_to(root)}")
        if path.is_file():
            files[path.relative_to(root).as_posix()] = path
    return files


def _valid_scene_file(path: Path, data: bytes) -> bool:
    # Reject placeholders and wrong file types even when Angular copies them verbatim.
    match path.suffix:
        case ".webp":
            return (
                data.startswith(b"RIFF")
                and data[8:12] == b"WEBP"
                and int.from_bytes(data[4:8], "little") + 8 == len(data)
            )
        case ".png":
            return data.startswith(b"\x89PNG\r\n\x1a\n") and data[-8:-4] == b"IEND"
        case ".jpg":
            # The aerial image includes metadata after the end-of-image marker.
            return data.startswith(b"\xff\xd8") and b"\xff\xd9" in data
        case ".hdr":
            return data.startswith((b"#?RADIANCE", b"#?RGBE")) and b"FORMAT=" in data[:1024]
        case ".bin":
            return len(data) == 161 * 161  # One unsigned byte per terrain sample.
        case ".txt":
            return b"Poly Haven" in data and b"CC0" in data
        case _:
            return False


def check_public_assets(frontend: Path, web: Path) -> None:
    """Validate checkout → build before comparing the build to the running service."""
    required = _scene_assets(frontend)
    source = _asset_files(frontend / "public")
    if missing := required - source.keys():
        raise ValueError("Missing public scene assets: " + ", ".join(sorted(missing)))
    built = _asset_files(web)
    if missing := source.keys() - built.keys():
        raise ValueError("Missing built public assets: " + ", ".join(sorted(missing)))
    for name, path in source.items():
        data = path.read_bytes()
        if name in required and not _valid_scene_file(path, data):
            raise ValueError(f"Invalid public scene asset: {name}")
        if built[name].read_bytes() != data:
            raise ValueError(f"Built public asset mismatch for {name}. Rebuild the Angular application.")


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
    check_public_assets(ROOT / "frontend", web)
    contract = json.loads((ROOT / "contracts/openapi.json").read_bytes())
    with httpx.Client(base_url=f"http://127.0.0.1:{args.port}", timeout=30, trust_env=False) as client:
        print(json.dumps(compare(client, web, contract), indent=2))


if __name__ == "__main__":
    main()
