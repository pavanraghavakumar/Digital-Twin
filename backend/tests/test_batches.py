"""Paired samples, selective retry, cancellation and verified North Hall results."""

from uuid import uuid4

import pytest
from test_admin_support import NOW
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_picture import stamp
from test_simulation_support import planning as planning

from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


def accepted(x, path, body, key=None, version=1):
    r = x.client.post(
        x.base + path, json=body, headers={"Idempotency-Key": key or str(uuid4()), "If-Match": f'"{version}"'}
    )
    assert r.status_code == 202, r.text[:900]
    return r.json()


def candidates(x):
    options = x.request("/option-generations", x.conditions)["options"]
    cases = x.request("/case-sets")["items"][0]
    return dict(x.conditions, case_set_id=cases["id"], option_version_ids=[v["head"]["id"] for v in options])


def drain(x):
    count = 0
    while job := claim(x.db, now=lambda: NOW):
        assert finish(x.db, job, evaluate(job.kind, job.payload_json), now=lambda: NOW + 1) == "succeeded"
        count += 1
    return count


def test_dt_f09_a1(planning):
    x = planning
    submit = candidates(x)
    key = str(uuid4())
    posted = accepted(x, "/batches", submit, key=key)
    assert accepted(x, "/batches", submit, key=key) == posted
    url = f"/batches/{posted['id']}"
    assert x.request(url)["pending"] == 10
    assert x.request(url + "/analysis")["alternatives"][0]["attainment"]["label"] == "No evaluated cases"
    assert drain(x) == 10
    analysis = x.request(url + "/analysis")
    assert analysis["evaluated"] == 10 and analysis["finished"]
    fast, lean = analysis["alternatives"]
    assert [p["name"] for p in [fast, lean]] == ["Fast", "Lean"]
    assert [p["attainment"]["label"] for p in [fast, lean]] == [
        "Met in 5 of 5 tested cases",
        "Met in 3 of 5 tested cases",
    ]
    assert [v["completion_xt"] for v in analysis["cells"]] == [
        stamp(t) for t in (50, 55, 52, 57, 55, 60, 56, 61, 57, 62)
    ]
    assert [v["staff_min"] for v in analysis["cells"]] == [120, 75, 128, 79, 140, 85, 144, 87, 148, 89]
    assert analysis["pairs"][0]["only_reference_met"] == 2
    assert analysis["pairs"][0]["finish_delta_min"]["median"] == 5
    assert fast["plan"]["earliest_xt"] == stamp(50)
    assert lean["plan"]["latest_xt"] == stamp(62)
    assert x.request(f"/case-sets/{submit['case_set_id']}")["frozen_at"]


def _changed(code, minutes):
    return dict(kind="duration", code=code, minutes=minutes)


def _fixed(x):
    return x.request(
        "/case-sets",
        dict(
            name="Boundary",
            cases=[
                dict(name="No report", changes=[_changed("REPORT", 25)]),
                dict(name="Complete", changes=[_changed("INSPECT", 5)]),
                dict(name="Retry", changes=[_changed("INSPECT", 1)]),
            ],
        ),
    )


def fail(x, run_id):
    import json

    while job := claim(x.db, now=lambda: NOW):
        if json.loads(job.payload_json)["run_id"] != run_id:
            finish(x.db, job, evaluate(job.kind, job.payload_json), now=lambda: NOW + 1)
        else:
            assert finish(x.db, job, failed=True, now=lambda: NOW) == "queued"
    for at, status in ((NOW + 1000, "queued"), (NOW + 3000, "failed")):
        next_job = claim(x.db, now=lambda t=at: t)
        assert json.loads(next_job.payload_json)["run_id"] == run_id
        assert finish(x.db, next_job, failed=True, now=lambda t=at: t) == status


def test_completed_activity_ranges_include_incomplete_runs(planning):
    x = planning
    body = candidates(x)
    fast = body["option_version_ids"][0]
    batch = accepted(
        x,
        "/batches",
        dict(body, case_set_id=_fixed(x)["id"], horizon_xt=stamp(60), option_version_ids=[fast]),
    )
    url = f"/batches/{batch['id']}/analysis"
    pending = x.request(url)
    fail(x, pending["cells"][-1]["run_id"])
    result = x.request(url)
    assert (
        result["evaluated"] == 2
        and result["failed"] == 1
        and result["incomplete"] == 1
        and result["met"] == 1
    )
    item = result["alternatives"][0]
    inspect = next(v for v in item["activities"] if v["activity_code"] == "INSPECT")
    assert (inspect["earliest_xt"], inspect["latest_xt"], inspect["count"]) == (stamp(45), stamp(50), 2)
    assert item["plan"]["count"] == 1 and item["plan"]["earliest_xt"] == stamp(55)
    assert item["plan"]["run_ids"] == [result["cells"][1]["run_id"]]
    assert result["exceptions"]["incomplete"] == [result["cells"][0]["run_id"]]
    cell = result["cells"][-1]
    accepted(x, f"/runs/{cell['run_id']}/retry", {}, version=cell["version"])
    assert drain(x) == 1
    result = x.request(url)
    assert result["alternatives"][0]["plan"]["count"] == 2 and result["evaluated"] == 3
    assert len(result["cells"][-1]["attempts"]) == 2
    one = accepted(x, "/batches", dict(body, horizon_xt=stamp(31)))
    assert drain(x) == 10
    partial = x.request(f"/batches/{one['id']}/analysis")
    assert partial["evaluated"] == 10 and partial["incomplete"] == 10
    assert partial["pairs"][0]["finish_delta_min"]["median"] is None
    assert all(
        a["message"] == "No completed observations" for v in partial["alternatives"] for a in v["activities"]
    )
    assert x.request("/batches", limit=1)["total"] == 2


def test_dt_f09_a2(planning):
    from concurrent.futures import ThreadPoolExecutor

    x = planning
    batch = accepted(x, "/batches", candidates(x))
    url = f"/batches/{batch['id']}"
    cells = x.request(url + "/analysis")["cells"]
    failed = cells[7]["run_id"]
    fail(x, failed)
    state = x.request(url + "/analysis")
    assert x.request("/batches")["items"][0]["status"] == "failed"
    assert state["exceptions"]["failed"] == [failed]
    assert state["alternatives"][1]["attainment"]["label"] == "Met in 3 of 4 tested cases"
    row = state["cells"][7]
    assert row["retryable"]
    path = f"/runs/{failed}/retry"

    def retry(_):
        return x.client.post(
            x.base + path,
            json={},
            headers={"Idempotency-Key": str(uuid4()), "If-Match": f'"{row["version"]}"'},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(retry, range(2)))
    assert sorted(r.status_code for r in responses) == [202, 409]
    assert drain(x) == 1
    after = x.request(url + "/analysis")
    assert after["alternatives"][1]["attainment"]["label"] == "Met in 3 of 5 tested cases"
    attempts = after["cells"][7]["attempts"]
    assert len(attempts) == 2 and attempts[1]["retry_of_run_id"] == failed
    assert attempts[1]["input_sha256"] == attempts[0]["input_sha256"]
    assert after["alternatives"][1]["plan"]["count"] == 5
    x.request(url + "/cancel", dict(reason="Already completed"), 409)


def sampled(n=5):
    return dict(
        name="Draw",
        count=n,
        seed=45,
        ranges=[
            dict(
                kind="headcount", unit="people", distribution="discrete", values=[3, 9], weights=[0.14, 0.86]
            ),
            dict(kind="duration", code="REPORT", unit="min", distribution="fixed", value=0),
            dict(kind="duration", code="INSPECT", unit="min", distribution="uniform", low=0, high=8),
        ],
    )


def test_seed_validation_scope_and_replay(planning):
    import sqlite3

    x = planning
    body = sampled()
    path = "/case-sets/sample"
    first = x.request(path, body)
    same = x.request(path, body)
    assert first["id"] == same["id"]
    reversed_set = x.request(path, dict(body, name="Same", ranges=body["ranges"][::-1]))
    assert reversed_set["input_sha256"] == first["input_sha256"]
    assert [v["sample_id"] for v in reversed_set["cases"]] == [v["sample_id"] for v in first["cases"]]
    assert [v["changes"] for v in first["cases"]] == [v["changes"] for v in reversed_set["cases"]]
    assert first["draw_order"] == ["duration:INSPECT", "duration:REPORT", "headcount"]
    changed = x.request(path, dict(body, name="New", seed=0))
    assert changed["input_sha256"] != first["input_sha256"]
    x.request(path, dict(body, seed=6), 409)
    assert first["frozen_at"]
    with pytest.raises(sqlite3.IntegrityError):
        x.db.execute("DELETE FROM dt_case_set WHERE id=?", (first["id"],))
    with pytest.raises(sqlite3.IntegrityError):
        x.db.execute("UPDATE dt_case SET name='X' WHERE id=?", (first["cases"][0]["id"],))
    total = x.request("/case-sets")["total"]
    count, constant, uniform = body["ranges"]
    for rule in [
        dict(count, weights=[0.5, 0.6]),
        dict(count, weights=[0.3]),
        dict(count, values=[3, 3]),
        dict(count, values=[0, 1]),
        dict(count, code="INSPECT"),
        dict(count, unit="min"),
        dict(count, weights=[0, 1]),
        dict(uniform, high=0),
        dict(uniform, low=-1),
        dict(constant, value=1441),
        dict(constant, value=10**400),
        dict(constant, code="other"),
        dict(uniform, values=[1, 2]),
    ]:
        x.request(path, dict(body, name="Invalid", ranges=[rule]), 422)
    x.request(path, dict(body, count=0), 422)
    x.request(path, dict(body, count=2001), 422)
    x.request(path, dict(body, ranges=[constant] * 2), 422)
    x.request(path, dict(body, generator_version="unknown"), 422)
    x.request(path, body, 409, headers={"X-Generation": "other"})
    x.request("/case-sets/missing", expected=404)
    assert x.request("/case-sets")["total"] == total
    submit = candidates(x)
    x.request("/batches", dict(submit, option_version_ids=submit["option_version_ids"] * 2), 422)
    x.request("/batches", dict(submit, case_set_id="missing"), 404)
    batch = accepted(x, "/batches", dict(submit, case_set_id=first["id"]))
    assert drain(x) == 10
    analysis = x.request(f"/batches/{batch['id']}/analysis")
    for a, b in zip(analysis["cells"][::2], analysis["cells"][1::2], strict=True):
        assert a["sample_id"] == b["sample_id"] and a["changes"] == b["changes"]
    assert all(
        v["attainment"]["lower_95"] <= v["attainment"]["frequency"] <= v["attainment"]["upper_95"]
        for v in analysis["alternatives"]
    )
    x.client.cookies.set("aimi_session", "owner")
    x.request(path, body, 403)
    x.request("/batches", submit, 403)
    assert x.request("/case-sets")["total"] == total


def test_thousand_paired_restart_cancel_and_late_publication(planning):
    from contextlib import closing

    from aimi.core.db import Conflict, connect

    x = planning
    request = candidates(x)
    data = x.request("/case-sets/sample", sampled(1000))
    body = dict(request, case_set_id=data["id"])
    batch = accepted(x, "/batches", body)
    assert batch["pending"] == batch["total"] == 2000
    url = f"/batches/{batch['id']}"
    old = claim(x.db, now=lambda: NOW, lease_ms=50)
    with closing(connect(x.client.app.state.db_path)) as restarted:
        current = claim(restarted, now=lambda: NOW + 51)
        assert current.id == old.id and current.token != old.token
        result = evaluate(old.kind, old.payload_json)
        with pytest.raises(Conflict):
            finish(restarted, old, result, now=lambda: NOW + 52)
        assert finish(restarted, current, result, now=lambda: NOW + 52) == "succeeded"
    assert x.request(url)["evaluated"] == 1
    halted = claim(x.db, now=lambda: NOW)
    x.request(url + "/cancel", dict(reason="Bad version"), 409, headers={"If-Match": '"7"'})
    stopped = x.request(url + "/cancel", dict(reason="Stop the prepared test"))
    assert stopped["cancelled"] == 1999 and stopped["complete"] == 1 and stopped["finished"]
    with pytest.raises(Conflict):
        finish(x.db, halted, evaluate(halted.kind, halted.payload_json), now=lambda: NOW + 1)
    assert drain(x) == 0
    result = x.request(url + "/analysis")
    assert result["evaluated"] == 1 and len(result["exceptions"]["cancelled"]) == 1999
    assert x.request("/batches")["items"][0]["status"] == "cancelled"
    cancelled = result["cells"][-1]
    x.request(
        f"/runs/{cancelled['run_id']}/retry", {}, 409, headers={"If-Match": f'"{cancelled["version"]}"'}
    )


def test_dt_f09_sensitivity_and_ordered_input_guards(planning):
    from test_simulation_support import run

    from aimi.core.db import Conflict
    from aimi.core.http import Problem
    from aimi.dt.batches.cases import freeze_set, install_analysis

    x = planning
    body = candidates(x)
    dataset = x.request("/case-sets/" + body["case_set_id"])
    c4 = dataset["cases"][3]
    assert c4["changes"][0]["minutes"] == 6
    changed = []
    for vid in body["option_version_ids"]:
        result = run(x, dict(x.conditions, option_version_id=vid, case_id=c4["id"]))
        changed.append((result["completion_xt"], result["staff_min"], result["objective_met"]))
    assert changed == [(stamp(56), 144, True), (stamp(61), 87, False)]
    assert x.request("/case-sets/" + body["case_set_id"])["frozen_at"]
    limited = x.request(
        "/case-sets",
        dict(name="Staff limit", cases=[dict(name="Small", changes=[dict(kind="headcount", people=3)])]),
    )
    result = run(x, dict(x.run_body, case_id=limited["cases"][0]["id"]))
    assert result["conditions"]["changes"][0]["people"] == 3
    with pytest.raises(Conflict):
        freeze_set(x.db, x.g, dict(dataset, input_sha256="0" * 64), NOW)
    with pytest.raises(Problem):
        install_analysis(x.db, x.g, dict(cases=[dict(name="invalid", cases=[])]), "author", NOW)
    assert x.request("/case-sets")["total"] == 2
    install_analysis(x.db, "missing", dict(cases=[]), "author", NOW)
