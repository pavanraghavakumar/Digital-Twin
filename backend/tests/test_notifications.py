"""Check bell state against a real exercise store and independent sessions."""

from test_admin_support import NOW, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_picture import Exercise, small, source

from aimi.dt import notifications

URL = "/api/v1/notifications"


def current(client, kind=None):
    response = client.get(URL)
    assert response.status_code == 200, response.text
    return [item for item in response.json()["items"] if kind is None or item["kind"] == kind]


def mark(client, *keys):
    response = client.post(URL + "/read", json={"keys": list(keys)})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_per_account_read_across_sessions_and_scope_isolation(runtime):
    client, db, _, other = runtime
    db.execute("UPDATE dt_exercise SET status='open'")
    db.execute("INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES(?,'EX-B',7)", (other,))
    db.execute("UPDATE core_feed SET state='blocked',version=version+1")
    client.cookies.set("aimi_session", "owner")
    [issue] = current(client, "exercise")
    assert issue["scope_id"] == "scope" and not issue["read"]
    assert "retry" in issue["detail"]
    assert any(item["read"] for item in mark(client, issue["key"]))
    token(db, "owner", "owner-again")
    client.cookies.set("aimi_session", "owner-again")
    assert current(client, "exercise") == [{**issue, "read": True}]
    client.cookies.set("aimi_session", "author")
    assert {row["generation"] for row in current(client, "exercise")} == {"gen", other}
    assert not any(row["read"] for row in mark(client, issue["key"]))
    client.cookies.set("aimi_session", "none")
    assert not current(client, "exercise")


def test_same_count_replacement_resolves_and_recurs(runtime, monkeypatch):
    client, db, _, _ = runtime
    db.execute("UPDATE dt_exercise SET status='open' WHERE id='gen'")
    client.cookies.set("aimi_session", "owner")
    gaps = [("A", "stale", 123)]
    monkeypatch.setattr(notifications, "report_gaps", lambda *_: gaps)
    [original] = current(client, "exercise")
    mark(client, original["key"])
    db.execute("UPDATE core_feed SET version=version+1")
    assert current(client, "exercise")[0]["read"]
    gaps[0] = ("B", "stale", 123)
    # A request already in flight when B appeared must not mark B as read.
    response = mark(client, original["key"])
    [new] = [item for item in response if item["kind"] == "exercise"]
    assert new["detail"] == original["detail"] and new["key"] != original["key"]
    assert not new["read"]
    mark(client, new["key"])
    gaps.clear()
    assert not current(client, "exercise")
    assert client.get(URL).json()["needs_cleanup"]
    mark(client)
    assert not client.get(URL).json()["needs_cleanup"]
    gaps.append(("B", "stale", 123))
    assert current(client, "exercise") == [new]


def test_live_report_receipts_clear_only_the_resolved_gaps(runtime):
    exercise = Exercise(*runtime[:2], small())
    client = exercise.client
    [both] = current(client, "exercise")
    assert both["detail"] == "2 unreported records"
    mark(client, both["key"])
    exercise.request("/reports", [source("first", "TA-01")])
    [remaining] = current(client, "exercise")
    assert remaining["read"] and remaining["detail"] == "1 unreported record"
    exercise.request("/reports", [source("second", "TA-02")])
    assert not current(client, "exercise")
    mark(client)
    exercise.step(0, 120)
    [expired] = current(client, "exercise")
    assert not expired["read"] and "stale" in expired["detail"]


def test_read_and_cleanup_never_renew_session_and_require_valid_identity(runtime):
    client, db, _, _ = runtime
    client.cookies.set("aimi_session", "owner")
    client.app.state.now = lambda: NOW + 5000
    [warning] = current(client, "session")
    assert client.post(URL + "/read", headers={"X-CSRF-Token": "bad"}, json={"keys": []}).status_code == 403
    assert client.post(URL + "/read", json={"keys": ["invalid"]}).status_code == 422
    assert any(item["read"] for item in mark(client, warning["key"]))
    assert db.execute("SELECT last_seen_at FROM core_session WHERE user_id='owner'").fetchone()[0] == NOW
    client.cookies.clear()
    assert client.get(URL).status_code == 401
    assert client.post(URL + "/read", json={"keys": []}).status_code == 401


def test_recent_auth_alert_is_permission_checked_and_changes_on_new_failure(runtime):
    client, db, _, _ = runtime

    def failed(at):
        db.execute(
            """INSERT INTO core_audit_event(occurred_at,action,object_type,object_id,correlation_id,operation_id)
               VALUES(?,'auth.failed','account','unknown','test','sign-in')""",
            (at,),
        )

    failed(NOW - 86_400_001)
    failed(NOW - 10)
    client.cookies.set("aimi_session", "owner")
    assert not current(client, "authentication")
    client.cookies.set("aimi_session", "audit")
    [alert] = current(client, "authentication")
    assert alert["detail"] == "1 in the past 24 hours"
    mark(client, alert["key"])
    assert current(client, "authentication")[0]["read"]
    failed(NOW)
    [latest] = current(client, "authentication")
    assert latest["detail"] == "2 in the past 24 hours" and not latest["read"]
    client.cookies.set("aimi_session", "admin")
    alerts = current(client)
    assert not any(row["kind"] == "exercise" for row in alerts)
    mark(client, *(row["key"] for row in alerts))
    assert all(row["read"] for row in current(client))
