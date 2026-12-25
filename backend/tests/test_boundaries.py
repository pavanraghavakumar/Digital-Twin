from pathlib import Path

from aimi.boundaries import violations


def test_real_boundaries():
    assert not list(violations(Path(__file__).parents[1] / "aimi"))


def test_transitive_dependency_is_reported(tmp_path):
    root = tmp_path / "aimi"
    for name in ("core", "feed", "dt"):
        (root / name).mkdir(parents=True)
    (root / "core/service.py").write_text("from .. import bridge")
    (root / "bridge.py").write_text("from aimi.dt import fixture")
    (root / "feed/transport.py").write_text("import sqlite3 as hidden")
    (root / "dt/example.py").write_text("from aimi.core import service")
    errors = list(violations(root))
    assert any("aimi.core.service -> aimi.bridge -> aimi.dt" in s for s in errors)
    assert any("aimi.feed.transport -> sqlite3" in s for s in errors)
    assert not any(s.startswith("aimi.dt.") for s in errors)
