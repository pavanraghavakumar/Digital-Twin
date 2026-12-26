"""Disposable scheduler tests only. No external command, approval or watcher is issued."""

import importlib.util
import json
from pathlib import Path

import pytest

from aimi.core.verification import FIXTURES, digest, pins, product

BUILD = "a" * 64
PACKAGE = "b" * 64


@pytest.fixture
def scheduler():
    path = Path(__file__).resolve().parents[3] / "tools/wave_handoff.py"
    spec = importlib.util.spec_from_file_location("wave_handoff", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def suite(scheduler, monkeypatch):
    # Isolate the scheduler state machine. No test fixture can be mistaken for a
    # release review and this never calls git, starts a child or invokes main().
    accepted = {}
    calls = []

    def packet(directory, wave, candidate):
        if wave not in accepted:
            return ["pending"], None
        return [], accepted[wave]

    def command(args, **options):
        assert all(
            key not in options["env"] for key in ("AIMI_BASE_URL", "PYTEST_ADDOPTS", "AIMI_ACCEPTANCE_RUN")
        )
        assert options["env"]["AIMI_LANTERN_REALTIME"] == "1"
        assert options["env"]["AIMI_PROFILE_SYNC"] in {"0", "1"}
        calls.append(args[1:])
        return scheduler.subprocess.CompletedProcess(args, 0)

    def acknowledge(wave, package=PACKAGE):
        stamp = scheduler._millis()
        accepted[wave] = (str(wave) * 64, package, stamp, stamp)

    for name in ("AIMI_BASE_URL", "PYTEST_ADDOPTS", "AIMI_ACCEPTANCE_RUN"):
        monkeypatch.setenv(name, "unrelated")
    monkeypatch.setattr(scheduler, "fingerprint", lambda: BUILD)
    monkeypatch.setattr(scheduler, "_packet", packet)
    monkeypatch.setattr(scheduler.subprocess, "run", command)
    return accepted, calls, acknowledge


def test_missing_gate_and_wrong_branch_stop_execution(scheduler, tmp_path, monkeypatch):
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (4, "hold")
    monkeypatch.setattr(scheduler, "git", lambda *_: b"other")
    with pytest.raises(ValueError, match="main"):
        scheduler.fingerprint()
    with pytest.raises(ValueError, match="digest"):
        scheduler.next_action(tmp_path, "../wrong")
    with pytest.raises(ValueError, match="prerequisites"):
        scheduler.execute(tmp_path, 5, BUILD)
    assert not list(tmp_path.glob("checks-*"))


def test_order_revalidates_all_prior_reviews_and_stops_after_failures(scheduler, tmp_path, suite):
    accepted, calls, acknowledge = suite
    for previous in (4, 5, 6):
        assert scheduler.next_action(tmp_path, BUILD)[:2] == (previous, "hold")
        acknowledge(previous)
        wave = previous + 1
        assert scheduler.next_action(tmp_path, BUILD)[:2] == (wave, "run")
        scheduler.execute(tmp_path, wave, BUILD)
        assert scheduler.next_action(tmp_path, BUILD)[:2] == (wave, "hold")
    assert calls == [args for n in (5, 6, 7) for args in scheduler.commands(n)]
    acknowledge(7)
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (7, "reviewed")
    assert scheduler.next_action(tmp_path, "c" * 64)[:2] == (5, "run")
    del accepted[4]
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (4, "hold")


def test_runner_propagates_errors_and_never_skips_to_a_later_suite(scheduler, tmp_path, suite, monkeypatch):
    _, calls, acknowledge = suite
    acknowledge(4)
    with pytest.raises(ValueError, match="prerequisites"):
        scheduler.execute(tmp_path, 6, BUILD)
    scheduler.execute(tmp_path, 5, BUILD)
    calls.clear()
    acknowledge(5)

    def run(args, **options):
        assert options["env"]["AIMI_PROFILE_SYNC"] == "1"
        calls.append(args[1:])
        return scheduler.subprocess.CompletedProcess(args, 1)

    monkeypatch.setattr(scheduler.subprocess, "run", run)
    scheduler.execute(tmp_path, 6, BUILD)
    assert calls == [["tools/check.py", "backend"]]
    marker = tmp_path / f"checks-6-{BUILD}.json"
    assert json.loads(marker.read_bytes())["exit_code"] == 1
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (6, "failed")
    with pytest.raises(FileExistsError):
        scheduler.execute(tmp_path, 6, BUILD)
    marker.rename(tmp_path / "previous.json")
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (6, "failed")
    with pytest.raises(FileExistsError):
        scheduler.execute(tmp_path, 6, BUILD)
    assert len(calls) == 1
    marker.with_suffix(".log").rename(tmp_path / "previous.log")
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (6, "run")


@pytest.mark.parametrize(
    "what",
    [
        "partial",
        "legacy",
        "boolean",
        "wrong_command",
        "future",
        "old_packet",
        "log_lost",
        "log_changed",
        "duplicate",
        "pending",
    ],
)
def test_incomplete_or_forged_local_results_never_advance(scheduler, tmp_path, suite, what):
    accepted, _, acknowledge = suite
    acknowledge(4)
    scheduler.execute(tmp_path, 5, BUILD)
    acknowledge(5)
    marker = tmp_path / f"checks-5-{BUILD}.json"
    proof = json.loads(marker.read_bytes())
    log = marker.with_suffix(".log")
    if what == "partial":
        marker.write_text("{", "utf8")
    elif what == "legacy":
        marker.write_text(json.dumps(dict(wave=5, candidate=BUILD, exit_code=0)), "utf8")
    elif what == "boolean":
        marker.write_text(json.dumps(proof | {"exit_code": False}), "utf8")
    elif what == "wrong_command":
        marker.write_text(json.dumps(proof | {"commands": [["tools/check.py", "backend"]]}), "utf8")
    elif what == "future":
        marker.write_text(json.dumps(proof | {"finished": "2900-01-01T12:00:00Z"}), "utf8")
    elif what == "old_packet":
        accepted[4] = ("c" * 64, *accepted[4][1:])
    elif what == "log_lost":
        log.unlink()
    elif what == "log_changed":
        log.write_bytes(log.read_bytes() + b"replacement")
    elif what == "duplicate":
        marker.write_text('{"exit_code":7,' + json.dumps(proof)[1:], "utf8")
    else:
        marker.with_suffix(".tmp").touch()
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "failed")
    with pytest.raises(ValueError, match="prerequisites"):
        scheduler.execute(tmp_path, 6, BUILD)


def test_approval_cannot_precede_checks_or_switch_packages(scheduler, tmp_path, suite):
    accepted, _, acknowledge = suite
    acknowledge(4)
    scheduler.execute(tmp_path, 5, BUILD)
    acknowledge(5, "d" * 64)
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "hold")
    acknowledge(5)
    accepted[5] = (*accepted[5][:-1], 1)
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "hold")


@pytest.mark.parametrize("change", ["stale_candidate", "review_withdrawn", "interrupted", "final_review"])
def test_stop_before_next_command_and_before_success(scheduler, tmp_path, suite, monkeypatch, change):
    accepted, calls, acknowledge = suite
    acknowledge(4)
    prior = scheduler.subprocess.run

    def run(*args, **kwargs):
        output = prior(*args, **kwargs)
        if change == "stale_candidate":
            monkeypatch.setattr(scheduler, "fingerprint", lambda: "c" * 64)
        if change == "review_withdrawn" or (change == "final_review" and len(calls) == 3):
            accepted.clear()
        if change == "interrupted":
            raise KeyboardInterrupt
        return output

    monkeypatch.setattr(scheduler.subprocess, "run", run)
    with pytest.raises(KeyboardInterrupt if change == "interrupted" else ValueError):
        scheduler.execute(tmp_path, 5, BUILD)
    assert len(calls) == (3 if change == "final_review" else 1)
    marker = tmp_path / f"checks-5-{BUILD}.json"
    assert json.loads(marker.read_bytes())["exit_code"] != 0
    assert marker.with_suffix(".log").is_file()
    with pytest.raises(FileExistsError):
        scheduler.execute(tmp_path, 5, BUILD)


def test_preexisting_log_or_linked_file_cannot_be_reused(scheduler, tmp_path, suite):
    _, calls, acknowledge = suite
    acknowledge(4)
    log = tmp_path / f"checks-5-{BUILD}.log"
    log.write_bytes(b"do not overwrite")
    with pytest.raises(FileExistsError):
        scheduler.execute(tmp_path, 5, BUILD)
    assert log.read_bytes() == b"do not overwrite" and not calls
    log.unlink()
    scheduler.execute(tmp_path, 5, BUILD)
    acknowledge(5)
    (tmp_path / "alias").hardlink_to(log)
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "failed")


def test_concurrent_candidate_execution_is_exclusive(scheduler, tmp_path, suite):
    from aimi.cli.demo import locked

    _, calls, acknowledge = suite
    acknowledge(4)
    with locked(tmp_path), pytest.raises(RuntimeError):
        scheduler.execute(tmp_path, 5, BUILD)
    assert not calls and not list(tmp_path.glob("checks-*"))


def _packet_fixture(root, scheduler):
    """Validator-only captures in pytest's private directory. Never write to the live queue."""
    review = root / "wave-4"
    review.mkdir()
    expected = json.loads((FIXTURES / "expected.json").read_bytes())
    stamp = scheduler._millis() - 1000
    rows = {}
    for n, key in enumerate(sorted(product.PHASES[3])):
        observed = expected.get(key, {"result": "passed", "evidence": "validator fixture", "approved": True})
        if key == "DT-F04.A1":
            observed.update(queue_inclusive_ms=[1, 1], result_sha256=["d" * 64] * 2)
        artifact = review / f"sample-{n}.json"
        artifact.write_text(
            json.dumps(
                dict(
                    criterion=key,
                    build=BUILD,
                    generation="fixture",
                    data_origin="synthetic",
                    package_sha256=PACKAGE,
                    captured_at=stamp,
                    observed=observed,
                )
            ),
            "utf8",
        )
        rows[key] = dict(
            status="passed",
            reviewer="unit test",
            role="validator",
            generation="fixture",
            preconditions="disposable fixture",
            action="validate input format",
            artifact=artifact.name,
            sha256=digest(artifact),
        )
    features = dict(
        build=BUILD,
        phase=3,
        started_at=stamp,
        package_version=json.loads((FIXTURES / "inputs.json").read_bytes())["version"],
        package_sha256=PACKAGE,
        fixture_hashes=pins(),
        reviewers=["unit test"],
        observations=rows,
        findings=[],
        change_requests=[],
        regressions_added=[],
        required_checks=["DT-F04.A1"],
    )
    path = review / "round.json"
    path.write_text(json.dumps(features), "utf8")
    return path, features


def test_real_round_contract_and_attestation_changes(scheduler, tmp_path):
    path, review = _packet_fixture(tmp_path, scheduler)
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "run")
    assert scheduler.check_round(tmp_path, 4, BUILD) == []
    assert scheduler.next_action(tmp_path, "c" * 64)[:2] == (4, "hold")
    planning = review["observations"]["DT-F06.A2"]
    planning_file = path.parent / planning["artifact"]
    original_planning = planning_file.read_bytes()
    later = json.loads(original_planning)
    later["captured_at"] += 1
    planning_file.write_text(json.dumps(later), "utf8")
    planning["sha256"] = digest(planning_file)
    path.write_text(json.dumps(review), "utf8")
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (4, "hold")
    planning_file.write_bytes(original_planning)
    planning["sha256"] = digest(planning_file)
    row = review["observations"]["#65"]
    file = path.parent / row["artifact"]
    original = json.loads(file.read_bytes())

    def hold():
        assert scheduler.next_action(tmp_path, BUILD)[:2] == (4, "hold")

    for patch in [
        {"reviewer": "somebody else"},
        {"role": "another role"},
        {"phase": 4},
        {"captured_at": scheduler._millis() + 60000},
        {"package_sha256": "c" * 64},
        {"generation": "foreign"},
        {"observed": {"result": "passed", "evidence": "missing decision"}},
        {"observed": {"result": "passed", "evidence": "explicit refusal", "approved": False}},
    ]:
        file.write_text(json.dumps(original | patch), "utf8")
        row["sha256"] = digest(file)
        path.write_text(json.dumps(review), "utf8")
        hold()
    file.write_text(json.dumps(original), "utf8")
    hold()
    row["sha256"] = digest(file)
    path.write_text(json.dumps(review), "utf8")
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "run")
    (tmp_path / "alias").hardlink_to(file)
    hold()
    (tmp_path / "alias").unlink()
    file.unlink()
    hold()
    del review["observations"]["#65"]
    path.write_text(json.dumps(review), "utf8")
    hold()
    path.write_text("{", "utf8")
    hold()


def test_rehashed_log_cannot_turn_a_failed_command_into_a_pass(scheduler, tmp_path, suite):
    _, _, acknowledge = suite
    acknowledge(4)
    scheduler.execute(tmp_path, 5, BUILD)
    acknowledge(5)
    marker = tmp_path / f"checks-5-{BUILD}.json"
    record = json.loads(marker.read_bytes())
    log = marker.with_suffix(".log")
    data = log.read_bytes()
    assert scheduler._end(0) in data
    log.write_bytes(data.replace(scheduler._end(0), scheduler._end(1), 1))
    record["log_sha256"] = digest(log)
    marker.write_text(json.dumps(record), "utf8")
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "failed")


def test_candidate_covers_saved_verification_inputs_and_loaded_rules(scheduler, tmp_path, monkeypatch):
    measurement = tmp_path / "docs/measurements/observations.json"
    measurement.parent.mkdir(parents=True)
    measurement.write_bytes(b"first")
    monkeypatch.setattr(scheduler, "ROOT", tmp_path)

    def git(*args):
        if args[0] == "branch":
            return b"main"
        assert "docs/measurements" in args and "docs/phase-reviews/waves-4-5" in args
        return b"docs/measurements/observations.json\0"

    monkeypatch.setattr(scheduler, "git", git)
    initial = scheduler.fingerprint()
    measurement.write_bytes(b"next")
    assert scheduler.fingerprint() != initial
    monkeypatch.setattr(scheduler, "_LOADED", {measurement: initial})
    with pytest.raises(ValueError, match="Restart"):
        scheduler.fingerprint()


def test_runner_does_not_replace_an_interrupted_or_reassigned_marker(scheduler, tmp_path, suite, monkeypatch):
    _, _, acknowledge = suite
    acknowledge(4)
    marker = tmp_path / f"checks-5-{BUILD}.json"
    previous = scheduler.subprocess.run

    def competing_command(*args, **kwargs):
        marker.write_bytes(b"external change")
        return previous(*args, **kwargs)

    monkeypatch.setattr(scheduler.subprocess, "run", competing_command)
    with pytest.raises(ValueError, match="marker changed"):
        scheduler.execute(tmp_path, 5, BUILD)
    assert marker.read_bytes() == b"external change"
    assert scheduler.next_action(tmp_path, BUILD)[:2] == (5, "failed")
