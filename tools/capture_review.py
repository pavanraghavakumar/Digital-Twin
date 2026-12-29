"""Measure one wave or all features on disposable fixtures. No engineering capture authorizes a handoff."""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import wave_handoff

from aimi.core.verification import (
    CRITERIA,
    DEPENDENCIES,
    Observation,
    Round,
    _json,
    blockers,
    pins,
    product,
    registry,
    verify_observation,
)

ROOT = wave_handoff.ROOT
SUITES = {4: "test_planning_captures.py", 5: "test_execution_captures.py", 6: "test_analysis_captures.py"}
FEATURE_SUITES = ("test_picture_captures.py", *SUITES.values())
REVIEWER = "Automated engineering check"


def _millis():
    return time.time_ns() // 1_000_000


def _destination(path):
    """Keep incomplete measurements outside both the review queue and the candidate inputs."""
    absolute = Path(path).absolute()
    target = wave_handoff._local(Path(absolute.anchor), absolute.relative_to(absolute.anchor))
    allowed = (ROOT / "artifacts/engineering-reviews", ROOT / "docs/test-rounds/engineering")
    if target.is_relative_to(wave_handoff.QUEUE) or (
        target.is_relative_to(ROOT) and not any(target.is_relative_to(p) for p in allowed)
    ):
        raise ValueError(
            "Use artifacts/engineering-reviews, docs/test-rounds/engineering or an external folder."
        )
    if os.path.lexists(target):
        raise FileExistsError("Keep the original capture. Choose a new output directory.")
    return target


def _fixtures():
    """A common identity across all three suites, independent of timestamps and host path."""
    root = ROOT / "fixtures"
    hashes = pins()
    paths = [root / "acceptance" / name for name in hashes] + [root / "db/evidence.sql"]
    # The planning fixture's ordinary demo installation materializes both exercises.
    for code in ("EX-NORTH-01", "EX-YARD-01"):
        folder = wave_handoff._local(root, code)
        if not (folder / "exercise.json").is_file():
            raise ValueError("Missing synthetic exercise " + code)
        for path in folder.rglob("*"):
            checked = wave_handoff._local(root, path.relative_to(root))
            if not checked.is_dir():
                paths.append(checked)
    inventory = {}
    for path in paths:
        relative = path.relative_to(root).as_posix()
        file = wave_handoff._regular(wave_handoff._local(root, relative))
        inventory[relative] = wave_handoff._digest(file)
    if any(inventory["acceptance/" + name] != value for name, value in hashes.items()):
        raise ValueError("Acceptance inputs changed while hashing.")
    spec = _json(root / "acceptance/inputs.json", hashes["inputs.json"])
    if spec["data_origin"] != "synthetic" or spec["package"] != "EX-VERIFY":
        raise ValueError("Only the synthetic EX-VERIFY fixture is supported.")
    manifest = json.dumps(inventory, separators=(",", ":"), sort_keys=True).encode()
    return hashes, spec["version"], hashlib.sha256(manifest).hexdigest(), inventory


def _run(suites, directory, build, package, started):
    paths = ["tests/" + name for name in suites]
    command = ["-m", "pytest", *paths, "-q", "--tb=short", "-p", "no:cacheprovider"]
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AIMI_", "PYTEST_"))}
    env.update(
        PYTHONPATH=str(ROOT / "backend"),
        PYTHONUTF8="1",
        AIMI_ENGINEERING_CAPTURE=str(directory),
        AIMI_CAPTURE_BUILD=build,
        AIMI_CAPTURE_PACKAGE=package,
        AIMI_CAPTURE_START=str(started),
    )
    with (directory / "pytest.log").open("xb") as log:
        result = subprocess.run(
            [sys.executable, *command],
            cwd=ROOT / "backend",
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
    if result.returncode:
        raise ValueError(f"Capture suite failed ({result.returncode}). Inspect {directory / 'pytest.log'}.")
    return command


def _observation(directory, identifier, start, end):
    def local(suffix):
        return wave_handoff._regular(wave_handoff._local(directory, identifier + suffix))

    row = Observation.model_validate(_json(local(".observation")))
    if (
        row.reviewer != REVIEWER
        or row.role != "test process"
        or row.status != "passed"
        or row.artifact != identifier + ".json"
        or row.reason is not None
    ):
        raise ValueError(f"{identifier} requires a measurement from the test process.")
    capture = _json(local(".json"), row.sha256)
    if set(capture) != {
        "criterion",
        "build",
        "package_sha256",
        "data_origin",
        "captured_at",
        "observed",
        "generation",
    }:
        raise ValueError(f"{identifier} has unexpected capture metadata.")
    when = capture["captured_at"]
    if type(when) is not int or not start <= when <= end:
        raise ValueError(f"{identifier} measurement is outside this run.")
    return row


def capture(wave, output):
    if wave not in SUITES:
        raise ValueError("Choose Wave 4, 5 or 6.")
    phase = wave - 1
    return _collect(output, wave, phase, product.PHASES[phase], (SUITES[wave],))


def capture_features(output):
    """Re-run every feature in one process against one fresh candidate, including F01–F03."""
    spec = registry()
    required = (
        CRITERIA
        | product.PHASES[6]
        | set(DEPENDENCIES)
        | set(spec["demo_and_regression"])
        | set(spec["screens"])
        | {"offline-laptop", "restart", "walkthrough-and-reset", "full-clean-repeat"}
    )
    return _collect(output, None, 6, required, FEATURE_SUITES)


def _collect(output, wave, phase, required, suites):
    directory = _destination(output)
    measured = sorted(CRITERIA & required)
    if not measured or not required - set(measured):
        raise ValueError("Expected both measured criteria and outstanding review checks.")
    build = wave_handoff.fingerprint()
    inputs = _fixtures()
    hashes, version, package, inventory = inputs
    directory.mkdir(parents=True, exist_ok=False)
    started = _millis()
    command = _run(suites, directory, build, package, started)
    finished = _millis()
    expected = {"pytest.log"} | {k + ext for k in measured for ext in (".json", ".observation")}
    if {item.name for item in directory.iterdir()} != expected:
        raise ValueError("Missing or unexpected capture files. Review or approval inputs are prohibited.")
    rows = {key: _observation(directory, key, started, finished) for key in measured}
    report = Round(
        build=build,
        phase=phase,
        started_at=started,
        package_version=version,
        package_sha256=package,
        fixture_hashes=hashes,
        reviewers=[REVIEWER],
        observations=rows,
        findings=[],
        change_requests=[],
        regressions_added=[],
        required_checks=sorted(required),
    )
    for key in measured:
        verify_observation((report, directory), key)
    holds = blockers((report, directory))
    if not holds:
        raise ValueError("Engineering output cannot satisfy a release review.")
    if wave_handoff.fingerprint() != build or _fixtures() != inputs:
        raise ValueError("Source or fixture changed during execution. Retain the evidence and run again.")
    summary = dict(
        status="engineering_only",
        message="Automated measurements only. Separate review and outstanding checks are required.",
        wave=wave,
        phase=phase,
        build=build,
        started_at=started,
        finished_at=finished,
        command=command,
        log_sha256=wave_handoff._digest(wave_handoff._regular(wave_handoff._local(directory, "pytest.log"))),
        package_sha256=package,
        fixture_files=inventory,
        measured=measured,
        missing=sorted(required - set(measured)),
        blockers=holds,
    )
    with (directory / "engineering.json").open("x", encoding="utf8") as f:
        json.dump(summary, f, indent=2, sort_keys=True)
    # Publish the schema-compatible round last. Any earlier failure leaves diagnostics only.
    with (directory / "round.json").open("x", encoding="utf8") as f:
        f.write(report.model_dump_json(indent=2))
    return summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--wave", type=int, choices=tuple(SUITES))
    group.add_argument("--all-features", action="store_true", help="Measure all 20 criteria, retaining review holds")
    parser.add_argument(
        "--output", type=Path, required=True, help="New engineering folder outside handoff inputs"
    )
    args = parser.parse_args(argv)
    try:
        result = capture_features(args.output) if args.all_features else capture(args.wave, args.output)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
    print(
        json.dumps(
            {k: result[k] for k in ("status", "wave", "build", "measured", "missing", "blockers")}, indent=2
        )
    )


if __name__ == "__main__":
    main()
