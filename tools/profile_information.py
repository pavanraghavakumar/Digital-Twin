"""Reproducible in-process ingestion profile. Use scale_information.py for the HTTP rate gate."""

import json
import sys
import time
from contextlib import ExitStack
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from scale_information import Receipts, rows, timed

from aimi.core.http.operations import utc_iso

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from tests.test_wave3 import Demo  # noqa: E402


def trial(home, *, groups=4):
    """Measure the actual ASGI stack including auth, validation, WAL and response decoding."""
    samples = []
    ledger = Receipts()
    with ExitStack() as stack:
        demo = Demo(stack, home / "aimi.sqlite")
        user = SimpleNamespace(north=demo.north, web=demo.http)
        source = timed(
            user, "sources", dict(code="OFFICE", name="Intake profile", adapter="operator_v1", trust=90)
        )[0]
        generation = user.north["generation"]
        for label in ("new", "refresh", "mixed"):
            for group in range(groups):
                demo.stamp += 1000
                items = rows(source["id"], group * 1000, 1000, label)
                observed = utc_iso(demo.stamp)
                for i, item in enumerate(items):
                    item["observed_at"] = observed
                    if label == "mixed" and i % 5 == 0:
                        item["values"].update(area="D", capacity=group * 1000 + i)
                start = time.process_time_ns()
                reply, cuts = timed(user, "reports", dict(reports=items), 1)
                cpu = (time.process_time_ns() - start) / 1e6
                assert reply["accepted"] == 1000 and not reply["duplicated"] and not reply["quarantined"]
                ledger.remember(reply)
                samples.append(dict(workload=label, process_cpu_ms=cpu, **cuts))
        summary = timed(user, "snapshot?limit=25")[0]
        assert summary["total"] == 1000 * groups and summary["seq"] == 3000 * groups + 1
        assert {a["area"]: a["total"] for a in summary["areas"]} == {
            "A": 320 * groups,
            "B": 280 * groups,
            "C": 200 * groups,
            "D": 200 * groups,
        }
    reconciled = ledger.verify(home, generation, source["id"], groups * 1000)
    files = [
        *sorted((ROOT / "backend/aimi/dt/information").glob("*.py")),
        ROOT / "backend/aimi/dt/access.py",
        ROOT / "backend/aimi/core/http/operations.py",
        ROOT / "tools/scale_information.py",
        Path(__file__).resolve(),
    ]
    return dict(
        scope="In-process developer profile. Includes the client and server on one CPU clock. No transport rate claim.",
        sha256={p.relative_to(ROOT).as_posix(): sha256(p.read_bytes()).hexdigest() for p in files},
        samples=samples,
        reconciled=reconciled,
        total_cpu_ms=sum(row["process_cpu_ms"] for row in samples),
        total_wall_ms=sum(row["http"] for row in samples),
    )


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable assertions for receipt verification.")
    with TemporaryDirectory() as folder:
        print(json.dumps(trial(Path(folder)), indent=2))
