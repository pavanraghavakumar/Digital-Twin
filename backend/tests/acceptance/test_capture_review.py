"""Orchestrator-only tests in temporary directories. Never run a suite, watcher or approval."""

import importlib.util
import json
from pathlib import Path

import pytest

from aimi.core.verification import CRITERIA, blockers, digest, pins, product, read_round, verify_observation

BUILD = "a" * 64


@pytest.fixture
def runner(monkeypatch):
    path = Path(__file__).resolve().parents[3] / "tools/capture_review.py"
    monkeypatch.syspath_prepend(str(path.parent))
    spec = importlib.util.spec_from_file_location("capture_review", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module.wave_handoff, "fingerprint", lambda: BUILD)
    return module


# Local validator samples only. They have a reserved test generation and a fake candidate,
# never use the caller's output or environment and are never written to a review queue.
SAMPLES = {
    "DT-F07.A1": dict(delay_min=4, decision_link=True, report_links=True),
    "DT-F07.A2": dict(visible_at_decision=False, visible_later=True, note_preserved=True),
    "DT-F08.A1": dict(completed=["open", "report", "run", "decide"]),
    "DT-F08.A2": dict(restarted_offline=True, decision_xt=1800000, note_xt=1900000),
}


@pytest.fixture
def suite(tmp_path, runner, monkeypatch):
    destination = tmp_path / "engineering"
    commands = []
    for key in (
        "AIMI_ACCEPTANCE_RUN",
        "AIMI_BASE_URL",
        "AIMI_CAPTURE_BUILD",
        "PYTEST_ADDOPTS",
        "PYTEST_PLUGINS",
    ):
        monkeypatch.setenv(key, "inherited")

    def run(args, *, cwd, env, stdout, **kwargs):
        commands.append(args)
        assert cwd == runner.ROOT / "backend"
        assert env["AIMI_CAPTURE_BUILD"] == BUILD
        assert not {"AIMI_ACCEPTANCE_RUN", "AIMI_BASE_URL", "PYTEST_ADDOPTS", "PYTEST_PLUGINS"} & env.keys()
        assert Path(env["AIMI_ENGINEERING_CAPTURE"]) == destination
        assert "tests/test_execution_captures.py" in args
        stdout.write(b"unit-test transcript")
        for key, values in SAMPLES.items():
            body = dict(
                criterion=key,
                build=BUILD,
                generation="orchestration-unit-test",
                package_sha256=env["AIMI_CAPTURE_PACKAGE"],
                data_origin="synthetic",
                captured_at=int(env["AIMI_CAPTURE_START"]),
                observed=values,
            )
            file = destination / (key + ".json")
            file.write_text(json.dumps(body), encoding="utf8")
            row = dict(
                status="passed",
                reviewer="Automated engineering check",
                role="test process",
                generation=body["generation"],
                preconditions="Orchestration test",
                action="Validate packet",
                artifact=file.name,
                sha256=digest(file),
            )
            (destination / (key + ".observation")).write_text(json.dumps(row), encoding="utf8")
        return runner.subprocess.CompletedProcess(args, 0)

    monkeypatch.setattr(runner.subprocess, "run", run)
    return destination, commands


def test_engineering_output_is_verified_but_still_blocked(runner, suite, capsys):
    out, commands = suite
    runner.main(["--wave", "5", "--output", str(out)])
    status = json.loads(capsys.readouterr().out)
    assert status["status"] == "engineering_only"
    review = read_round(out / "round.json")
    report, _ = review
    assert report.phase == 4 and report.build == BUILD and report.fixture_hashes == pins()
    assert set(report.observations) == CRITERIA & product.PHASES[4]
    assert set(report.required_checks) == product.PHASES[4]
    for name in report.observations:
        verify_observation(review, name)
    summary = json.loads((out / "engineering.json").read_bytes())
    assert len(commands) == 1 and summary["command"] == commands[0][1:]
    assert summary["started_at"] == report.started_at <= summary["finished_at"]
    assert summary["log_sha256"] == digest(out / "pytest.log")
    assert summary["package_sha256"] == report.package_sha256
    assert summary["blockers"] == status["blockers"] == blockers(review)
    assert set(summary["missing"]) == product.PHASES[4] - report.observations.keys()
    assert "#76" in summary["missing"] and "#80" in summary["missing"]
    assert all(not key.startswith("#") for key in summary["measured"])
    original = digest(out / "round.json")
    with pytest.raises(FileExistsError):
        runner.capture(5, out)
    assert len(commands) == 1 and digest(out / "round.json") == original


@pytest.mark.parametrize(("wave", "suite_name"), [(4, "planning"), (5, "execution"), (6, "analysis")])
def test_only_requested_suite_runs_and_failure_never_publishes(
    runner, monkeypatch, tmp_path, wave, suite_name
):
    out = tmp_path / "failed"

    def command(args, **options):
        assert args[1:4] == ["-m", "pytest", f"tests/test_{suite_name}_captures.py"]
        options["stdout"].write(b"unit-test failure")
        return runner.subprocess.CompletedProcess(args, 2)

    monkeypatch.setattr(runner.subprocess, "run", command)
    with pytest.raises(ValueError, match="suite failed"):
        runner.capture(wave, out)
    assert (out / "pytest.log").read_bytes() == b"unit-test failure"
    assert not (out / "round.json").exists() and not (out / "engineering.json").exists()


@pytest.mark.parametrize(
    "problem",
    ["approval", "extra", "missing", "future", "stale", "mismatch", "role", "wrong-result", "linked"],
)
def test_refuses_incomplete_or_untrusted_output(runner, monkeypatch, suite, problem):
    out, _ = suite
    execute = runner.subprocess.run

    def corrupt(*args, **kwargs):
        result = execute(*args, **kwargs)
        artifact = out / "DT-F07.A1.json"
        supplied = out / "DT-F07.A1.observation"
        row = json.loads(supplied.read_bytes())
        data = json.loads(artifact.read_bytes())
        if problem == "missing":
            supplied.unlink()
        elif problem == "approval":
            (out / "#76.observation").write_text("{}", encoding="utf8")
        elif problem == "extra":
            data["approved"] = True
        elif problem == "future":
            data["captured_at"] += 1_000_000
        elif problem == "stale":
            data["captured_at"] -= 1
        elif problem == "mismatch":
            data["build"] = "other"
        elif problem == "role":
            row["role"] = "product owner"
        elif problem == "wrong-result":
            data["observed"]["delay_min"] = 0
        elif problem == "linked":
            (out.parent / "external").hardlink_to(artifact)
        if problem not in {"missing", "approval", "linked"}:
            artifact.write_text(json.dumps(data), encoding="utf8")
            row["sha256"] = digest(artifact)
            supplied.write_text(json.dumps(row), encoding="utf8")
        return result

    monkeypatch.setattr(runner.subprocess, "run", corrupt)
    with pytest.raises(ValueError):
        runner.capture(5, out)
    assert not (out / "round.json").exists()


@pytest.mark.parametrize("change", ["source", "fixtures"])
def test_reject_changed_inputs(runner, suite, monkeypatch, change):
    out, _ = suite
    if change == "source":
        values = iter([BUILD, "b" * 64])
        monkeypatch.setattr(runner.wave_handoff, "fingerprint", lambda: next(values))
    else:
        inputs = runner._fixtures()
        values = iter([inputs, (*inputs[:-1], {})])
        monkeypatch.setattr(runner, "_fixtures", lambda: next(values))
    with pytest.raises(ValueError, match="changed during execution"):
        runner.capture(5, out)
    assert not (out / "round.json").exists()


def test_identity_is_portable_and_commits_to_each_path_and_byte(runner, monkeypatch, tmp_path):
    import shutil

    root = tmp_path / "copy"
    for name in ("EX-NORTH-01", "EX-YARD-01", "acceptance", "db"):
        shutil.copytree(runner.ROOT / "fixtures" / name, root / "fixtures" / name)
    actual = runner._fixtures()
    monkeypatch.setattr(runner, "ROOT", root)
    assert runner._fixtures() == actual
    fixture = root / "fixtures/EX-NORTH-01/records.json"
    fixture.write_bytes(fixture.read_bytes() + b" ")
    amended = runner._fixtures()
    assert amended[2] != actual[2]
    fixture.rename(fixture.with_name("records-renamed.json"))
    assert runner._fixtures()[2] != amended[2]


def test_no_watch_queue_candidates_or_approval_mode(runner, monkeypatch, tmp_path):
    root = tmp_path / "workspace"
    queue = root / "artifacts/wave-handoff"
    monkeypatch.setattr(runner, "ROOT", root)
    monkeypatch.setattr(runner.wave_handoff, "QUEUE", queue)

    def unexpected():
        pytest.fail("No process should be started for an unsafe destination.")

    monkeypatch.setattr(runner.wave_handoff, "fingerprint", unexpected)
    for path in (
        queue / "wave-5",
        root / "tools/measure",
        root / "docs/measurements/new",
        root / "backend/tests",
    ):
        with pytest.raises(ValueError):
            runner.capture(5, path)
    for relative in ("artifacts/engineering-reviews/new", "docs/test-rounds/engineering/new"):
        assert runner._destination(root / relative) == root / relative
    for arg in ("--watch", "--approve", "--once"):
        with pytest.raises(SystemExit):
            runner.main(["--wave", "4", "--output", str(tmp_path / "new"), arg])
    with pytest.raises(ValueError):
        runner.capture(7, tmp_path / "new")
    assert not root.exists()


def test_complete_capture_runs_four_suites_and_refuses_partial_success(runner, monkeypatch, tmp_path):
    out = tmp_path / "all-features"
    calls = []

    def empty_success(args, **options):
        calls.append(args)
        assert args[3:7] == [
            "tests/test_picture_captures.py",
            "tests/test_planning_captures.py",
            "tests/test_execution_captures.py",
            "tests/test_analysis_captures.py",
        ]
        assert "AIMI_ACCEPTANCE_RUN" not in options["env"]
        return runner.subprocess.CompletedProcess(args, 0)

    monkeypatch.setenv("AIMI_ACCEPTANCE_RUN", "preexisting-round.json")
    monkeypatch.setattr(runner.subprocess, "run", empty_success)
    with pytest.raises(SystemExit):
        runner.main(["--wave", "4", "--all-features", "--output", str(out)])
    assert not out.exists()
    with pytest.raises(ValueError, match="Missing or unexpected capture files"):
        runner.capture_features(out)
    assert len(calls) == 1
    assert not (out / "round.json").exists()
    assert not (out / "engineering.json").exists()
