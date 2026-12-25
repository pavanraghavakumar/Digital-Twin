"""Inspect the prototype manifest, pinned fixtures and local decoder inputs."""

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def validate():
    from aimi.core.prototypes import inspect_package
    from aimi.core.verification import pins, registry

    meta = inspect_package(ROOT / "fixtures/prototypes")
    library = ROOT / "frontend/node_modules/three"
    files = (
        "examples/jsm/loaders/GLTFLoader.js",
        "examples/jsm/loaders/KTX2Loader.js",
        "examples/jsm/loaders/DRACOLoader.js",
        "examples/jsm/libs/draco/gltf/draco_decoder.wasm",
        "examples/jsm/libs/basis/basis_transcoder.wasm",
        "LICENSE",
    )
    verified = {file: hashlib.sha256((library / file).read_bytes()).hexdigest() for file in files}
    spec = registry()
    print(
        json.dumps(
            {
                "prototype": meta["digest"],
                "families": len(meta["families"]),
                "pins": pins(),
                "checks": len(spec["criteria"]),
                "local_dependencies": verified,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    validate()
