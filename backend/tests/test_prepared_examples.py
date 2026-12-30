"""Exercise the opt-in examples against real auth, packages, queue, simulation and database."""

from contextlib import ExitStack
from pathlib import Path
from runpy import run_path
from time import time

import pytest
from test_wave3 import Demo

from aimi.cli.collection import extend_demo
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish

tool = run_path(str(Path(__file__).resolve().parents[2] / "tools" / "prepare_examples.py"))
Examples = tool["Examples"]


@pytest.fixture(scope="module")
def library(tmp_path_factory):
    with ExitStack() as stack:
        demo = Demo(stack, tmp_path_factory.mktemp("prepared") / "aimi.sqlite")
        extend_demo(demo.path)
        demo.stamp = int(time() * 1000)
        demo.http = demo.client("demo-planner")
        rows = {item["code"]: item for item in demo.http.get("dt/exercises").json()["items"]}

        class WorkerExamples(Examples):
            def wait(self, path, **kwargs):
                while job := claim(demo.db, now=lambda: demo.stamp):
                    output = evaluate(job.kind, job.payload_json)
                    assert finish(demo.db, job, output, now=lambda: demo.stamp + 1) == "succeeded"
                return super().wait(path, **kwargs)

        yield demo, rows, WorkerExamples
        assert demo.db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not demo.db.execute("PRAGMA foreign_key_check").fetchall()


@pytest.mark.parametrize("code", ["EX-BRIDGE-01", "EX-NORTH-01"])
def test_prepared_comparison_is_visible_and_idempotent(library, code):
    demo, rows, builder = library
    example = builder(demo.http, rows[code])
    assert example.prepare() == "ready to prepare"
    assert not example.items("baselines")
    assert example.prepare(apply=True) == "prepared"
    viewer = Examples(demo.client("viewer"), rows[code])
    assert len(viewer.items("baselines")) == len(viewer.items("comparisons")) == 1
    assert viewer.items("baselines")[0]["name"] == "Training · " + rows[code]["name"] + " snapshot"
    assert viewer.items("comparisons")[0]["name"] == "Training · " + rows[code]["name"] + " comparison"
    assert len(viewer.items("batches")) == len(viewer.items("recommendations")) == 1
    assert len(viewer.items("adversary/runs")) == 1
    if code == "EX-BRIDGE-01":
        (trial,) = viewer.items("rehearsals")
        assert viewer.get("rehearsals/" + trial["id"])["revised"]["status"] == "succeeded"
    assert not viewer.items("decisions")
    before = viewer.items("runs")
    assert example.prepare(apply=True) == "already prepared"
    assert viewer.items("runs") == before
    assert example.prepare(apply=True, extended=True) == "prepared"
    assert len(viewer.items("comparisons")) == len(viewer.items("batches")) == 2
    assert len(viewer.items("recommendations")) == len(viewer.items("adversary/runs")) == 2
    if code == "EX-BRIDGE-01":
        assert len(viewer.items("rehearsals")) == 2
        assert len(viewer.items("options")) > 2
    assert example.prepare(apply=True, extended=True) == "already prepared"
    assert example.prepare(apply=True, recovery=True) == "prepared"
    assert example.prepare(apply=True, recovery=True) == "already prepared"
    directory = demo.http.get("dt/exercises").json()["items"]
    selected = next(item for item in directory if item["code"] == code)
    totals = selected["planning"]
    assert totals["studies"] == totals["recommendations"] == totals["comparisons"] == 3
    assert totals["plans"] == len(viewer.items("options"))
    assert totals["completed_runs"] == len(viewer.items("runs"))
    assert totals["rehearsals"] == len(viewer.items("rehearsals")) == 3
    assert all("planning" not in item for item in demo.client("admin").get("admin/exercises").json()["items"])
    assert len(viewer.items("baselines")) == 1
    assert not viewer.items("decisions")
    assert viewer.get("status")["clock_xt"] == rows[code]["clock_xt"]


def test_existing_series_keeps_original_receipts_and_names(library, monkeypatch):
    demo, rows, builder = library
    row = rows["EX-FLOOD-01"]
    example = builder(demo.http, row)
    with monkeypatch.context() as old_version:
        old_version.setitem(builder.prepare.__globals__, "PREFIX", "Demo · ")
        assert example.prepare(apply=True) == "prepared"
    before = example.items("baselines"), example.items("comparisons"), example.items("runs")
    assert builder(demo.http, row).prepare(apply=True) == "already prepared"
    assert before == (example.items("baselines"), example.items("comparisons"), example.items("runs"))


def test_skips_unrelated_or_edited_work_and_respects_authorisation(library):
    demo, rows, builder = library
    example = rows["EX-REEF-01"]
    for row in (
        rows["EX-YARD-01"],
        dict(example, status="closed"),
        dict(example, name="Imported"),
        dict(example, feed={"state": "running"}),
        dict(example, data_origin="operational"),
    ):
        assert builder(demo.http, row).prepare(apply=True).startswith("skipped")
    with pytest.raises(tool["PreparationError"], match="HTTP 403"):
        builder(demo.client("viewer"), example).prepare(apply=True)
    instance = builder(demo.http, example)
    assert not instance.items("baselines")
    demo.call("/baselines", {"name": "My own plan", "assumption_ids": []}, exercise=example)
    assert instance.prepare(apply=True).startswith("skipped")
    assert [row["name"] for row in instance.items("baselines")] == ["My own plan"]
    assert not instance.items("runs")
