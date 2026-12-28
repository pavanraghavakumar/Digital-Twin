"""Live status -> distinct, sealed planning input -> real worker -> historical result."""

import json
from uuid import uuid4

from test_admin_support import NOW
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_simulation_support import planning as planning
from test_simulation_support import run

from aimi.core.archives.service import ArchiveStore
from aimi.core.http.operations import utc_iso
from aimi.core.recovery.activation import restore


def info(x, path="/mappings", payload=None, *, expected=200, key=None, headers=None):
    reply = x.client.request(
        "GET" if payload is None else "POST",
        x.base + "/information" + path,
        headers={"Idempotency-Key": key or str(uuid4()), **(headers or {})},
        json=payload,
    )
    assert reply.status_code == expected, reply.text[:650]
    assert reply.headers["X-Data-Origin"] == "operational"
    return reply.json()


def register(x, code="PRIVATE-ROSTER"):
    return info(
        x,
        "/sources",
        dict(code=code, name=code, adapter="business_v1", actor_id="author", trust=90, interval_minutes=1),
    )


def publish(x, source, native, status="available", *, observed=NOW, **extra):
    report = dict(
        source_id=source["id"],
        native_id=native,
        business_key="PRIVATE-REGISTER",
        quality=80,
        observed_at=utc_iso(observed),
        values=dict(status=status, **extra),
    )
    return info(x, "/reports", dict(reports=[report]))["items"][0]


def link(x, record, *, version=1, previous=0, **extra):
    body = dict(
        exercise_ref="TF-02",
        record_id=record["record_id"],
        version=version,
        previous_seq=previous,
        enabled=True,
    )
    return {**body, **extra}


def capture(x, name, **extra):
    (item,) = info(x)["items"]
    return (
        dict(
            name=name,
            assumption_ids=[],
            committed_seq=x.request("/baselines/preview")["committed_seq"],
            business_inputs=[dict(exercise_ref="TF-02", fingerprint=item["fingerprint"])],
        )
        | extra
    )


def test_frozen_choice_changes_real_projection_but_never_rewrites_old_evidence(planning):
    x = planning
    source = register(x)
    record = publish(x, source, "one")
    assert publish(x, source, "one")["result"] == "duplicate"
    assert not info(x)["items"]
    key = str(uuid4())
    mapped = info(x, payload=link(x, record), key=key)
    assert info(x, payload=link(x, record), key=key) == mapped
    assert info(x)["items"][0]["status"]["confidence"] == 72
    frozen = capture(x, "Verified")
    key = str(uuid4())
    original = x.request("/baselines", frozen, headers={"Idempotency-Key": key})
    row = next(r for r in original["records"] if r["exercise_ref"] == "TF-02")
    assert (
        row["decision_availability"] == "known_available"
        and row["reported_availability"] != "known_available"
    )
    field = next(f for f in row["fields"] if f["field_code"] == "availability")
    stamp = field["evidence"]["business_availability"]
    assert stamp["receipt_seq"] == record["seq"] and stamp["mapping_seq"] == mapped["seq"]
    assert "PRIVATE-" not in json.dumps(original) and source["id"] not in json.dumps(original)
    path = "/mappings?baseline_id=" + original["id"]
    assert not info(x, path)["items"][0]["changed"]
    body = dict(x.run_body, baseline_id=original["id"])
    result = run(x, body)
    assert result["completion_xt"] and any("frozen live input" in s for s in result["assumptions"])
    stale = capture(x, "Unreviewed")
    publish(x, source, "two", "unavailable")
    assert info(x, path)["items"][0]["changed"]
    x.request("/baselines", stale, expected=409)
    assert x.request("/baselines", frozen, headers={"Idempotency-Key": key}) == original
    revised = x.request("/baselines", capture(x, "Revised"))
    assert revised["id"] != original["id"] and revised["content_sha256"] != original["content_sha256"]
    changed = run(x, dict(body, baseline_id=revised["id"]))
    assert not changed["completion_xt"] and any(
        a["delay_cause"] == "unavailable:TF-02" for a in changed["activities"]
    )
    assert run(x, body)["result_sha256"] == result["result_sha256"]
    assert x.request("/baselines/" + original["id"])["content_sha256"] == original["content_sha256"]
    info(x, payload=link(x, record, version=2, previous=mapped["seq"], enabled=False))
    assert info(x, path)["detached"] == ["TF-02"]
    assert x.request("/runs/" + result["id"])["result_sha256"] == result["result_sha256"]


def test_only_a_planner_can_map_current_local_unambiguous_evidence(planning):
    x = planning
    source = register(x)
    record = publish(x, source, "one")
    body = link(x, record)
    x.client.cookies.set("aimi_session", "owner")
    info(x, payload=body, expected=403)
    x.client.cookies.set("aimi_session", "author")
    info(x, payload=body, headers={"X-Generation": "foreign"}, expected=409)
    info(x, payload=body, headers={"X-CSRF-Token": "bad"}, expected=403)
    info(x, payload=dict(body, record_id=str(uuid4())), expected=404)
    info(x, payload=dict(body, exercise_ref="OUTSIDE"), expected=404)
    info(x, payload=dict(body, version=2), expected=409)
    info(x, payload=body)
    info(x, payload=body, expected=409)
    other = next(t for t in info(x)["targets"] if t["exercise_ref"] != "TF-02")
    info(x, payload=dict(body, exercise_ref=other["exercise_ref"]), expected=422)
    request = capture(x, "Unsafe")
    x.request("/baselines", dict(request, committed_seq=None), expected=422)
    x.request("/baselines", dict(request, business_inputs=request["business_inputs"] * 2), expected=422)
    choice = x.request("/baselines/preview")["assumptions"][0]
    x.request("/baselines", dict(request, assumption_ids=[choice["id"]]), expected=422)
    publish(x, register(x, "SECOND"), "two", "limited")
    assert "conflict" in info(x)["items"][0]["blocked"]
    x.request("/baselines", request, expected=409)
    assert not any(r["name"] == "Unsafe" for r in x.request("/baselines")["items"])


def test_staleness_source_revocation_and_unreported_status_block_selection(planning):
    x = planning
    source = register(x)
    record = publish(x, source, "one", "unknown")
    info(x, payload=link(x, record), expected=422)
    publish(x, source, "two")
    info(x, payload=link(x, record, version=2))
    body = capture(x, "Old")
    x.client.app.state.now = lambda: NOW + 60_001
    assert "stale" in info(x)["items"][0]["blocked"]
    x.request("/baselines", body, expected=409)
    x.client.app.state.now = lambda: NOW + 70_000
    publish(x, source, "three", observed=NOW + 69_000)
    fresh = capture(x, "Refresh")
    reply = x.client.patch(
        x.base + "/information/sources/" + source["id"],
        headers={"Idempotency-Key": str(uuid4())},
        json=dict(enabled=False, reason="Access retired"),
    )
    assert reply.status_code == 200, reply.text
    assert "authorised" in info(x)["items"][0]["blocked"]
    x.request("/baselines", fresh, expected=409)


def test_unchanged_status_ignores_an_unrelated_field_but_never_silently_follows_a_new_writer(planning):
    x = planning
    source = register(x)
    record = publish(x, source, "initial")
    mapping = info(x, payload=link(x, record))
    reviewed = capture(x, "Unchanged")
    values = dict(
        source_id=source["id"],
        business_key="PRIVATE-REGISTER",
        native_id="capacity",
        observed_at=utc_iso(NOW),
        quality=55,
        values=dict(capacity=3),
    )
    info(x, "/reports", dict(reports=[values]))
    assert capture(x, "Unchanged") == reviewed
    original = x.request("/baselines", reviewed)
    path = "/mappings?baseline_id=" + original["id"]
    x.client.app.state.now = lambda: NOW + 2000
    publish(x, register(x, "OTHER"), "new", observed=NOW + 1000)
    latest = info(x, path)["items"][0]
    assert latest["changed"] and "different source" in latest["blocked"]
    x.request("/baselines", capture(x, "Not authorised"), expected=409)
    info(x, payload=link(x, record, version=latest["version"], previous=mapping["seq"]))
    assert not info(x)["items"][0]["blocked"]
    assert info(x, path)["items"][0]["changed"]
    assert x.request("/baselines/" + original["id"])["content_sha256"] == original["content_sha256"]


def test_restore_preserves_projection_without_reattaching_a_foreign_journal(planning, tmp_path):
    x = planning
    record = publish(x, register(x), "one")
    info(x, payload=link(x, record))
    choice = capture(x, "Before restore")
    original = x.request("/baselines", choice)
    projected = run(x, dict(x.run_body, baseline_id=original["id"]))
    archive = ArchiveStore(tmp_path / "aimi.sqlite", "admin")
    snapshot = archive.create(x.xid)["id"]
    x.g = restore(archive, snapshot, str(uuid4()), {x.xid: x.g})["generations"][x.xid]
    x.client.headers.update({"X-Generation": x.g})
    assert x.db.execute("PRAGMA foreign_key_check").fetchall() == []
    saved = x.request("/runs")["items"][0]
    new_id = saved["baseline_id"]
    assert new_id != original["id"]
    assert x.request("/baselines/" + new_id)["content_sha256"] == original["content_sha256"]
    assert run(x, {}, path=f"/runs/{saved['id']}/repeat")["result_sha256"] == projected["result_sha256"]
    view = info(x, "/mappings?baseline_id=" + new_id)
    assert not view["items"] and view["detached"] == ["TF-02"]
    info(x, payload=link(x, record), expected=404)
    info(x, "/mappings?baseline_id=" + original["id"], expected=404)
    choice.update(name="After restore", committed_seq=x.request("/baselines/preview")["committed_seq"])
    x.request("/baselines", choice, expected=409)
