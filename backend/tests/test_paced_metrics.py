"""Controlled timings for the paired writers and reviewer. No demonstration processes are started."""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import scale_information as scale  # noqa: E402
import soak_information as soak  # noqa: E402


def measured_cycles(intervals):
    write = dict(http_ms=50, intake_ms=20, processing_ms=10, persistence_ms=5, retries=0)
    read = dict(http_ms=30, retries=0)
    previous_end = 0
    cycles = []
    for i, (started, finished) in enumerate(intervals):
        cycles.append(soak.cycle_sample(i, i, started, finished, previous_end, 0, [write, write], read))
        previous_end = finished
    return soak.paced_metrics(cycles)


def test_pacing_preserves_deadlines_and_distinguishes_carryover_from_a_new_delay():
    report = measured_cycles(
        [
            (0, 2.25),  # Both the active work and scheduled cycle were slow.
            (2.375, 2.5),  # Prior work was still running at this cycle's deadline.
            (2.5, 3),  # Exactly on the deadline.
            (4.25, 4.375),  # Late dispatch, previous cycle finished on time.
            (4.375, 4.5),
        ]
    )
    assert report["late_cycles"] == 3
    assert report["cycle_s"] == soak.percentiles([2.25, 1.5, 1, 1.375, 0.5])
    assert report["read_ms"]["samples"] == 5
    assert all(p["samples"] == 10 for p in report["write_ms"].values())
    pacing = report["pacing"]
    assert pacing["active_s"] == soak.percentiles([2.25, 0.125, 0.5, 0.125, 0.125])
    assert pacing["late_with_active_at_most_1s"] == 2
    assert pacing["started_after_deadline"] == 2
    assert pacing["late_runs"] == pacing["longest_late_run"] == 2
    assert pacing["write_detail_ms"] == {}
    carried, delayed = pacing["examples"][1], pacing["examples"][3]
    assert carried["start_lag_s"] == 1.375
    assert carried["previous_overrun_s"] == 1.25 and carried["dispatch_delay_s"] == 0.125
    assert delayed["previous_overrun_s"] == 0 and delayed["dispatch_delay_s"] == 1.25


def test_worker_offsets_nested_phases_and_retries_are_per_request_and_private(monkeypatch):
    now = 10.125
    keys = []
    replies = iter(
        [
            (429, 0.25, ""),
            (
                200,
                0.5,
                "intake;dur=100, processing;dur=40, persistence;dur=20, admission;dur=80, "
                "guard;dur=25, session;dur=10, private_metric;dur=123",
            ),
            (200, 0.125, "intake;dur=40, processing;dur=15, persistence;dur=5"),
            (200, 0.0625, "private_metric;dur=321"),
        ]
    )

    def advance(seconds):
        nonlocal now
        now += seconds

    def request(method, path, *, json, headers):
        keys.append(headers["Idempotency-Key"])
        status, elapsed, phases = next(replies)
        advance(elapsed)
        return SimpleNamespace(
            status_code=status,
            headers={"X-Data-Origin": "operational", "server-timing": phases},
            json=lambda: {"id": "private-receipt"},
        )

    actor = SimpleNamespace(
        north={"id": "private-id", "generation": "private-g"}, web=SimpleNamespace(request=request)
    )
    clock = SimpleNamespace(perf_counter=lambda: now, perf_counter_ns=lambda: int(now * 1e9), sleep=advance)
    monkeypatch.setattr(scale, "time", clock)
    monkeypatch.setattr(soak, "time", clock)
    first = soak.cycle_request(10, actor, "reports", {}, 1, retries=3, retry_key="private-key")[1]
    second = soak.cycle_request(10, actor, "reports", {}, 1)[1]
    read = soak.cycle_request(10, actor, "snapshot?limit=25")[1]
    cycle = soak.cycle_sample(0, 10, 10, 12.25, 10, 75, [first, second], read)
    report = soak.paced_metrics([cycle])
    assert "private" not in json.dumps(report)
    assert keys[0] == keys[1] == "private-key"
    assert report["retries"] == 1 and report["read_ms"]["maximum"] == 62.5
    assert first["start_ms"] == 125 and first["finish_ms"] == 1875
    assert first["admission_ms"] == 80 and first["guard_ms"] == 25
    assert first["outside_phases_ms"] == 1580
    assert "session_ms" not in second and "outside_phases_ms" not in second
    assert report["pacing"]["write_detail_ms"]["session"] == soak.percentiles([10])
    assert report["pacing"]["examples"][0]["resource_ms"] == 75
    assert report["write_ms"]["intake"] == soak.percentiles([100, 40])


def test_bounded_examples_preserve_slow_work_and_dispatch_despite_a_long_backlog():
    intervals = []
    prior = 0
    for second in range(128):
        start = max(second, prior) + (4 if second == 125 else 0)
        prior = start + (3 if second == 0 else 2 if second < 48 else 0.125)
        intervals.append((start, prior))
    report = measured_cycles(intervals)
    indices = [c["second"] for c in report["pacing"]["examples"]]
    assert indices == sorted(set(indices))
    assert len(indices) <= 3 * soak.EXAMPLES_PER_METRIC < report["late_cycles"]
    assert {0, 47, 125}.issubset(indices)
    assert report["cycle_s"]["samples"] == 128
