"""Build signed local media, verify offline installation and protect a stopped data home.

The verifier and trusted public key must arrive independently of the media.
Use a separate, encrypted key volume for each purpose. Never pass key bytes in argv.
"""

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from aimi.cli.demo import locked  # noqa: E402 - use the trusted checkout without installing the app
from aimi.core.archives.files import digest  # noqa: E402
from aimi.core.offline import files, material, private, protect, recover, regular  # noqa: E402

MANIFEST = "release.json"
SIGNATURE = "release.sig"
ARTIFACTS = ("backend/aimi", "backend/migrations", "fixtures", "frontend/dist/aimi/browser")
LOCKS = ("backend/uv.lock", "backend/pyproject.toml", "frontend/package-lock.json", "contracts/openapi.json")
LAUNCHER = """import os,sys
from pathlib import Path
base=Path(__file__).resolve().parent
paths=[str(base/'backend'),str(base/'lib')]
sys.path[:0]=paths
sys.dont_write_bytecode=True
os.environ.update(PYTHONPATH=os.pathsep.join(paths),PYTHONNOUSERSITE='1',PYTHONDONTWRITEBYTECODE='1',PYTHONSAFEPATH='1')
from aimi.cli import main
if __name__=='__main__':
    raise SystemExit(main())
"""


def identity():
    return dict(python=platform.python_version(), system=platform.system(), machine=platform.machine())


def inventory(root):
    return {
        f.relative_to(root).as_posix(): digest(f)
        for f in files(root)
        if f not in (root / MANIFEST, root / SIGNATURE)
    }


def sign(root, secret):
    key = Ed25519PrivateKey.from_private_bytes(material(secret, root))
    payload = json.dumps(
        dict(format=1, host=identity(), files=inventory(root)), sort_keys=True, separators=(",", ":")
    ).encode()
    private(root / MANIFEST, payload)
    private(root / SIGNATURE, key.sign(payload))


def verify(media, trust):
    if trust.resolve().is_relative_to(media.resolve()):
        raise ValueError("Supply a trusted public key separately.")
    for p in (trust, media / MANIFEST, media / SIGNATURE):
        regular(p)
    payload = (media / MANIFEST).read_bytes()
    try:
        Ed25519PublicKey.from_public_bytes(trust.read_bytes()).verify(
            (media / SIGNATURE).read_bytes(), payload
        )
    except InvalidSignature as exc:
        raise ValueError("Untrusted release signature.") from exc
    meta = json.loads(payload)
    if meta.get("format") != 1 or meta["host"] != identity() or meta["files"] != inventory(media):
        raise ValueError("Platform, release contents or checksums do not match.")
    return len(meta["files"])


def prepare(destination, secret, *, allow_download=False):
    if destination.exists():
        raise ValueError("Select a new media directory.")
    material(secret, destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        base = Path(tmp) / "release"
        base.mkdir()
        for key in ARTIFACTS:
            src = ROOT / key
            for f in files(src):
                relative = f.relative_to(ROOT)
                if "__pycache__" in relative.parts or f.suffix in (".pyc", ".pyo", ".map"):
                    continue
                path = base / relative
                path.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(f, path)
        for key in LOCKS:
            (base / key).parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(ROOT / key, base / key)
        if not (base / "frontend/dist/aimi/browser/index.html").is_file():
            raise ValueError("Build the production frontend first.")
        requirements = base / "dependencies.txt"
        subprocess.run(
            [
                "uv",
                "export",
                "--locked",
                "--offline",
                "--no-dev",
                "--no-emit-project",
                "-o",
                str(requirements),
            ],
            check=True,
            cwd=ROOT / "backend",
            stdout=subprocess.DEVNULL,
        )
        subprocess.run(
            [
                "uv",
                "pip",
                "install",
                "--python",
                sys.executable,
                "--require-hashes",
                "--link-mode",
                "copy",
                *([] if allow_download else ["--offline"]),
                "--target",
                str(base / "lib"),
                "-r",
                str(requirements),
            ],
            check=True,
            cwd=ROOT / "backend",
        )
        # Generated dependency launchers embed the preparation host. Use only the signed entry point.
        for name in ("Scripts", "bin"):
            directory = base / "lib" / name
            if directory.is_dir() and directory.resolve().is_relative_to(base.resolve()):
                shutil.rmtree(directory)
        (base / "launch.py").write_text(LAUNCHER, "utf8")
        sign(base, secret)
        base.rename(destination)


def install(media, destination, trust):
    if destination.exists() or destination.resolve().is_relative_to(media.resolve()):
        raise ValueError("Install into a new, separate folder.")
    verify(media, trust)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        target = Path(tmp) / "verified"
        shutil.copytree(media, target, symlinks=True)
        result = verify(target, trust)
        target.rename(destination)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    choices = parser.add_subparsers(dest="task", required=True)
    for name, args in {
        "signing-key": ["secret", "public"],
        "recovery-key": ["key"],
        "prepare": ["destination", "secret"],
        "verify": ["media", "public"],
        "install": ["media", "destination", "public"],
        "protect": ["home", "volume", "key"],
        "restore": ["volume", "destination", "key"],
    }.items():
        sub = choices.add_parser(name)
        for arg in args:
            sub.add_argument(arg, type=Path)
        if name == "prepare":
            sub.add_argument(
                "--allow-download",
                action="store_true",
                help="Use the registry on the preparation machine only",
            )
    args = parser.parse_args()
    if args.task == "signing-key":
        key = Ed25519PrivateKey.generate()
        private(args.secret, key.private_bytes_raw())
        private(args.public, key.public_key().public_bytes_raw())
    elif args.task == "recovery-key":
        private(args.key, os.urandom(32))
    elif args.task == "prepare":
        prepare(args.destination, args.secret, allow_download=args.allow_download)
    elif args.task == "verify":
        print(verify(args.media, args.public), "signed files verified")
    elif args.task == "install":
        print(install(args.media, args.destination, args.public), "signed files installed")
    elif args.task == "protect":
        if not args.home.is_dir():
            raise ValueError("Select a stopped installation.")
        with locked(args.home):
            print(protect(args.home, args.volume, args.key), "files protected")
    else:
        print(recover(args.volume, args.destination, args.key), "files verified and restored")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError) as exc:
        raise SystemExit(str(exc)) from None
