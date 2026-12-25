import pytest

from aimi.quality import report


def test_coverage_is_per_module_and_never_inferred(tmp_path):
    coverage = {"files": {}}
    assert report(tmp_path, coverage)["fusion"] == "not implemented"
    for module, hits in [("fusion", 100), ("picture", 89)]:
        path = tmp_path / module / "rules.py"
        path.parent.mkdir()
        path.write_text("if ok: pass")
        coverage["files"][str(path)] = {"summary": {"num_branches": 100, "covered_branches": hits}}
    with pytest.raises(ValueError, match="picture below 90%"):
        report(tmp_path, coverage)
    coverage["files"][str(path)]["summary"]["covered_branches"] = 90
    assert "90.0%" in report(tmp_path, coverage)["picture"]
    path.unlink()
    (path.parent / "uncovered.py").write_text("if ok: pass")
    with pytest.raises(ValueError, match="missing coverage"):
        report(tmp_path, coverage)
