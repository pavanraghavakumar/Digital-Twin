"""Exercise the actual offline renderer using a browser and only in-memory application resources."""

import argparse
import json
import shutil
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ENTRY = """
import { YardRenderer } from './src/app/dt/geography/renderer';
import { SceneIndex } from './src/app/dt/geography/playback';
import { withinBudget } from './src/app/dt/geography/quality';
let scene, renderer, index;
const canvas=document.querySelector('canvas');
const caption=document.querySelector('#caption');
const open = (data,preset) => {
  scene=data; index=new SceneIndex(scene);
  renderer?.dispose();
  renderer=new YardRenderer(canvas,(key)=>{window.picked=key},()=>{window.lost=true});
  renderer.preset(preset);
};
const show = ({time,key,command,distant=false}) => {
  const frame = index.sample(time,'scripted','GY');
  const selected = frame.find(v=>v.actor.actor_key===key);
  caption.textContent=key+' · '+time+' s · '+selected.caption;
  const render=()=>renderer.render(frame,distant?null:key,time,true);
  if(command) { render();renderer.command(command); }
  const metrics=render();
  if(!withinBudget(metrics)||metrics.calls===0||metrics.triangles===0) throw Error(JSON.stringify(metrics));
  return {metrics, pose:selected.pose, caption:selected.caption};
};
window.yard={open,show,close:()=>renderer?.dispose()};
window.info=()=>{
  const gl=canvas.getContext('webgl2');
  const ext=gl.getExtension('WEBGL_debug_renderer_info');
  return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
};
"""
HTML = """<!doctype html><html lang="en"><meta charset="utf-8">
<style>body{margin:0;color:white;background:#122737;font:16px/2.5 system-ui}
div{padding:0 20px}canvas{display:block;width:100vw;height:600px}</style>
<div>SYNTHETIC DATA · DEMONSTRATION &nbsp; / &nbsp; FICTIONAL SCENARIO &nbsp; / &nbsp; GLASS YARD · SCRIPTED</div>
<canvas></canvas><div id="caption"></div><script src="/bundle.js"></script></html>"""


def bundle():
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Install the repository's locked frontend runtime first")
    script = """const {buildSync}=require('esbuild');
    process.stdout.write(buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),
    loader:'ts',resolveDir:process.cwd()},bundle:true,platform:'browser',format:'iife',
    write:false}).outputFiles[0].contents)"""
    return subprocess.run(
        [node, "-e", script], input=ENTRY.encode(), cwd=ROOT / "frontend", check=True, capture_output=True
    ).stdout


def trial(out):
    out.mkdir(parents=True, exist_ok=True)
    scene = json.loads((ROOT / "fixtures/EX-YARD-01/scene.json").read_bytes())
    payload = bundle()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome")
        page = browser.new_page(viewport={"width": 1152, "height": 680})
        failures = []
        page.on("pageerror", lambda err: failures.append(str(err)))

        def serve(route):
            if route.request.url == "http://127.0.0.1/":
                route.fulfill(body=HTML, content_type="text/html")
            elif route.request.url == "http://127.0.0.1/bundle.js":
                route.fulfill(body=payload, content_type="text/javascript")
            else:
                failures.append(route.request.url)
                route.abort()

        page.route("**/*", serve)
        page.goto("http://127.0.0.1/")
        telemetry = page.context.new_cdp_session(page)
        telemetry.send("Performance.enable")
        memory = []
        results = []
        # Warm both render paths before comparing three like-for-like Medium reloads.
        # Keep cold samples in the report as well as the settled baseline.
        presets = ("Low", "Medium", "Low", "Medium", "Medium", "Medium", "Medium")
        for cycle, preset in enumerate(presets):
            page.evaluate("([s,p])=>yard.open(s,p)", [scene, preset])
            first = None
            for t in (0, 15, 25, 35, 45, 55, 65, 90, 25):
                view = page.evaluate("row=>yard.show(row)", {"time": t, "key": "GY-TNK-01", "command": "fit"})
                if t == 25:
                    if first:
                        assert first["pose"] == view["pose"] and first["caption"] == view["caption"]
                    first = view
                results.append(dict(cycle=cycle, time=t, **view))
            page.evaluate(
                "()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))"
            )
            telemetry.send("HeapProfiler.collectGarbage")
            counts = telemetry.send("Performance.getMetrics")["metrics"]
            memory.append(
                {
                    m["name"]: int(m["value"])
                    for m in counts
                    if m["name"] in ("JSHeapUsedSize", "JSEventListeners", "Nodes")
                }
            )
            if cycle in (0, 1):
                page.screenshot(path=out / f"overview-{preset}.png")
        assert results[0]["metrics"]["resourceBytes"] == results[18]["metrics"]["resourceBytes"]
        assert results[9]["metrics"]["resourceBytes"] == results[27]["metrics"]["resourceBytes"]
        assert memory[-1]["JSEventListeners"] == memory[0]["JSEventListeners"], memory
        assert memory[-1]["JSHeapUsedSize"] <= memory[-4]["JSHeapUsedSize"] * 1.10, memory
        families = {}
        for actor in scene["actors"]:
            if actor["model_key"] not in families:
                families[actor["model_key"]] = actor["actor_key"]
        (out / "inventory").mkdir(exist_ok=True)
        for family, key in families.items():
            for command in ("focus", "fit"):
                page.evaluate(
                    "row=>yard.show(row)",
                    {"time": 40, "key": key, "command": command, "distant": command == "fit"},
                )
                page.screenshot(path=out / "inventory" / f"{family}-{command}.png")
        for key, t, command in (
            ("GY-MEC-01", 40, "focus"),
            ("GY-TNK-01", 28, "focus"),
            ("GY-FRK-01", 32, "focus"),
            ("GY-MED-01", 45, "focus"),
            ("GY-HQ-01", 55, "interior"),
        ):
            page.evaluate("row=>yard.show(row)", {"time": t, "key": key, "command": command})
            page.screenshot(path=out / f"{key}.png")
        page.evaluate("row=>yard.show(row)", {"time": 40, "key": "GY-GEN-01", "command": "fit"})
        # The locator is the same orthographic 150 x 100 metre grid shown to the user.
        page.mouse.click(1152 - 12 - 156 + 105 * 156 / 150, 40 + 600 - 12 - 62 * 104 / 100)
        picked = page.evaluate("window.picked")
        assert picked == "GY-GEN-01", picked
        assert not failures, failures
        report = {
            "browser": browser.version,
            "graphics": page.evaluate("info()"),
            "cycles": len(presets),
            "presets": presets,
            "baseline_cycle": 3,
            "settled": memory,
            "families": len(families),
            "minimap_pick": picked,
            "frames": results,
        }
        page.evaluate("yard.close()")
        browser.close()
    (out / "trial.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    summary = {k: v for k, v in report.items() if k != "frames"}
    for p in ("Low", "Medium"):
        group = [r["metrics"] for r in results if r["metrics"]["preset"] == p]
        summary[p] = {
            k: max(m[k] for m in group)
            for k in ("triangles", "calls", "resourceBytes", "people", "vehicles", "proxy")
        }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "artifacts/yard")
    trial(parser.parse_args().out)
