"""Unrelated assignments must stay pinned, regardless of the size of the installed catalogue."""

import sys
from contextlib import closing
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from wave3_rehearsal import connect, continuous, paused_fixtures, seed_examples  # noqa: E402


def test_continuous_controls_reject_a_substituted_generation_or_an_extra_publication(tmp_path):
    path = tmp_path / "aimi.sqlite"
    fixtures = seed_examples(path, include_lantern=True, include_training=True, include_collection=True)
    assert len(fixtures) == 15
    active = [continuous(path, tmp_path, "CONT-" + name, 4, 10) for name in ("A", "B")]
    with closing(connect(path)) as db:
        initial = paused_fixtures(db, fixtures, active)
        assert len(initial) == 15
        db.execute("UPDATE core_feed SET batch_no=1 WHERE exercise_id=?", (active[0]["generation"],))
        assert paused_fixtures(db, fixtures, active) == initial
        controls = [*fixtures[:-1], dict(fixtures[-1], generation="unrelated")]
        with pytest.raises(AssertionError):
            paused_fixtures(db, controls, active)
        db.execute("UPDATE core_feed SET batch_no=1 WHERE exercise_id=?", (fixtures[-1]["generation"],))
        with pytest.raises(AssertionError):
            paused_fixtures(db, fixtures, active)
