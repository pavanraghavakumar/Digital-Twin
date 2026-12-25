"""Stable OpenAPI export. No server, credentials, assets or database required."""

import argparse
import json
from pathlib import Path

from aimi.app import ROOT, create_app


def export(include_archives=True):
    app = create_app(Path("unused.sqlite"), include_archives=include_archives)
    spec = app.openapi()
    return json.dumps(spec, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def verify(expected: str, actual: str):
    if expected != actual:
        raise SystemExit(
            "OpenAPI drift: inspect operation and field changes, then regenerate both contracts."
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    filename = ROOT / "contracts" / "openapi.json"
    actual = export()
    if args.check:
        verify(filename.read_text(encoding="utf8"), actual)
    else:
        filename.parent.mkdir(exist_ok=True)
        filename.write_text(actual, encoding="utf8", newline="\n")
