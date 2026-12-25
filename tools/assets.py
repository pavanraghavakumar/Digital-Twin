"""Check the three asset fragments, sealed render evidence and minimum inventory diff."""

import argparse
import json
import sys
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from aimi.core.assets.inventory import inventory, verify_receipt
from aimi.core.assets.validation import AssetError

ROOT = Path(__file__).resolve().parents[1]

DOCS = ROOT / "docs/assets"


def run(action, receipt=None):
    trial = json.loads((DOCS / "trial.json").read_text(encoding="utf8"))
    # Newlines in local JavaScript files are normalized by Git on checkout.
    script = (DOCS / "trial.mjs").read_text(encoding="utf8").encode()
    if trial["source_sha256"]["trial.mjs"] != sha256(script).hexdigest():
        raise AssetError("The browser trial changed. Repeat the render check.")
    report = inventory(ROOT / "fixtures/assets", trial)
    report["trial_sha256"] = sha256((DOCS / "trial.json").read_bytes()).hexdigest()
    report["view_sha256"] = sha256((DOCS / "trial.png").read_bytes()).hexdigest()
    if report["view_sha256"] != trial["screenshot_sha256"]:
        raise AssetError("The screenshot does not match the checked browser run.")
    path = DOCS / "inventory-v1.json"
    text = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    signoff = verify_receipt(text.encode(), receipt.read_bytes()) if receipt else None
    if action == "report":
        path.write_text(text, encoding="utf8", newline="\n")
    elif not path.is_file() or path.read_text(encoding="utf8") != text:
        raise AssetError("Asset register is stale. Review changes and run tools/assets.py report.")
    print(
        json.dumps(
            dict(
                assets=report["summary"],
                register_sha256=sha256(text.encode()).hexdigest(),
                inventory_receipt=signoff.decision if signoff else "pending",
                approval=report["review"]["status"],
                release=report["review"]["release"],
            )
        )
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("action", choices=("check", "report"))
    cli.add_argument("--receipt", type=Path, help="Optional, separate human inventory review")
    try:
        options = cli.parse_args()
        run(options.action, options.receipt)
    except (AssetError, OSError, KeyError, ValueError) as exc:
        raise SystemExit(str(exc)) from exc
