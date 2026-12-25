"""Immutable audit values and provenance survive revocation, generation changes and replay."""

import json
import sqlite3
from urllib.parse import urlencode

import pytest
from test_admin_support import BASE, NOW
from test_admin_support import runtime as runtime
from test_admin_support import store as store

from aimi.core.db import audit, immediate
from aimi.core.history import Actor, append, reject
from aimi.core.http.operations import utc_iso


def capture(db, stamp=NOW, *, operation="op-A", object_id="finding", value=1):
    actor = Actor("author", "DT_PLANNER", operation, "request", "scope", "gen", 2500)
    return immediate(
        db,
        lambda c: append(
            c,
            actor,
            action="assumption.recorded",
            object_type="assumption",
            object_id=object_id,
            previous={"value": 0},
            new={"value": value},
            reason="Only the first step changed.",
            now=stamp,
        ),
    )


def test_audit_filters_actor_scope_time_object_and_operation_after_revocation_and_reset(runtime):
    c, db, other, generation = runtime
    seq = capture(db, NOW)
    capture(db, NOW + 1, operation="op-B", object_id="different")
    db.execute(
        "UPDATE core_role_assignment SET revoked_at=3,revoke_reason='end' WHERE role_code='DT_PLANNER'"
    )
    db.execute("UPDATE core_user SET status='disabled' WHERE id='author'")
    db.executescript("""BEGIN IMMEDIATE;
      INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
        SELECT 'replacement',scope_id,2,starting_snapshot,name,context,package_id,start_xt,start_xt FROM dt_exercise WHERE id='gen';
      UPDATE dt_exercise_scope SET active_id='replacement' WHERE id='scope';
      INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES('scope','replacement',6000,'restart');
      COMMIT;""")
    c.cookies.set("aimi_session", "audit")
    filters = {
        "actor_user_id": "author",
        "action": "assumption.recorded",
        "object_type": "assumption",
        "object_id": "finding",
        "scope_id": "scope",
        "exercise_id": "gen",
        "operation_id": "op-A",
        "from_at": utc_iso(NOW),
        "to_at": utc_iso(NOW),
    }
    response = c.get(BASE + "/audit", params=filters)
    assert response.status_code == 200, response.text
    page = response.json()
    assert page["total"] == 1 and page["next_cursor"] is None and page["data_origin"] == "synthetic"
    item = page["items"][0]
    assert item["seq"] == seq and item["actor_role_code"] == "DT_PLANNER"
    assert item["exercise_xt"] == utc_iso(2500) and item["occurred_at"] == utc_iso(NOW)
    assert item["exercise_id"] == "gen" and item["scope_id"] == "scope"
    assert item["previous"] == {"value": 0} and item["new"] == {"value": 1}
    assert item["correlation_id"] == "request" and item["operation_id"] == "op-A"
    assert "client_address" not in item
    for name, value in {
        "actor_user_id": "other",
        "action": "unsupported",
        "object_type": "report",
        "object_id": "missing",
        "scope_id": other,
        "exercise_id": generation,
        "operation_id": "other",
        "from_at": utc_iso(NOW + 2),
        "to_at": utc_iso(NOW - 1),
    }.items():
        empty = c.get(BASE + "/audit", params={"action": "assumption.recorded", name: value})
        assert empty.status_code == 200 and empty.json()["total"] == 0
    with pytest.raises(sqlite3.IntegrityError, match="APPEND_ONLY"):
        db.execute("UPDATE core_audit_event SET reason='erase' WHERE seq=?", (seq,))
    with pytest.raises(sqlite3.IntegrityError, match="APPEND_ONLY"):
        db.execute("DELETE FROM core_audit_event WHERE seq=?", (seq,))


def test_ordered_search_pins_snapshot_and_cursors_to_actor_filters(runtime):
    c, db, *_ = runtime
    ids = [capture(db, object_id=str(i)) for i in range(5)]
    assert c.put(BASE + "/settings/audit_page_size", json={"value": 2}).status_code == 200
    c.cookies.set("aimi_session", "audit")
    url = BASE + "/audit"
    filters = {"scope_id": "scope", "action": "assumption.recorded"}
    first = c.get(url, params=filters).json()
    assert first["total"] == 5
    ids_seen = [row["seq"] for row in first["items"]]
    assert ids_seen == ids[-2:][::-1]
    capture(db, object_id="after-first-page")
    cursor = first["next_cursor"]
    assert c.get(url, params={"cursor": cursor}).status_code == 422
    assert c.get(url, params={**filters, "cursor": "!" + cursor}).status_code == 422
    while cursor:
        page = c.get(url, params={**filters, "cursor": cursor}).json()
        assert page["total"] == 5
        ids_seen.extend(r["seq"] for r in page["items"])
        cursor = page["next_cursor"]
    assert ids_seen == ids[::-1]
    assert c.get(url, params=filters).json()["total"] == 6


@pytest.mark.parametrize(
    "params",
    [
        {"from_at": "yesterday"},
        {"from_at": "2026-01-14T01:13:51"},
        {"from_at": "2026-01-14T01:13:51.0001Z"},
        {"from_at": utc_iso(NOW), "to_at": utc_iso(NOW - 1)},
        {"limit": 201},
        {"permission": "core.audit.read"},
        {"operation_id": ""},
    ],
)
def test_invalid_audit_filters_return_field_problems(runtime, params):
    c, *_ = runtime
    c.cookies.set("aimi_session", "audit")
    r = c.get(BASE + "/audit?" + urlencode(params))
    assert r.status_code == 422 and r.json()["errors"] and r.json()["data_origin"] == "synthetic"


def test_denied_attempt_has_one_redacted_history_row_and_no_business_write(runtime, tmp_path):
    c, db, *_ = runtime
    before = db.execute("SELECT count(*) FROM core_audit_event").fetchone()[0]
    denied = c.get(BASE + "/audit", params={"action": "private-query"})
    assert denied.status_code == 403 and denied.json()["code"] == "PERMISSION_DENIED"
    after = db.execute("SELECT * FROM core_audit_event ORDER BY seq DESC").fetchall()
    assert len(after) == before + 1
    assert after[0]["actor_user_id"] == "admin" and after[0]["actor_role_code"] == "PLATFORM_ADMIN"
    assert after[0]["correlation_id"] == "trace-A" and after[0]["action"] == "security.PERMISSION_DENIED"
    logs = (tmp_path / "logs" / "api.jsonl").read_text(encoding="utf8")
    assert "PERMISSION_DENIED" in logs and "private-query" not in logs + str(tuple(after[0]))
    c.cookies.set("aimi_session", "audit")
    assert c.put(BASE + "/settings/default_page_size", json={"value": 42}).status_code == 403
    assert not db.execute("SELECT 1 FROM core_setting WHERE key='default_page_size'").fetchone()


def test_unknown_rejection_and_nested_redaction_are_durable_after_rollback(store):
    db, *_ = store
    actor = Actor(None, None, "attempt", "request-token")

    def fail(c):
        c.execute("UPDATE core_user SET status='disabled' WHERE id='author'")
        raise ValueError("abort")

    with pytest.raises(ValueError):
        immediate(db, fail)
    seq = reject(db, actor, code="SIGN_IN_FAILED", route="/auth/login", now=NOW)
    assert db.execute("SELECT status FROM core_user WHERE id='author'").fetchone()[0] == "active"
    row = db.execute("SELECT * FROM core_audit_event WHERE seq=?", (seq,)).fetchone()
    assert row["actor_user_id"] is None and row["actor_role_code"] is None
    assert row["correlation_id"] == "request-token" and row["operation_id"] == "attempt"
    for kind, payload in [
        (
            "report",
            {
                "report_id": "abc",
                "summary": "classified-text",
                "original": "classified-text",
                "id": {"other": "classified-text"},
            },
        ),
        (
            "user",
            {
                "version": 2,
                "password_hash": "classified-text",
                "request_body": {"display": "classified-text"},
                "changes": [
                    {
                        "X-CSRF-Token": "classified-text",
                        "sessionToken": "classified-text",
                        "authorization": "classified-text",
                    }
                ],
            },
        ),
    ]:
        saved = immediate(
            db,
            lambda c: audit(
                c,
                actor="author",
                role="DT_PLANNER",
                action="edited",
                object_type=kind,
                object_id="record",
                correlation_id="corr",
                operation_id="op",
                previous=payload,
                new=payload,
                reason="Bearer classified-text",
                now=NOW,
            ),
        )
        record = db.execute("SELECT * FROM core_audit_event WHERE seq=?", (saved,)).fetchone()
        assert "classified-text" not in str(tuple(record))
        assert json.loads(record["new_json"]) == (
            {"report_id": "abc"} if kind == "report" else {"version": 2, "changes": [{}]}
        )
        assert record["reason"] == "[redacted]"


def test_embedded_report_collections_and_typed_objects_drop_text_and_keep_safe_ids(store):
    db, *_ = store
    seq = immediate(
        db,
        lambda c: audit(
            c,
            action="imports.completed",
            object_type="package",
            object_id="pkg",
            correlation_id="corr",
            operation_id="op",
            new={
                "reports": [{"id": "r", "summary": "sensitive-material"}],
                "meta": {"source_report": {"description": "sensitive-material", "report_id": "keep"}},
                "children": [{"kind": "report", "summary": "sensitive-material", "id": "reported"}],
                "other": {"version": 4, "report_id": "safe"},
            },
        ),
    )
    payload = db.execute("SELECT new_json FROM core_audit_event WHERE seq=?", (seq,)).fetchone()[0]
    assert "sensitive-material" not in payload
    parsed = json.loads(payload)
    assert parsed["other"] == {"version": 4, "report_id": "safe"}
    assert parsed["children"] == [{"id": "reported"}]


def test_denial_keeps_original_scoped_actor_after_revocation(runtime):
    c, db, *_ = runtime
    c.cookies.set("aimi_session", "owner")
    denied = c.get(BASE + "/audit")
    assert denied.status_code == 403
    db.execute("UPDATE core_role_assignment SET revoked_at=2,revoke_reason='ended' WHERE user_id='owner'")
    c.cookies.set("aimi_session", "audit")
    page = c.get(
        BASE + "/audit", params={"actor_user_id": "owner", "action": "security.PERMISSION_DENIED"}
    ).json()
    assert page["total"] == 1
    row = page["items"][0]
    assert (row["actor_role_code"], row["scope_id"], row["exercise_id"], row["exercise_xt"]) == (
        "DT_DECISION_OWNER",
        "scope",
        "gen",
        utc_iso(5000),
    )


@pytest.mark.parametrize("stamp", ["2026-12-01T12:01+05:60", "2026-12-01T12:01-00:99"])
def test_invalid_timezone_minute_cannot_be_normalized_into_another_offset(runtime, stamp):
    c, *_ = runtime
    c.cookies.set("aimi_session", "audit")
    result = c.get(BASE + "/audit", params={"from_at": stamp})
    assert result.status_code == 422 and result.json()["errors"][0]["field"] == "from_at"
