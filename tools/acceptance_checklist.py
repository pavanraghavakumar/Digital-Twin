"""Produce a portable, offline working copy of every open delivery check."""

import argparse
import json
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "docs/measurements/issues.json"
VIEW = Path(__file__).with_name("acceptance_checklist.html")


def render(index=INDEX):
    records = json.loads(index.read_bytes())
    tasks = [t for t in records if t["state"] == "OPEN" and t["number"] != 107]
    if len({t["number"] for t in tasks}) != len(tasks) or any(not t["criteria"] for t in tasks):
        raise ValueError("Invalid delivery checklist")
    tasks.sort(key=lambda t: (t["step"], t["number"]))
    # Keep the portable draft bound to the exact issue revisions and wording.
    payload = json.dumps(tasks, separators=(",", ":"), sort_keys=True)
    return (
        VIEW.read_text("utf8")
        .replace("__REVISION__", sha256(payload.encode()).hexdigest())
        .replace("__ISSUES__", payload.replace("<", r"\u003c"))
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "artifacts/mvp-acceptance.html")
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(render(), encoding="utf8")
    print(args.out)
