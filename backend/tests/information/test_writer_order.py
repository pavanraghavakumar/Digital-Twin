from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from aimi.core.http import Problem
from aimi.dt.information.storage import WAITING, WRITERS, admission


def request():
    return SimpleNamespace(state=SimpleNamespace())


def test_bounded_fifo_survives_failure_and_rejects_excess():
    order = []

    def submit(n):
        with admission(request(), timeout=5):
            order.append(n)
            if n == 1:
                raise ValueError("failed write")

    with ThreadPoolExecutor(max_workers=3) as writers:
        with admission(request()):
            # The oldest request holds the writer. Enqueue each subsequent writer before the next.
            work = []
            for i in (1, 2, 3):
                work.append(writers.submit(submit, i))
                with WRITERS:
                    assert WRITERS.wait_for(lambda: len(WAITING) == i + 1, timeout=1)
            excess = request()
            with pytest.raises(Problem) as busy, admission(excess):
                pytest.fail("overflow acquired the writer")
            assert busy.value.code == "INFORMATION_BUSY" and excess.state.retry_after == 1
            assert not order
        with pytest.raises(ValueError):
            work[0].result()
        for f in work[1:]:
            f.result()
    assert order == [1, 2, 3] and not WAITING


def test_timed_out_waiter_leaves_no_ticket():
    pending = request()
    with admission(request()):
        with pytest.raises(Problem), admission(pending, timeout=0):
            pytest.fail("overlapping writer")
        assert pending.state.retry_after == 1 and len(WAITING) == 1
    assert not WAITING
