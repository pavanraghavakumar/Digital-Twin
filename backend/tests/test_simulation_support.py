"""Reusable planning API fixture. Exercise reports, roles and snapshots are real."""

from uuid import uuid4

import pytest
from test_admin_support import NOW
from test_picture import Exercise, package, stamp

from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


@pytest.fixture
def planning(runtime):
    x = Exercise(*runtime[:2], package())
    x.step(0, 24)
    conflict = x.request("/conflicts")["items"][0]
    assumed = x.request(
        f"/records/{x.record()['id']}/assumptions",
        {
            "field_code": "availability",
            "value": "known_available",
            "reason": "Only the car park is closed.",
            "conflict_id": conflict["id"],
        },
    )
    x.step(24, 30)
    x.restricted = x.request("/baselines", {"name": "Restricted 09:30", "assumption_ids": []})
    x.ready = x.request("/baselines", {"name": "Readiness 09:30", "assumption_ids": [assumed["id"]]})
    x.objective = x.request("/objectives")["items"][0]
    x.current = x.request("/options")["items"][0]
    x.conditions = dict(baseline_id=x.ready["id"], objective_id=x.objective["id"], horizon_xt=stamp(90))
    x.run_body = dict(x.conditions, option_version_id=x.current["head"]["id"])
    return x


def queue(x, body=None, *, path="/runs", key=None):
    response = x.client.post(
        x.base + path,
        json=x.run_body if body is None else body,
        headers={"Idempotency-Key": key or str(uuid4())},
    )
    assert response.status_code == 202, response.text[:1200]
    result = response.json()
    assert result["generation"] == x.g and result["data_origin"] == "synthetic"
    assert result["status"] == "queued" and result["activities"] == []
    return result


def run(x, body=None, *, path="/runs", pool=None):
    key = queue(x, body, path=path)["id"]
    job = claim(x.db, now=lambda: NOW)
    assert job.kind == "dt.run" and job.generation == x.g
    status = x.request(f"/runs/{key}")
    assert status["status"] == "running" and not status["can_repeat"]
    result = (
        pool.submit(evaluate, job.kind, job.payload_json).result(timeout=60)
        if pool
        else evaluate(job.kind, job.payload_json)
    )
    assert finish(x.db, job, result, now=lambda: NOW + 1) == "succeeded"
    return x.request(f"/runs/{key}")
