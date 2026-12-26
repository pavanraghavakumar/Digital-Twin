"""Use a controlled clock to distinguish late acknowledgements from lost work."""

import sys
from concurrent.futures import Future
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import scale_information as scale  # noqa: E402


class ImmediateWriters:
    def __init__(self, max_workers):
        assert max_workers == 4

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def submit(self, send, batch):
        reply = Future()
        try:
            reply.set_result(send(batch))
        except RuntimeError as exc:
            reply.set_exception(exc)
        return reply


def test_rate_window_preserves_late_failure_and_unsent_counts(monkeypatch):
    now = 0.0

    def advance(seconds):
        nonlocal now
        now += seconds

    def reply(actor, route, batch, version, retries):
        if batch["reports"] == "RATE-0":
            advance(0.045)
            raise RuntimeError("reports returned 429 INFORMATION_BUSY")
        if batch["reports"] == "RATE-99":
            advance(0.51)
        return dict(accepted=1000, duplicated=0, quarantined=0), {}

    monkeypatch.setattr(scale, "ThreadPoolExecutor", ImmediateWriters)
    monkeypatch.setattr(scale, "time", SimpleNamespace(perf_counter=lambda: now, sleep=advance))
    monkeypatch.setattr(scale, "timed", reply)
    monkeypatch.setattr(scale, "rows", lambda source, offset, count, prefix: prefix)
    trial = scale.offered_load(None, "office", 1000, 1)
    assert trial["scheduled"] == 100000
    assert trial["submitted"] == 97000
    assert trial["client_backpressure"] == 3000
    assert trial["errors"] == 1000
    assert trial["acknowledged_in_window"] == 95000
    assert trial["acknowledged_after_window"] == 1000
    assert trial["durable"] == 96000
    assert trial["drain_seconds"] == pytest.approx(0.5)
    assert trial["durable_per_second"] == pytest.approx(64000)
    assert not trial["met_offered_rate"]
