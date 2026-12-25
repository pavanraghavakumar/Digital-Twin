"""Run explicitly against captured observations from a real integrated candidate.

Set AIMI_ACCEPTANCE_RUN to the round JSON. An absent capture must fail closed.
"""

import os
from pathlib import Path

import pytest

from aimi.core.verification import read_round, verify_observation


@pytest.fixture(scope="module")
def capture():
    path = os.environ.get("AIMI_ACCEPTANCE_RUN")
    if not path:
        pytest.fail("Set AIMI_ACCEPTANCE_RUN to the observed round JSON. No product pass can be recorded.")
    return read_round(Path(path))


def test_dt_f01_a1(capture):
    """Two reports for `TA-01` and one for `TA-02` give two consolidated records, and the evidence endpoint returns all three reports."""
    verify_observation(capture, "DT-F01.A1")


def test_dt_f01_a2(capture):
    """Two sources report different availability within the interval. Both values and times are shown, the assumption is labelled separately, and a baseline that includes it records the assumption ID and value."""
    verify_observation(capture, "DT-F01.A2")


def test_dt_f02_a1(capture):
    """An older observation arriving after a newer one appears in history with both times, and the picture keeps the newer status."""
    verify_observation(capture, "DT-F02.A1")


def test_dt_f02_a2(capture):
    """A ten-asset fixture returns 7, 2 and 1. Advancing the clock past the interval keeps the last known value and shows Stale."""
    verify_observation(capture, "DT-F02.A2")


def test_dt_f03_a1(capture):
    """An area with two sites and one event shows three records, and the event opens its source report."""
    verify_observation(capture, "DT-F03.A1")


def test_dt_f03_a2(capture):
    """After a facility update, the area and record endpoints return the same value and time. A report without a location appears under Unspecified."""
    verify_observation(capture, "DT-F03.A2")


def test_dt_f04_a1(capture):
    """A 30-minute exercise returns milestones and an outcome within 60 seconds of the request, including queue time. Two runs with the same input have the same `result_sha256`."""
    verify_observation(capture, "DT-F04.A1")


def test_dt_f04_a2(capture):
    """A report arriving after the baseline changes the picture, but a run on that baseline uses the captured value."""
    verify_observation(capture, "DT-F04.A2")


def test_dt_f05_a1(capture):
    """A readiness-check fixture with two feasible staffing levels returns both, with different time and resource figures and a rationale."""
    verify_observation(capture, "DT-F05.A1")


def test_dt_f05_a2(capture):
    """A fixture needing more staff-hours than allowed names the staff-hour constraint and the shortfall. An edited option has version 2 and can be run."""
    verify_observation(capture, "DT-F05.A2")


def test_dt_f06_a1(capture):
    """Runs of 20 minutes with 120 staff-minutes and 25 minutes with 75 staff-minutes show 5 minutes gained and 0.75 additional staff-hours for the first. A run from another baseline is identified."""
    verify_observation(capture, "DT-F06.A1")


def test_dt_f06_a2(capture):
    """After a revision, the first decision and its evidence are still returned, and the second shows who, when and why."""
    verify_observation(capture, "DT-F06.A2")


def test_dt_f07_a1(capture):
    """A 20-minute projection and 24-minute outcome show a 4-minute delay, with links to the decision and its reports."""
    verify_observation(capture, "DT-F07.A1")


def test_dt_f07_a2(capture):
    """A report received after the decision is absent from the replay at the decision time and present later. A note is returned after the exercise is closed and reopened."""
    verify_observation(capture, "DT-F07.A2")


def test_dt_f08_a1(capture):
    """Open an exercise, process a report, run an option and record a decision."""
    verify_observation(capture, "DT-F08.A1")


def test_dt_f08_a2(capture):
    """Restart all programs, reopen the exercise, and retrieve the decision and its note with their original exercise times."""
    verify_observation(capture, "DT-F08.A2")


def test_dt_f09_a1(capture):
    """A five-case fixture reports 3 of 5 with the assumptions and outcome of each case."""
    verify_observation(capture, "DT-F09.A1")


def test_dt_f09_a2(capture):
    """With one forced failure, the rate uses four cases, and the failed case is listed with a retry control."""
    verify_observation(capture, "DT-F09.A2")


def test_dt_f10_a1(capture):
    """A handover delay traces to the delayed milestone. The revised option has the same injection ID, and the change in attainment is shown."""
    verify_observation(capture, "DT-F10.A1")


def test_dt_f11_a1(capture):
    """A 1,000-record fixture with 400, 350 and 250 becomes 399, 351 and 250 after one update, and the change opens the report that caused it."""
    verify_observation(capture, "DT-F11.A1")
