"""Exercise every actual GLB with the locked Three.js loader in an isolated browser."""

import argparse
import json
import sys
from hashlib import sha256
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from aimi.core.assets.validation import validate_package

ROOT = Path(__file__).resolve().parents[1]

BASE = "http://127.0.0.1/"
THREE = ROOT / "frontend/node_modules/three"
DOCUMENT = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Model trial</title>
<link rel="icon" href="data:,"><style>
body{background:#102938;color:#eff8fb;font:15px system-ui;margin:22px}
header{display:flex;justify-content:space-between;color:#ffcf7a;font-weight:bold}
h1{margin:10px 0 16px;font-size:23px}
main{display:grid;grid-template-columns:repeat(4,310px);gap:12px}
figure{margin:0;background:#183b50}figcaption{padding:8px 12px;font-size:13px}
</style><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>
<script type="module" src="/trial.mjs"></script></head><body>
<header><span>SYNTHETIC DATA · DEMONSTRATION</span><span>SYNTHETIC DATA · FICTIONAL SCENARIO</span></header>
<h1>Asset trial · 1.0.0 · inspection, medium, distance and proxy</h1>
<main></main></body></html>"""


def trial(output, channel):
    output.mkdir(exist_ok=True, parents=True)
    files = {name: (THREE / "build" / name).read_bytes() for name in ("three.module.js", "three.core.js")}
    for path in ("loaders/GLTFLoader.js", "utils/BufferGeometryUtils.js", "utils/SkeletonUtils.js"):
        files[path] = (THREE / "examples/jsm" / path).read_bytes()
    files["trial.mjs"] = (ROOT / "docs/assets/trial.mjs").read_bytes()
    files[""] = DOCUMENT.encode()
    catalogue = []
    manifests = {}
    for domain in ("land", "air", "harbour"):
        path = ROOT / "fixtures/assets" / domain
        package = validate_package(path)
        manifests[domain] = sha256((path / "manifest.json").read_bytes()).hexdigest()
        for model in package.families.values():
            catalogue.append(dict(domain=domain, **model.model_dump(mode="json")))
            for item in model.levels.values():
                files[f"{domain}/{item.path}"] = (path / item.path).read_bytes()
    errors = []

    def serve(route):
        url = route.request.url
        key = url.removeprefix(BASE)
        if not url.startswith(BASE) or key not in files:
            errors.append("Unlisted request " + url)
            return route.abort()
        mime = (
            "text/html" if not key else ("model/gltf-binary" if key.endswith(".glb") else "text/javascript")
        )
        route.fulfill(
            body=files[key], content_type=mime + "; charset=utf-8" if mime.startswith("text/") else mime
        )

    with (
        sync_playwright() as pw,
        pw.chromium.launch(channel=channel, args=["--disable-background-networking"]) as browser,
    ):
        page = browser.new_page(viewport={"width": 1320, "height": 1300}, service_workers="block")
        page.route("**/*", serve)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(BASE)
        try:
            page.wait_for_function("typeof window.review === 'function'", timeout=10000)
            result = page.evaluate("models=>window.review(models)", catalogue)
        except Exception as exc:
            raise RuntimeError(f"Local render failed. {errors}") from exc
        if errors:
            raise RuntimeError(str(errors))
        page.screenshot(path=output / "trial.png", full_page=True)
        result.update(
            data_origin="synthetic",
            browser=browser.version,
            screenshot_sha256=sha256((output / "trial.png").read_bytes()).hexdigest(),
            manifests=manifests,
            external_requests=0,
            review="automated only",
            source_sha256={k: sha256(v).hexdigest() for k, v in files.items() if k},
        )
        (output / "trial.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf8", newline="\n")
        print(f"Rendered {len(result['rows'])} local variants on {result['gpu']} to {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/assets")
    parser.add_argument("--channel", default="chrome")
    options = parser.parse_args()
    trial(options.output, options.channel)
