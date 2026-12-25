"""Inventory the actual local runtime. Never contact a network service."""

import platform
import re
import shutil
import sqlite3
import sys
from html.parser import HTMLParser
from importlib.metadata import version
from pathlib import Path
from urllib.parse import unquote, urlsplit

import psutil

MIN_DISK = 10_000_000_000
MIN_RAM = 16_000_000_000


class _Entry(HTMLParser):
    def __init__(self):
        super().__init__()
        self.root = False
        self.scripts = []
        self.links = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "app-root":
            self.root = True
        if tag == "script" and "src" in fields:
            self.scripts.append(fields["src"] or "")
        if tag == "link" and fields.get("rel") in ("stylesheet", "modulepreload", "icon"):
            self.links.append(fields.get("href") or "")


def check_web(web: Path) -> str | None:
    """Check the compiled application before opening the store or starting children."""
    rebuild = "Rebuild the Angular application or specify a complete local --web directory."
    try:
        web = web.resolve()
        index = web / "index.html"
        if not index.is_file() or index.is_symlink():
            return rebuild
        entry = _Entry()
        entry.feed(index.read_text(encoding="utf8"))
        entry.close()
        if not entry.root or not entry.scripts:
            return rebuild
        pending = [(web, ref) for ref in entry.scripts + entry.links]
        checked = set()
        while pending:
            parent, ref = pending.pop()
            url = urlsplit(ref)
            path = unquote(url.path)
            if not path or url.scheme or url.netloc or "\\" in path or ":" in path:
                return "The web bundle contains a missing or nonlocal asset. " + rebuild
            target = ((web if path.startswith("/") else parent) / path.lstrip("/")).resolve()
            if not target.is_relative_to(web) or not target.is_file() or not target.stat().st_size:
                return "A required local web asset is unavailable. " + rebuild
            if target.suffix == ".js" and target not in checked:
                checked.add(target)
                # Angular emits both static and lazy ESM imports for these chunks.
                chunks = re.findall(r"""["'](\./chunk-[\w-]+\.js)["']""", target.read_text(encoding="utf8"))
                pending.extend((target.parent, chunk) for chunk in chunks)
    except OSError, ValueError, RuntimeError:
        return rebuild
    return None


def runtime_errors(python, sqlite, free, required):
    errors = []
    if tuple(python[:2]) != (3, 14):
        errors.append("Use the locked Python 3.14 environment.")
    if tuple(sqlite) < (3, 51, 3) or tuple(sqlite) == (3, 52, 0):
        errors.append("Replace the Python-linked SQLite library. Require >=3.51.3, excluding 3.52.0.")
    if free < max(MIN_DISK, required):
        errors.append(f"Free {max(MIN_DISK, required) - free} additional bytes for staging and rollback.")
    return errors


def size(root: Path) -> int:
    if root.is_file():
        return root.stat().st_size
    return sum(p.stat().st_size for p in root.rglob("*") if p.is_file() and not p.is_symlink())


def inventory(home: Path, web: Path, accelerated: bool | None = None):
    root = next(p for p in (home, *home.parents) if p.exists())
    disk = shutil.disk_usage(root).free
    sizes = {
        name: size(home / name)
        for name in (
            "content",
            "archives",
            "staging",
            "rollback",
            "legacy-rollback",
            "aimi.sqlite",
            "aimi.sqlite-wal",
        )
    }
    sizes["frontend"] = size(web)
    candidate = sizes["content"] + sizes["aimi.sqlite"] + sizes["aimi.sqlite-wal"]
    required = 3 * candidate  # one pre-operation backup, the candidate and rollback protection
    fatal = runtime_errors(sys.version_info, sqlite3.sqlite_version_info, disk, required)
    cores = psutil.cpu_count(logical=False)
    ram = psutil.virtual_memory().total
    holds = []
    if (cores or 0) < 4:
        holds.append("Use a host with at least four physical cores.")
    if ram < MIN_RAM:
        holds.append("Provide at least 16 GB RAM.")
    if accelerated is not True:
        holds.append("Verify hardware-accelerated WebGL 2 on this host.")
    if home.resolve().is_relative_to(web.resolve()):
        fatal.append("Choose a private data directory outside the public web directory.")
    if error := check_web(web):
        fatal.append(error)
    return dict(
        executable=sys.executable,
        python=platform.python_version(),
        sqlite=sqlite3.sqlite_version,
        platform=platform.platform(),
        physical_cores=cores,
        logical_cores=psutil.cpu_count(),
        ram_bytes=ram,
        free_bytes=disk,
        minimum_free_bytes=max(MIN_DISK, required),
        working_set_bytes=sizes,
        webgl2_accelerated=accelerated,
        runtime_errors=fatal,
        review_holds=holds,
        libraries={
            n: version(n)
            for n in ["fastapi", "sqlalchemy", "pydantic", "alembic", "argon2-cffi", "structlog", "uvicorn"]
        },
    )
