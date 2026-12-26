"""Local, sequential verification of Waves 4 to 7. Human release decisions remain external."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from aimi.core.verification import _json, blockers, product, read_round  # noqa: E402

PYTHON = sys.executable
QUEUE = ROOT / "artifacts" / "wave-handoff"


def _digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


# The watcher imports these rules only once. Never attest a changed on-disk
# implementation while still applying a previous version in this process.
_LOADED = {
    path: _digest(path)
    for path in (
        Path(__file__).resolve(),
        Path(product.__file__),
        Path(product.__file__).with_name("__init__.py"),
    )
}


def _local(directory, relative):
    name = Path(relative)
    if name.anchor or not name.parts or ".." in name.parts:
        raise ValueError("Evidence must be local to the review folder.")
    parent = directory
    for part in name.parts:
        if parent.is_symlink() or parent.is_junction():
            raise ValueError("Review linked directories before verification.")
        parent = parent / part
    if parent.is_symlink() or parent.is_junction():
        raise ValueError("Review linked files before verification.")
    return parent


def _regular(path):
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError("A local regular file is required.")
    return path


def _millis():
    return time.time_ns() // 1_000_000


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def fingerprint():
    if git("branch", "--show-current").strip() != b"main":
        raise ValueError("Only the existing main checkout can run the handoff.")
    if any(_digest(p) != pin for p, pin in _LOADED.items()):
        raise ValueError("Restart the local runner after changing its review rules.")
    paths = sorted(
        set(
            git(
                "ls-files",
                "-co",
                "--exclude-standard",
                "-z",
                "--",
                "backend",
                "frontend",
                "tools",
                "fixtures",
                "contracts",
                # These captured inputs are consumed by verify_wave45 and
                # verify_product. Changing them changes the checked revision.
                "docs/phase-reviews/waves-4-5",
                "docs/measurements",
                "documentation/IMPLEMENTATION_WAVES.md",
            ).split(b"\0")
        )
        - {b""}
    )
    digest = hashlib.sha256()
    for raw in paths:
        path = _local(ROOT, os.fsdecode(raw))
        digest.update(raw + b"\0")
        if not path.is_file():
            digest.update(b"removed\0")
            continue
        with path.open("rb") as src:
            digest.update(hashlib.file_digest(src, "sha256").digest())
    return digest.hexdigest()


def _packet(directory, wave, candidate):
    path = _local(directory, Path(f"wave-{wave}") / "round.json")
    if not path.is_file():
        raise ValueError(f"Wave {wave} review evidence pending")
    pin = _digest(_regular(path))
    capture = read_round(path)
    report, root = capture
    if report.build != candidate or report.phase != wave - 1:
        raise ValueError(f"Wave {wave} report names another candidate or phase")
    if not 0 < report.started_at <= _millis():
        raise ValueError(f"Wave {wave} has an invalid review start")
    # Reject linked captures before the shared validator opens any of them.
    for row in report.observations.values():
        if row.artifact:
            _regular(_local(root, row.artifact))
    errors = blockers(capture)
    if errors:
        return errors, None
    latest = report.started_at
    approvals = []
    for criterion, row in report.observations.items():
        evidence = _json(_regular(_local(root, row.artifact)), row.sha256)
        stamp = evidence.get("captured_at")
        if type(stamp) is not int or not report.started_at <= stamp <= _millis():
            raise ValueError(f"{criterion} capture is outside the review period")
        # The existing format places attestation in the round. If an artifact
        # repeats identity/role metadata it must agree with that assignment.
        for name, expected in (("reviewer", row.reviewer), ("role", row.role), ("phase", report.phase)):
            if name in evidence and (
                type(evidence[name]) is not type(expected) or evidence[name] != expected
            ):
                raise ValueError(f"{criterion} has conflicting {name} metadata")
        if criterion.startswith("#") and criterion in product.PHASES[report.phase]:
            approvals.append(stamp)
        latest = max(latest, stamp)
    if wave == 4 and approvals and min(approvals) < latest:
        raise ValueError("#65 approval predates its planning evidence")
    if not approvals or _digest(_regular(path)) != pin:
        raise ValueError(f"Wave {wave} review was incomplete or changed while being checked")
    # The report pins the actual bytes of every observation via row.sha256.
    return [], (pin, report.package_sha256, latest, min(approvals))


def check_round(directory, wave, candidate):
    """Inspect one existing test-round packet without making a release decision."""
    try:
        return _packet(directory, wave, candidate)[0]
    except ValueError, OSError, RecursionError:
        return [f"Wave {wave} review evidence pending or invalid"]


def _marker(directory, wave, candidate):
    return _local(directory, f"checks-{wave}-{candidate}.json")


def _summary(record):
    return ("\nLocal verification result " + json.dumps(record, sort_keys=True) + "\n").encode()


def _start(args):
    return ("Running " + json.dumps(args) + "\n").encode()


def _end(code):
    return ("\nLocal command returned " + str(code) + "\n").encode()


def _receipt(marker, wave, candidate, inputs, earliest):
    proof = _json(_regular(marker))
    log = _regular(_local(marker.parent, marker.with_suffix(".log").name))
    log_pin = proof.pop("log_sha256", None)
    if not isinstance(log_pin, str) or _digest(log) != log_pin:
        raise ValueError("Missing or changed local verification log.")
    for field in ("started", "finished"):
        if not isinstance(proof.get(field), str):
            raise ValueError("Missing local verification times.")
    started = datetime.fromisoformat(proof["started"])
    finished = datetime.fromisoformat(proof["finished"])
    if (
        started.tzinfo is None
        or finished.tzinfo is None
        or started > finished
        or int(started.timestamp() * 1000) < earliest
        or int(finished.timestamp() * 1000) > _millis()
    ):
        raise ValueError("Invalid local verification times.")
    expected = dict(
        wave=wave,
        candidate=candidate,
        started=proof["started"],
        finished=proof["finished"],
        inputs_sha256=inputs,
        commands=list(commands(wave)),
        output_bytes=proof.get("output_bytes"),
        exit_code=0,
    )
    # Compare canonical JSON, avoiding Python's False == 0 and True == 1.
    footer = _summary(expected)
    if _summary(proof) != footer or log.stat().st_size <= len(footer):
        raise ValueError("Incomplete or inconsistent verification record.")
    sizes = expected["output_bytes"]
    if not isinstance(sizes, list) or len(sizes) != len(expected["commands"]):
        raise ValueError("Missing verification command results.")
    with log.open("rb") as stream:
        for args, size in zip(expected["commands"], sizes, strict=True):
            prefix = _start(args)
            if (
                type(size) is not int
                or not 0 <= size <= log.stat().st_size
                or stream.read(len(prefix)) != prefix
            ):
                raise ValueError("Missing verification command.")
            stream.seek(size, os.SEEK_CUR)
            if stream.read(len(_end(0))) != _end(0):
                raise ValueError("Missing successful command result.")
        if stream.read(len(footer) + 1) != footer:
            raise ValueError("Verification log does not match this result.")
    return int(finished.timestamp() * 1000), log_pin


def _inspect(directory, candidate, before=None):
    if not re.fullmatch(r"[0-9a-f]{64}", candidate):
        raise ValueError("Use the complete working-tree candidate digest.")
    # A downstream result must bind the same inputs, including the exact reports
    # and earlier local suite logs. A repaired packet invalidates old descendants.
    chain = hashlib.sha256(candidate.encode("ascii"))
    package = None
    latest = 0
    for wave in range(4, 8):
        if before == wave:
            return wave, "run", [], chain.hexdigest()
        if wave > 4:
            try:
                marker = _marker(directory, wave, candidate)
                if os.path.lexists(marker.with_suffix(".tmp")):
                    raise ValueError("Interrupted verification.")
                if not os.path.lexists(marker):
                    if os.path.lexists(marker.with_suffix(".log")):
                        raise ValueError("Previous log not yet retained.")
                    return wave, "run", [], chain.hexdigest()
                finished, log_pin = _receipt(marker, wave, candidate, chain.hexdigest(), latest)
            except ValueError, OSError, OverflowError, RecursionError:
                return wave, "failed", [f"Inspect Wave {wave} marker and log before retrying"], None
            chain.update(bytes.fromhex(log_pin))
        try:
            errors, packet = _packet(directory, wave, candidate)
        except ValueError, OSError, RecursionError:
            return wave, "hold", [f"Wave {wave} review evidence pending or invalid"], None
        if errors:
            return wave, "hold", errors, None
        pin, package_pin, latest, approved = packet
        if wave > 4 and (package_pin != package or approved < finished):
            return (
                wave,
                "hold",
                [f"Wave {wave} approval predates its checks or names a different package"],
                None,
            )
        package = package_pin
        chain.update(bytes.fromhex(pin))
    return 7, "reviewed", [], chain.hexdigest()


def next_action(directory, candidate):
    return _inspect(directory, candidate)[:3]


def commands(wave):
    if wave == 5:
        yield ["tools/verify_wave45.py"]
        yield ["tools/essential_rehearsal.py"]
        yield ["tools/check.py", "smoke"]
    elif wave == 6:
        for stage in ("backend", "frontend", "packages", "smoke"):
            yield ["tools/check.py", stage]
        yield ["tools/scale_information.py", "--burst", "--seconds", "60"]
        yield ["tools/measure_simulation.py", "--output", str(QUEUE / "wave-6-trials")]
    elif wave == 7:
        yield ["tools/check.py", "all"]
        yield ["tools/verify_product.py"]
    else:
        raise ValueError("Unsupported handoff")


def execute(directory, wave, candidate):
    # Use the launcher's OS lock across candidates. An interrupted owner loses
    # the lock automatically, but its failure marker still requires inspection.
    from aimi.cli.demo import locked

    if wave not in (5, 6, 7):
        raise ValueError("Unsupported handoff")
    lock = _local(directory, "launcher.lock")
    if os.path.lexists(lock):
        _regular(lock)
    with locked(directory):
        marker = _marker(directory, wave, candidate)
        if any(os.path.lexists(marker.with_suffix(ext)) for ext in (".json", ".tmp", ".log")):
            raise FileExistsError("Retain the previous verification record and log before retrying.")
        current, state, _, inputs = _inspect(directory, candidate)
        if (current, state) != (wave, "run") or fingerprint() != candidate:
            raise ValueError("Review prerequisites or candidate changed before handoff.")
        _run(directory, wave, candidate, inputs, marker)


def _run(directory, wave, candidate, inputs, marker):
    def verify_inputs():
        prior = _inspect(directory, candidate, before=wave)
        if prior[3] != inputs or fingerprint() != candidate:
            raise ValueError("Review prerequisites or candidate changed during verification.")

    started = datetime.now(UTC).isoformat()
    record = dict(
        wave=wave,
        candidate=candidate,
        started=started,
        inputs_sha256=inputs,
        commands=[],
        output_bytes=[],
        exit_code=None,
    )
    with marker.open("x", encoding="utf8") as pending:
        json.dump(record, pending)
        pending.flush()
        os.fsync(pending.fileno())
    reservation = _digest(_regular(marker))
    code = 1
    log = marker.with_suffix(".log")
    with log.open("xb") as output:
        try:
            for args in commands(wave):
                verify_inputs()
                record["commands"].append(args)
                output.write(_start(args))
                output.flush()
                beginning = output.tell()
                environment = {**os.environ, "PYTHONPATH": str(ROOT / "backend"), "PYTHONUTF8": "1"}
                for name in ("AIMI_BASE_URL", "PYTEST_ADDOPTS", "AIMI_ACCEPTANCE_RUN"):
                    environment.pop(name, None)
                environment.update(
                    AIMI_LANTERN_REALTIME="1",
                    AIMI_PROFILE_SYNC="1" if wave >= 6 else "0",
                    AIMI_PROFILE_SAMPLES="20",
                )
                result = subprocess.run(
                    [PYTHON, *args], cwd=ROOT, stdout=output, stderr=subprocess.STDOUT, env=environment
                )
                record["output_bytes"].append(output.seek(0, os.SEEK_END) - beginning)
                output.write(_end(result.returncode))
                if result.returncode:
                    code = result.returncode
                    break
            else:
                verify_inputs()
                code = 0
        finally:
            record.update(finished=datetime.now(UTC).isoformat(), exit_code=code)
            output.write(_summary(record))
            output.flush()
            os.fsync(output.fileno())
            record["log_sha256"] = _digest(log)
            pending = marker.with_suffix(".tmp")
            with pending.open("x", encoding="utf8") as stream:
                json.dump(record, stream, indent=2)
                stream.flush()
                os.fsync(stream.fileno())
            if _digest(_regular(marker)) != reservation:
                raise ValueError("Verification marker changed during the run. Inspect both files.")
            pending.replace(marker)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--watch", action="store_true", help="Run eligible checks on this machine as reviews arrive."
    )
    mode.add_argument("--once", action="store_true", help="Run at most one eligible suite.")
    args = parser.parse_args()
    QUEUE.mkdir(parents=True, exist_ok=True)
    previous = None
    while True:
        if args.watch and (QUEUE / "stop").is_file():
            print("Stopped by local operator.", flush=True)
            return 0
        try:
            candidate = fingerprint()
            wave, state, reasons = next_action(QUEUE, candidate)
            info = dict(wave=wave, state=state, candidate=candidate, blockers=reasons)
            if info != previous:
                print(json.dumps(info), flush=True)
                previous = info
            if state == "run" and (args.watch or args.once):
                execute(QUEUE, wave, candidate)
                if args.watch:
                    continue
                wave, state, reasons = next_action(QUEUE, candidate)
                print(json.dumps(dict(wave=wave, state=state, blockers=reasons)), flush=True)
            if state == "reviewed" or not args.watch:
                return int(state == "failed")
        except (ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as exc:
            if not args.watch:
                raise
            # Evidence may be arriving. Never run on a partial packet or another branch.
            issue = type(exc).__name__
            if previous != issue:
                print("HOLD. Check the branch and review packet.", issue, flush=True)
                previous = issue
        time.sleep(300)


if __name__ == "__main__":
    raise SystemExit(main())
