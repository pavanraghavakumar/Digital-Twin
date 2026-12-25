"""Measure the isolated, locally served prototype. No application data or external assets."""

import argparse
import gzip
import json
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from math import ceil
from pathlib import Path
from statistics import median
from threading import Thread
from time import perf_counter

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PROTOTYPE = ROOT / "fixtures/prototypes"
THREE = ROOT / "frontend/node_modules/three/build"
FILES = {
    p.name: p
    for p in (
        PROTOTYPE / "index.html",
        PROTOTYPE / "scene.mjs",
        PROTOTYPE / "trial.css",
        THREE / "three.module.js",
        THREE / "three.core.js",
    )
}
LIMITS = {
    "Low": (250000, 180, 1024, 256, 8, 6),
    "Medium": (600000, 350, 2048, 512, 16, 12),
    "High": (1200000, 600, 4096, 1024, 32, 24),
}


def checks(row):
    tris, calls, edge, mib, people, vehicles = LIMITS[row["level"]]
    return {
        "triangles": row["triangles"] <= tris,
        "draw_calls": row["draw_calls"] <= calls,
        "texture_edge": row["max_texture_edge"] <= edge,
        "estimated_bytes": row["buffer_bytes"] + row["target_bytes"] <= mib * 2**20,
        "movers": row["people"] <= people and row["other_movers"] <= vehicles,
        "family_sizes": row["family_triangles"]["person"] <= 18000
        and max(row["family_triangles"][key] for key in ("building", "tracked", "ship", "aircraft")) <= 45000,
    }


def measure(channel="chrome", frames=120, output=ROOT / "artifacts/graphics"):
    from aimi.core.prototypes import inspect_package

    if type(frames) is not int or frames < 2:
        raise ValueError("A frame distribution requires at least two frames.")
    register = inspect_package(PROTOTYPE)
    output.mkdir(parents=True, exist_ok=True)
    payload = {name: path.read_bytes() for name, path in FILES.items()}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            name = self.path[1:] or "index.html"
            if name not in payload:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header(
                "Content-Type",
                {"index.html": "text/html; charset=utf-8", "trial.css": "text/css"}.get(
                    name, "text/javascript"
                ),
            )
            self.send_header(
                "Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'"
            )
            self.send_header("Content-Length", str(len(payload[name])))
            self.end_headers()
            self.wfile.write(payload[name])

        def log_message(self, *args):
            pass

    results = {
        "name": register["version"],
        "files": {k: sha256(v).hexdigest() for k, v in payload.items()},
        "first_view_bytes": sum(map(len, payload.values())),
        "gzip_bytes": sum(len(gzip.compress(v, mtime=0)) for v in payload.values()),
        "presets": [],
    }
    bad = []
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as httpd, sync_playwright() as pw:
        Thread(target=httpd.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{httpd.server_port}/"
        with pw.chromium.launch(channel=channel, args=["--disable-background-networking"]) as browser:
            results["browser"] = browser.version
            page = browser.new_page(viewport={"width": 1280, "height": 850}, reduced_motion="reduce")

            def check_route(route):
                if route.request.url.startswith(url):
                    route.continue_()
                else:
                    bad.append("External request")
                    route.abort()

            page.route("**/*", check_route)
            page.on("pageerror", lambda exc: bad.append(str(exc)))
            start = perf_counter()
            page.goto(url)
            try:
                page.wait_for_function("typeof window.trial === 'function'", timeout=30000)
            except Exception as exc:
                raise RuntimeError(f"WebGL trial did not start. {bad}") from exc
            results["cold_load_ms"] = round((perf_counter() - start) * 1000, 2)
            results["renderer"] = (
                page.evaluate("""() => {const gl=document.querySelector('canvas').getContext('webgl2');
               const ext=gl.getExtension('WEBGL_debug_renderer_info');
               return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);}""")
            )
            for level in LIMITS:
                row = page.evaluate("([level,n]) => window.trial(level,n)", [level, frames])
                values = sorted(row.pop("samples"))
                (output / (level + ".json")).write_text(json.dumps(values), encoding="utf8")
                row.update(
                    frames=len(values),
                    p50_ms=round(median(values), 2),
                    p95_ms=round(values[ceil(len(values) * 0.95) - 1], 2),
                    max_ms=round(max(values), 2),
                )
                row["checks"] = checks(row)
                results["presets"].append(row)
                print(level, row["triangles"], row["p95_ms"], row["checks"], flush=True)
                if level == "Medium":
                    page.locator("#seek").evaluate("(s)=>{s.value=7;s.dispatchEvent(new Event('input'));}")
                    page.screenshot(path=output / "trial.png")
                    page.locator("summary").click()
                    assert page.locator("#list tr").count() == 59
                    before = page.locator("#list").inner_text()
                    page.locator("#reset").click()
                    page.locator("#seek").evaluate("(s)=>{s.value=7;s.dispatchEvent(new Event('input'));}")
                    assert page.locator("#list").inner_text() == before
                    page.locator("summary").click()
        httpd.shutdown()
    if bad:
        raise RuntimeError(bad)
    (output / "results.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf8")
    if not all(all(row["checks"].values()) for row in results["presets"]):
        raise SystemExit("Budget exceeded. Keep report, reduce detail and repeat.")
    return results


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--frames", type=int, default=120)
    args.add_argument("--channel", default="chrome")
    run = args.parse_args()
    measure(run.channel, run.frames)
