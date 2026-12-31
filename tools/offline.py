"""Build signed local media, verify offline installation and protect a stopped data home.

The verifier and trusted public key must arrive independently of the media.
Use a separate, encrypted key volume for each purpose. Never pass key bytes in argv.
"""

import argparse
import json
import os
import platform
import re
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
from aimi.cli.preflight import check_web  # noqa: E402
from aimi.core.archives.files import ArchiveError, check_space, digest  # noqa: E402
from aimi.core.offline import files, material, private, protect, recover, regular  # noqa: E402

MANIFEST = "release.json"
SIGNATURE = "release.sig"
WEB = "frontend/dist/aimi/browser"
ARTIFACTS = ("backend/aimi", "backend/migrations", "fixtures", WEB)
LOCKS = ("backend/uv.lock", "backend/pyproject.toml", "frontend/package-lock.json", "contracts/openapi.json")
# The catalogue checks the evaluator digest on an installed offline release.
# Only its source belongs on the media. Reports, labels, protocols and keys do not.
REVIEW_SOURCE = "tools/evaluate_offline_models.py"
LAUNCHER = """import os,sys
from pathlib import Path
base=Path(__file__).resolve().parent
paths=[str(base/'backend'),str(base/'lib')]
rehearse=sys.argv[1:2]==['--rehearse-loopback']
if rehearse:
    del sys.argv[1]
    paths.insert(0,str(base/'rehearsal'))
sys.path[:0]=paths
sys.dont_write_bytecode=True
os.environ.update(PYTHONPATH=os.pathsep.join(paths),PYTHONNOUSERSITE='1',PYTHONDONTWRITEBYTECODE='1',PYTHONSAFEPATH='1')
if rehearse:
    import sitecustomize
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
    # Public metadata must remain readable by the separate installation account.
    private(root / MANIFEST, payload, owner_only=False)
    private(root / SIGNATURE, key.sign(payload), owner_only=False)


def _verified_release(media, trust):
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
    if not isinstance(meta, dict) or type(meta.get("format")) is not int or meta["format"] != 1:
        raise ValueError("Unsupported release manifest format.")
    if meta.get("host") != identity():
        raise ValueError("Platform or Python version does not match the signed release.")
    if meta.get("files") != inventory(media):
        raise ValueError("Release contents or checksums do not match.")
    return len(meta["files"]), payload


def verify(media, trust):
    count, _ = _verified_release(media, trust)
    return count


def check_browser_input(web):
    """Only sign a production build, never a mixed staging or operator directory."""
    if error := check_web(web):
        raise ValueError(error)
    for path in files(web):
        name = path.relative_to(web).as_posix()
        if name == "index.html" or path.suffix == ".map":
            continue
        if re.fullmatch(r"(?:(?:main|chunk|worker)-[\w-]+\.js|styles-[\w-]+\.css)", name):
            continue
        if re.fullmatch(r"decoders/(?:draco|basis)/[\w.-]+\.(?:js|wasm|md)", name):
            continue
        source = ROOT / "frontend/public" / name
        if not source.is_file() or digest(path) != digest(source):
            raise ValueError("Unexpected browser content. Use a clean production build.")


def prepare(destination, secret, *, allow_download=False, web=None):
    if destination.exists():
        raise ValueError("Select a new media directory.")
    sources = {key: ROOT / key for key in ARTIFACTS}
    if web is not None:
        sources[WEB] = web
    material(secret, destination, *sources.values())
    if any(destination.resolve().is_relative_to(src.resolve()) for src in sources.values()):
        raise ValueError("Keep the media directory separate from the release inputs.")
    check_browser_input(sources[WEB])
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        base = Path(tmp) / "release"
        base.mkdir()
        for key, src in sources.items():
            for f in files(src):
                relative = Path(key) / f.relative_to(src)
                if "__pycache__" in relative.parts or f.suffix in (".pyc", ".pyo", ".map"):
                    continue
                path = base / relative
                path.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(f, path)
        for key in (*LOCKS, REVIEW_SOURCE):
            (base / key).parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(ROOT / key, base / key)
        check_browser_input(base / WEB)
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
        # The isolated entry point imports this explicitly only during a drill.
        # Its Python service children then load the same signed startup hook.
        (base / "rehearsal").mkdir()
        shutil.copyfile(Path(__file__).with_name("rehearsal_guard.py"), base / "rehearsal/sitecustomize.py")
        sign(base, secret)
        base.rename(destination)


def install(media, destination, trust):
    if os.path.lexists(destination) or destination.resolve().is_relative_to(media.resolve()):
        raise ValueError("Install into a new, separate folder.")
    count, approved = _verified_release(media, trust)
    try:
        check_space(destination.parent, sum(path.stat().st_size for path in files(media)))
    except ArchiveError as exc:
        raise ValueError("Insufficient space for a staged installation. Keep the existing release.") from exc
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        target = Path(tmp) / "verified"
        shutil.copytree(media, target, symlinks=True)
        # A second valid signature is insufficient if an operator swapped
        # removable media for another signed version during the copy.
        if _verified_release(target, trust) != (count, approved):
            raise ValueError("The release changed during installation. Recheck the original media.")
        if os.path.lexists(destination):
            raise ValueError("The installation destination is no longer empty. Choose a new folder.")
        target.rename(destination)
    return count


def verify_backup(volume, scratch, key):
    """Rehearse a full restore on private storage, without publishing a data home."""
    if (
        scratch.is_symlink()
        or scratch.is_junction()
        or not scratch.is_dir()
        or scratch.resolve().is_relative_to(volume.parent.resolve())
        or any(scratch.iterdir())
    ):
        raise ValueError("Use an empty protected scratch directory separate from the backup media.")
    with tempfile.TemporaryDirectory(dir=scratch) as staging:
        return recover(volume, Path(staging) / "rehearsal", key)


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
        "verify-backup": ["volume", "scratch", "key"],
        "restore": ["volume", "destination", "key"],
    }.items():
        sub = choices.add_parser(name)
        for arg in args:
            sub.add_argument(arg, type=Path)
        if name == "prepare":
            sub.add_argument(
                "--web", type=Path, help="Use only this complete production browser build for the web bundle"
            )
            sub.add_argument(
                "--allow-download",
                action="store_true",
                help="Use the registry on the preparation machine only",
            )
    args = parser.parse_args()
    if args.task == "signing-key":
        key = Ed25519PrivateKey.generate()
        private(args.secret, key.private_bytes_raw())
        private(args.public, key.public_key().public_bytes_raw(), owner_only=False)
    elif args.task == "recovery-key":
        private(args.key, os.urandom(32))
    elif args.task == "prepare":
        prepare(args.destination, args.secret, allow_download=args.allow_download, web=args.web)
    elif args.task == "verify":
        print(verify(args.media, args.public), "signed files verified")
    elif args.task == "install":
        print(install(args.media, args.destination, args.public), "signed files installed")
    elif args.task == "protect":
        if not args.home.is_dir():
            raise ValueError("Select a stopped installation.")
        with locked(args.home):
            print(protect(args.home, args.volume, args.key), "files protected")
    elif args.task == "verify-backup":
        count = verify_backup(args.volume, args.scratch, args.key)
        print(count, "files verified by a temporary restore. No home activated.")
    else:
        print(recover(args.volume, args.destination, args.key), "files verified and restored")
        print("Saved sessions were revoked. Sign in again and review access changes since backup.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError) as exc:
        raise SystemExit(str(exc)) from None
