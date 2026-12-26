import json
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest
from fastapi.testclient import TestClient
from hypothesis import given
from hypothesis import strategies as st

from aimi.app import create_app
from aimi.contract import export, verify
from aimi.core.db import initialize
from aimi.core.http import Problem, digest
from aimi.core.http.middleware import MAX_BODY
from aimi.core.http.operations import Operation, decode_cursor, encode_cursor, once
from aimi.dt.fixture.repository import seed


@pytest.fixture
def client(tmp_path):
    db_path = tmp_path / "probe.sqlite"
    now = time.time_ns() // 1_000_000
    with closing(initialize(db_path)) as db:
        db.execute(
            """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
            VALUES('u','fixture','Example','unused',0,?)""",
            (now,),
        )
        db.execute("INSERT INTO core_role VALUES('PLATFORM_ADMIN','Administrator','global')")
        for perm in ["core.config.manage", "core.archive.manage"]:
            db.execute("INSERT INTO core_permission VALUES(?,?)", (perm, perm))
            db.execute("INSERT INTO core_role_permission VALUES('PLATFORM_ADMIN',?)", (perm,))
        db.execute(
            "INSERT INTO core_role_assignment(id,user_id,role_code,granted_by,granted_at) VALUES('g','u','PLATFORM_ADMIN','u',?)",
            (now,),
        )
        db.execute(
            "INSERT INTO core_session VALUES(?,?,?,NULL,?,?,?,NULL)",
            (digest("session-secret"), "u", digest("csrf-secret"), now, now, now + 3600000),
        )
    seed(db_path)
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<app-root></app-root>", encoding="utf8")
    (web / "image.bin").write_bytes(bytes([0, 1, 2]))
    app = create_app(db_path, web, log_dir=tmp_path / "logs")
    spa = app.router.routes.pop()

    @app.get("/api/v1/test/problem/{status}/{code}", include_in_schema=False)
    def fail(status: int, code: str):
        raise Problem(status, code, "Use a safe retry.")

    @app.get("/api/v1/test/internal", include_in_schema=False)
    def unexpected():
        raise RuntimeError("C:/private/file.txt password")

    app.router.routes.append(spa)
    with TestClient(app, base_url="http://127.0.0.1") as c:
        c.cookies.set("aimi_session", "session-secret")
        c.headers.update(
            {
                "X-CSRF-Token": "csrf-secret",
                "X-Correlation-ID": "trace-7",
                "If-Match": '"1"',
                "Idempotency-Key": "nonce-27",
            }
        )
        with closing(initialize(db_path)) as db:
            yield c, db
    for handler in app.state.logger.handlers:
        handler.close()


def patch(c, minutes, **headers):
    return c.patch("/api/v1/fixture/001", json={"staff_minutes": minutes}, headers=headers)


def test_page_and_origin(client):
    c, _ = client
    one = c.get("/api/v1/fixture").json()
    two = c.get("/api/v1/fixture", params={"cursor": one["next_cursor"]}).json()
    assert one["total"] == two["total"] == 51
    assert len(one["items"]) == 50 and len(two["items"]) == 1 and two["next_cursor"] is None
    assert one["data_origin"] == two["data_origin"] == "synthetic"
    assert one["items"][2]["staff_minutes"] is None
    for params in ({"limit": 201}, {"cursor": "other-exercise"}):
        assert c.get("/api/v1/fixture", params=params).status_code == 422
    assert c.get("/health").json()["data_origin"] == "synthetic"
    assert c.get("/api/v1/fixture/001").headers["etag"] == '"1"'
    assert c.get("/image.bin").headers["x-data-origin"] == "synthetic"
    login = c.get("/login")
    assert "ngCspNonce" in login.text and "default-src 'self'" in login.headers["content-security-policy"]
    assert c.get("/api/v1/bad").status_code == 404
    assert c.get("/health", headers={"Host": "example.invalid"}).status_code == 403


@given(st.text(max_size=40), st.text(max_size=40))
def test_signed_keyset_scope_and_generation(scope, last):
    cursor = encode_cursor(scope, "abc", last, b"k")
    assert decode_cursor(cursor, scope, "abc", b"k") == last
    for s, g in [(scope + "!", "abc"), (scope, "def")]:
        with pytest.raises(Problem):
            decode_cursor(cursor, s, g, b"k")


def test_replay_requires_permission_and_audit(client):
    c, db = client
    first = patch(c, 40)
    assert first.status_code == 200, first.text
    assert first.headers["etag"] == '"2"'
    retry = patch(c, 40, **{"X-Correlation-ID": "different"})
    assert retry.json() == first.json() and retry.headers["x-correlation-id"] == "trace-7"
    mismatch = patch(c, 41)
    assert mismatch.status_code == 409 and mismatch.json()["code"] == "IDEMPOTENCY_MISMATCH"
    stale = patch(c, 41, **{"Idempotency-Key": "second"})
    assert stale.json()["current_version"] == 2 and stale.status_code == 409
    assert db.execute("SELECT count(*) FROM core_change_event").fetchone()[0] == 1
    assert db.execute("SELECT count(*) FROM core_audit_event WHERE action='fixture.edit'").fetchone()[0] == 1
    db.execute("UPDATE core_role_assignment SET revoked_at=17,revoke_reason='test'")
    assert patch(c, 40).status_code == 403
    assert (
        db.execute(
            "SELECT count(*) FROM core_audit_event WHERE action='security.PERMISSION_DENIED'"
        ).fetchone()[0]
        == 1
    )


def test_same_key_two_writers(client):
    c, db = client
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: patch(c, 60), range(2)))
    assert all(r.status_code == 200 for r in results)
    assert results[0].json() == results[1].json()
    assert db.execute("SELECT count(*) FROM core_change_event").fetchone()[0] == 1


def test_rollback_and_retry_lifetimes(client):
    c, db = client
    db.execute(
        "CREATE TRIGGER fail_audit BEFORE INSERT ON core_audit_event BEGIN SELECT RAISE(ABORT,'blocked'); END"
    )
    assert patch(c, 90).status_code == 500
    assert c.get("/api/v1/fixture/001").json()["value"]["version"] == 1
    assert db.execute("SELECT count(*) FROM core_idempotency").fetchone()[0] == 0
    db.execute("DROP TRIGGER fail_audit")
    db.execute("BEGIN IMMEDIATE")
    for durable in (False, True):
        op = Operation(
            "u", "POST", "/api/v1/feed/submit" if durable else "/api/v1/jobs", "same", "scope", "gen"
        )
        once(db, op, {"b": 0, "a": 1}, 0, lambda: (201, {"original": True}), generation_receipt=durable)
        _, body = once(
            db, op, {"a": 1, "b": 0}, 86400000, lambda: (201, {"original": False}), generation_receipt=durable
        )
        assert body["original"] is durable
    db.rollback()


def test_problems_logs_and_no_changes_on_failed_validation(client, tmp_path):
    c, db = client
    for status, codes in {
        400: "VALIDATION_FAILED",
        422: "REASON_REQUIRED CLOCK_BACKWARD PLAN_CYCLE",
        401: "SESSION_EXPIRED",
        403: "PERMISSION_DENIED CSRF_FAILED",
        404: "NOT_FOUND",
        409: "VERSION_CONFLICT IDEMPOTENCY_MISMATCH ALREADY_SUPERSEDED UPDATE_OUT_OF_SEQUENCE STALE_GENERATION LEASE_LOST",
        413: "FILE_TOO_LARGE",
        415: "FILE_TYPE_REJECTED PACKAGE_INVALID",
        429: "TOO_MANY_ATTEMPTS",
        500: "INTERNAL_ERROR",
        503: "DATABASE_BUSY DEMO_RESETTING",
        507: "INSUFFICIENT_STORAGE",
    }.items():
        for code in codes.split():
            r = c.get(f"/api/v1/test/problem/{status}/{code}")
            assert r.status_code == status and r.headers["content-type"].startswith(
                "application/problem+json"
            )
            assert r.json() == {
                "type": "urn:aimi:problem:" + code,
                "title": "Use a safe retry.",
                "code": code,
                "correlation_id": "trace-7",
                "data_origin": "synthetic",
                "status": status,
                "errors": [],
            }
    r = c.get("/api/v1/test/internal")
    assert r.status_code == 500 and "private" not in r.text
    url = "/api/v1/fixture/001"
    assert c.patch(url, json={"staff_minutes": "40", "extra": "private-report"}).status_code == 422
    assert c.patch(url, content=b"x" * (MAX_BODY + 1)).status_code == 413
    assert c.patch(url, content=b"x").status_code == 415
    assert patch(c, 40, **{"X-CSRF-Token": "wrong"}).status_code == 403
    assert patch(c, 40, Origin="https://example.invalid").status_code == 403
    del c.headers["If-Match"]
    assert patch(c, 80).json()["errors"][0]["field"] == "If-Match"
    c.cookies.clear()
    assert c.get("/api/v1/admin/archives").status_code == 401
    assert db.execute("SELECT count(*) FROM core_change_event").fetchone()[0] == 0
    log = (tmp_path / "logs/api.jsonl").read_text(encoding="utf8")
    assert all(value not in log for value in ["session-secret", "csrf-secret", "private-report", "file.txt"])
    assert all("duration_ms" in json.loads(line) for line in log.splitlines())


def test_editing_an_option_requires_the_current_version_in_the_contract():
    paths = json.loads(export())["paths"]
    options = "/api/v1/dt/exercises/{xid}/options"
    for action in ("/versions", "/dismiss", "/set-reference"):
        operation = paths[options + "/{oid}" + action]["post"]
        required = {p["name"] for p in operation["parameters"] if p["in"] == "header" and p["required"]}
        assert {"X-Generation", "Idempotency-Key", "If-Match"} <= required
        assert "current_version" in operation["responses"]["409"]["description"]
        for status in ("409", "422"):
            assert "application/problem+json" in operation["responses"][status]["content"]
    for operation in (paths[options]["post"], paths[options + "/{oid}/versions"]["get"]):
        assert all(p["name"] != "If-Match" for p in operation["parameters"])


def test_planning_contract_exposes_predecessors_resource_bounds_and_problem_codes():
    spec = json.loads(export())
    schemas = spec["components"]["schemas"]
    assert schemas["Step"]["properties"]["predecessors"]["type"] == "array"
    assert "predecessors" in schemas["Step"]["required"]
    for name in ("ObjectiveInput", "RunInput"):
        for field in ("max_staff_min", "max_concurrent_staff"):
            choices = schemas[name]["properties"][field]["anyOf"]
            assert any(c["type"] == "integer" and c["exclusiveMinimum"] == 0 for c in choices)
    for path in ("objectives", "runs", "options", "options/{oid}/versions"):
        operation = spec["paths"]["/api/v1/dt/exercises/{xid}/" + path]["post"]
        problem = operation["responses"]["422"]
        assert "VALIDATION_FAILED" in problem["description"]
        if path != "objectives":
            assert "PLAN_CYCLE" in problem["description"]
        assert (
            problem["content"]["application/problem+json"]["schema"]["$ref"]
            == "#/components/schemas/ProblemBody"
        )


def test_openapi_incompatible_edit():
    expected = export()
    assert '"staff_minutes"' in expected
    with pytest.raises(SystemExit, match="OpenAPI drift"):
        verify(expected, expected.replace('"staff_minutes"', '"hours"'))
    verify(expected, export())


def test_public_pages_only_contain_seeded_examples(client):
    c, db = client
    for key in ("probe.staff.private", "PROBE.staff.001", "probe.staff.052", "probe.staff.001.note"):
        db.execute("INSERT INTO core_setting(key,value_json,updated_at) VALUES(?,'1234',0)", (key,))
    page = c.get("/api/v1/fixture?limit=200").json()
    assert page["total"] == 51
    assert [r["id"] for r in page["items"]] == [f"{n:03}" for n in range(1, 52)]
    for method in ("GET", "PATCH"):
        r = c.request(
            method, "/api/v1/fixture/052", json={"staff_minutes": 12} if method == "PATCH" else None
        )
        assert r.status_code == 404
    assert (
        db.execute("SELECT value_json FROM core_setting WHERE key='probe.staff.052'").fetchone()[0] == "1234"
    )
    assert db.execute("SELECT count(*) FROM core_change_event").fetchone()[0] == 0


def test_ambiguous_inputs_never_mutate_or_return_success(client):
    c, db = client
    for query in ("limit=1&limit=2", "limit=1&extra=value", "cursor=&cursor=bad"):
        response = c.get("/api/v1/fixture?" + query)
        assert response.status_code == 422 and response.json()["errors"], query
    for body in (
        b'{"staff_minutes":1,"staff_minutes":2}',
        b'{"staff_minutes":NaN}',
        b'{"staff_minutes":3, "extra": "value"}',
        b'{"staff_minutes":true}',
    ):
        response = c.patch("/api/v1/fixture/001", content=body, headers={"Content-Type": "application/json"})
        assert response.status_code in (400, 422) and response.json()["data_origin"] == "synthetic", body
    for field in ("If-Match", "Idempotency-Key", "X-CSRF-Token"):
        value = c.headers[field]
        response = c.patch(
            "/api/v1/fixture/001", json={"staff_minutes": 5}, headers=[(field, value), (field, value)]
        )
        assert response.status_code in (400, 422), field
    assert c.get("/api/v1/fixture/001").headers["etag"] == '"1"'
    assert db.execute("SELECT count(*) FROM core_idempotency").fetchone()[0] == 0


def test_framework_errors_and_empty_responses_keep_origin_and_correlation(client):
    c, _ = client
    for path in ("/api/v1/fixture", "/health", "/api/v1/health"):
        r = c.delete(path)
        assert r.status_code == 405
        assert r.headers["content-type"].startswith("application/problem+json")
        assert r.json()["correlation_id"] == r.headers["X-Correlation-ID"] == "trace-7"
        assert r.headers.get("allow") and "GET" in r.headers["allow"]
    r = c.get("/image.bin", headers={"Range": "bytes=0-0"})
    assert r.status_code == 206 and r.headers["X-Data-Origin"] == "synthetic"
    assert r.content == bytes([0])


def test_retries_recheck_session_expiry_and_credential_state(client):
    c, db = client
    assert patch(c, 0).status_code == 200
    for update in (
        "UPDATE core_user SET must_change_password=1",
        "UPDATE core_user SET locked_until_at=9999999999999",
        "UPDATE core_session SET revoked_at=1",
        "UPDATE core_session SET last_seen_at=1",
        "UPDATE core_session SET expires_at=1",
    ):
        db.execute(update)
        denied = patch(c, 0)
        if "must_change_password" in update:
            assert denied.status_code == 403 and denied.json()["code"] == "PASSWORD_CHANGE_REQUIRED"
        else:
            assert denied.status_code == 401 and denied.json()["code"] == "SESSION_EXPIRED"
        stamp = time.time_ns() // 1_000_000
        db.execute("UPDATE core_user SET must_change_password=0,locked_until_at=NULL")
        db.execute(
            "UPDATE core_session SET revoked_at=NULL,last_seen_at=?,expires_at=?", (stamp, stamp + 3600000)
        )
        assert patch(c, 0).status_code == 200
    assert db.execute("SELECT count(*) FROM core_change_event").fetchone()[0] == 1
