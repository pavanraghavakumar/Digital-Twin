"""Fault injection for one Playwright study. No test switches in the application."""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from aimi.worker import __main__ as worker
from aimi.worker.queue import claim, finish


def claim_with_failure(db):
    # Exercise the same leases, backoff, terminal publication and subsequent
    # operator retry as a computation failure. Do not alter any input or result.
    job = claim(db)
    if job is not None and job.kind == "dt.run":
        run_id = json.loads(job.payload_json)["run_id"]
        original = db.execute(
            """SELECT 1 FROM dt_run r JOIN dt_case c ON c.id=r.case_id
               JOIN dt_option_version v ON v.id=r.option_version_id
               JOIN dt_option o ON o.id=v.option_id
               WHERE r.id=? AND r.batch_id IS NOT NULL AND r.retry_of_run_id IS NULL
                   AND c.case_no=5 AND o.name='Lean'""",
            (run_id,),
        ).fetchone()
        if original:
            finish(db, job, failed=True)
            return None
    return job


if __name__ == "__main__":
    if os.environ.get("AIMI_E2E_RETRY") != "1":
        raise SystemExit("Requires the isolated retry test.")
    worker.claim = claim_with_failure
    worker.main()
