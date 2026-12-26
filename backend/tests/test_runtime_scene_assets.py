"""Verify the checkout-to-bundle step independently of a running service or Angular build."""

import importlib.util
import shutil
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("verify_runtime", ROOT / "tools/verify_runtime.py")
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
CATALOGUE = Path("src/app/dt/encounters/battles.ts")


@pytest.fixture
def candidate(tmp_path):
    frontend = tmp_path / "frontend"
    (frontend / CATALOGUE).parent.mkdir(parents=True)
    shutil.copyfile(ROOT / "frontend" / CATALOGUE, frontend / CATALOGUE)
    public = shutil.copytree(ROOT / "frontend/public", frontend / "public")
    # No manifest update should be necessary for arbitrary new static files.
    (public / "extra").mkdir()
    (public / "extra/ordinary.txt").write_bytes(b"also checked")
    return frontend, shutil.copytree(public, frontend / "dist/aimi/browser")


def test_real_catalogue_and_all_public_files(candidate):
    frontend, web = candidate
    (web / "main.js").write_text("/* generated */")
    runtime.check_public_assets(frontend, web)
    previews = sorted((web / "battles").glob("*.webp"))
    assert len(previews) == 24
    for file in [*previews, web / "extra/ordinary.txt", web / "battles/credits.txt"]:
        saved = file.read_bytes()
        file.unlink()
        with pytest.raises(ValueError, match="Missing built public assets") as error:
            runtime.check_public_assets(frontend, web)
        assert file.name in str(error.value)
        file.write_bytes(saved)
    # Equal lengths are insufficient, even for a file outside the known scene list.
    (web / "extra/ordinary.txt").write_bytes(b"ALSO CHECKED")
    with pytest.raises(ValueError, match="mismatch for extra/ordinary.txt"):
        runtime.check_public_assets(frontend, web)


def test_missing_in_both_trees_is_not_a_valid_distribution(candidate):
    frontend, web = candidate
    public = frontend / "public"
    scene_files = [
        *sorted((public / "battles").iterdir()),
        public / "coastal-twin.png",
        public / "combat-elevation.bin",
        public / "combat-aerial.jpg",
        public / "exercise-terrain.webp",
    ]
    for source in scene_files:
        built = web / source.relative_to(public)
        original = source.read_bytes()
        source.unlink()
        built.unlink()
        with pytest.raises(ValueError, match="Missing public scene assets") as error:
            runtime.check_public_assets(frontend, web)
        assert source.name in str(error.value)
        source.write_bytes(original)
        built.write_bytes(original)


def test_reject_corrupt_sources_even_when_build_matches(candidate):
    frontend, web = candidate
    for name in (
        "coastal-twin.png",
        "combat-elevation.bin",
        "combat-aerial.jpg",
        "battles/ridge.webp",
        "battles/industrial_sunset_02_puresky_1k.hdr",
        "battles/credits.txt",
    ):
        source, built = frontend / "public" / name, web / name
        original = source.read_bytes()
        source.write_bytes(b"version https://git-lfs.github.com/spec/v1")
        built.write_bytes(source.read_bytes())
        with pytest.raises(ValueError, match="Invalid public scene asset") as error:
            runtime.check_public_assets(frontend, web)
        assert name in str(error.value)
        source.write_bytes(original)
        built.write_bytes(original)


def test_preview_names_follow_the_actual_catalogue(candidate):
    frontend, web = candidate
    path = frontend / CATALOGUE
    catalogue = path.read_text(encoding="utf8")
    path.write_text(catalogue.replace("'ridge'", "'new-setting'"), encoding="utf8")
    with pytest.raises(ValueError, match="battles/new-setting.webp"):
        runtime.check_public_assets(frontend, web)
    path.write_text(catalogue.replace("'ridge'", "'town'"), encoding="utf8")
    with pytest.raises(ValueError, match="24 unique scene IDs"):
        runtime.check_public_assets(frontend, web)
    path.unlink()
    with pytest.raises(ValueError, match="Missing local scene catalogue"):
        runtime.check_public_assets(frontend, web)


def test_cli_checks_assets_before_contacting_runtime(candidate, monkeypatch):
    frontend, web = candidate
    monkeypatch.setattr(runtime, "ROOT", frontend.parent)
    monkeypatch.setattr(runtime.sys, "argv", ["verify_runtime.py"])
    (web / "coastal-twin.png").unlink()
    with pytest.raises(ValueError, match="Missing built public assets: coastal-twin.png"):
        runtime.main()
