"""R1. Every registered HTTP method needs a real example, including hidden routes."""

import secrets
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.core.auth import hash_password
from aimi.core.db import create_exercise, immediate, initialize
from aimi.core.permissions import ROLES, SERVICE_ID, migrate
from aimi.dt.fixture.repository import seed
from aimi.dt.information.storage import opened

API = "/api/v1"
ADMIN = "PLATFORM_ADMIN"
CREATORS = (ADMIN, "DT_DECISION_OWNER")
AUDIT = "SECURITY_AUDITOR"
SERVICE = "INGEST_SERVICE"
MIXED = "planner A + viewer B"
ACTORS = (*ROLES, MIXED, "no grants", "anonymous")
PASSWORD = secrets.token_urlsafe(24)
ENCODED = hash_password(PASSWORD)
# Deliberately independent of the application permission table. This is the expected policy.
POLICY = {
    "GET /health": "public",
    "GET /api/v1/health": "public",
    "GET /api/v1/openapi.json": "contract",
    "HEAD /api/v1/openapi.json": "contract",
    "GET /{asset:path}": "shell",
    "GET /api/v1/fixture": "public",
    "GET /api/v1/fixture/{id}": "public",
    "GET /api/v1/auth/bootstrap": "pre-login",
    "POST /api/v1/auth/login": "challenge",
    "GET /api/v1/auth/me": "signed in",
    "GET /api/v1/notifications": "signed in",
    "POST /api/v1/notifications/read": "signed in",
    "POST /api/v1/auth/password": "human",
    "POST /api/v1/auth/logout": "signed in",
    "GET /api/v1/internal/feed/heartbeat": SERVICE,
    "GET /api/v1/admin/users": ADMIN,
    "GET /api/v1/dt/creator": CREATORS,
    "POST /api/v1/dt/creator/provider": ADMIN,
    "POST /api/v1/dt/creator/generate": CREATORS,
    "POST /api/v1/dt/creator/validate": CREATORS,
    "POST /api/v1/dt/creator/save": CREATORS,
    "POST /api/v1/admin/users": ADMIN,
    "PATCH /api/v1/admin/users/{id}": ADMIN,
    "POST /api/v1/admin/users/{id}/role-assignments": ADMIN,
    "POST /api/v1/admin/role-assignments/{id}/revoke": ADMIN,
    "GET /api/v1/admin/settings/{key}": ADMIN,
    "PUT /api/v1/admin/settings/{key}": ADMIN,
    "GET /api/v1/admin/audit": AUDIT,
    "PATCH /api/v1/fixture/{id}": ADMIN,
    "GET /api/v1/admin/archives": ADMIN,
    "POST /api/v1/admin/archives": ADMIN,
    "POST /api/v1/admin/archives/{id}/verify": ADMIN,
    "POST /api/v1/admin/archives/{id}/restore": ADMIN,
}


PLANNER = "DT_PLANNER"
READERS = {PLANNER, "DT_VIEWER", "DT_REVIEWER", "DT_DECISION_OWNER", MIXED}
MANAGERS = {PLANNER, ADMIN, MIXED}
PLANNERS = {PLANNER, MIXED}
EXERCISE = "/api/v1/dt/exercises/{xid}"
# Keep this list independent of router metadata. Every new path must add a
# policy and a live request in the appropriate role matrix.
OPERATIONS = {
    "GET /api/v1/dt/exercises": READERS,
    "GET /api/v1/admin/exercises": MANAGERS,
    "POST /api/v1/dt/packages": MANAGERS,
    "POST /api/v1/admin/demo/reset": {ADMIN},
    "GET /api/v1/dt/feed/assignments": {SERVICE},
    **{
        "GET " + EXERCISE + suffix: READERS
        for suffix in (
            "",
            "/status",
            "/records",
            "/records/{rid}",
            "/records/{rid}/history",
            "/changes",
            "/records/{rid}/evidence",
            "/reports",
            "/reports/{id}",
            "/conflicts",
            "/areas",
            "/areas/{aid}/context",
            "/areas/{aid}/layers",
            "/areas/{aid}/scene",
            "/areas/{aid}/terrain",
            "/scenes",
            "/scenes/{id}",
            "/scenes/{id}/tracks",
            "/scene-assets/{version}/{key}",
            "/stream",
            "/summary",
            "/baselines",
            "/baselines/preview",
            "/journey",
            "/baselines/{bid}",
            "/updates",
            "/objectives",
            "/options",
            "/options/{oid}",
            "/options/{oid}/versions",
            "/options/{oid}/versions/{vid}",
            "/runs",
            "/runs/{id}",
            "/runs/{id}/playback",
            "/runs/{id}/automatic-study",
            "/comparisons",
            "/comparisons/{id}",
            "/decisions",
            "/decisions/{id}",
            "/decisions/{id}/executions",
            "/decisions/{id}/review",
            "/timeline",
            "/replay",
            "/review-owners",
            "/review-notes",
            "/case-sets",
            "/case-sets/{id}",
            "/information/sources",
            "/information/records",
            "/information/snapshot",
            "/information/mappings",
            "/information/records/{rid}/evidence",
            "/information/sources/{sid}/history",
            "/information/quarantine",
            "/information/stream",
            "/batches/{id}",
            "/batches/{id}/analysis",
            "/event-templates",
            "/recommendations/{id}",
            "/recommendations",
            "/batches",
            "/rehearsals",
            "/rehearsals/{id}",
            "/adversary/model",
            "/adversary/runs",
            "/adversary/runs/{rid}",
            "/adversary/runs/{rid}/result",
            "/adversary/runs/{rid}/replay",
            "/scenes/{id}/stories",
            "/scenes/{id}/storyboard",
            "/scenes/{id}/endings",
        )
    },
    "GET " + EXERCISE + "/feed": READERS | {ADMIN},
    "GET " + EXERCISE + "/information/actors": PLANNERS,
    "PATCH " + EXERCISE + "/information/sources/{sid}": PLANNERS,
    **{
        "POST " + EXERCISE + suffix: MANAGERS
        for suffix in (
            "/open",
            "/close",
            "/feed/reset",
            "/feed/start",
            "/feed/pause",
            "/executions",
        )
    },
    "PUT " + EXERCISE + "/feed/speed": MANAGERS,
    "PUT " + EXERCISE + "/feed/pause-points": MANAGERS,
    **{
        "POST " + EXERCISE + suffix: PLANNERS
        for suffix in (
            "/records/{rid}/assumptions",
            "/baselines",
            "/clock",
            "/updates/{uid}/apply",
            "/executions/{execution_id}/observations",
            "/objectives",
            "/runs",
            "/runs/{id}/repeat",
            "/runs/{id}/automatic-study",
            "/adversary/runs",
            "/case-sets",
            "/case-sets/sample",
            "/batches",
            "/batches/{id}/cancel",
            "/runs/{id}/retry",
            "/injections",
            "/recommendations",
            "/rehearsals",
            "/rehearsals/{id}/revision",
            "/information/sources",
            "/information/reports",
            "/information/mappings",
            "/information/records/{rid}/resolutions",
            "/adversary/runs/{rid}/repeat",
            "/adversary/runs/{rid}/cancel",
            "/options",
            "/options/{oid}/versions",
            "/options/{oid}/dismiss",
            "/options/{oid}/set-reference",
            "/option-generations",
            "/comparisons",
        )
    },
    "GET " + EXERCISE + "/feed/batches/{bid}": {SERVICE},
    "POST " + EXERCISE + "/feed/next": {SERVICE},
    "POST " + EXERCISE + "/feed/batches/{bid}/confirm": {SERVICE},
    "POST " + EXERCISE + "/feed/batches/{bid}/cancel": {SERVICE},
    "POST " + EXERCISE + "/reports": PLANNERS | {SERVICE},
    "POST " + EXERCISE + "/decisions": {"DT_DECISION_OWNER"},
    "POST " + EXERCISE + "/review-notes": {"DT_REVIEWER"},
}


def routes(app):
    for route in app.routes:
        # FastAPI now includes nested routers lazily. Include their effective prefixes and hidden methods.
        contexts = (
            route.effective_route_contexts() if hasattr(route, "effective_route_contexts") else (route,)
        )
        for item in contexts:
            assert getattr(item, "methods", None), f"Classify non-HTTP route {item!r}"
            for method in item.methods:
                yield f"{method} {item.path}"


def assert_coverage(app):
    registered = list(routes(app))
    assert len(registered) == len(set(registered)), "Shadowed HTTP operation"
    expected = set(POLICY) | set(OPERATIONS)
    assert set(registered) == expected, f"Unclassified or removed routes: {set(registered) ^ expected}"


def test_unclassified_route_fails_even_outside_generated_openapi(tmp_path):
    app = create_app(tmp_path / "empty.sqlite")
    assert_coverage(app)
    app.post("/new/{id}", include_in_schema=False)(lambda: None)
    with pytest.raises(AssertionError, match="POST /new/"):
        assert_coverage(app)


def prepare(path, role):
    with closing(initialize(path)) as db:
        db.executescript(
            (Path(__file__).resolve().parents[3] / "fixtures/db/evidence.sql").read_text(encoding="utf8")
        )
        migrate(db)
        # Business information is protected even from assigned users on closed exercises.
        db.execute("UPDATE dt_exercise SET status='open' WHERE id='gen'")
        foreign, generation = immediate(
            db,
            lambda c: create_exercise(
                c,
                code="B",
                name="Synthetic test",
                package_id="pkg",
                snapshot="other",
                context="corps_division",
                start_xt=100,
                operation_id="second",
                now=100,
            ),
        )
        db.execute(
            "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed,state) VALUES(?,'B',7,'running')",
            (generation,),
        )
        user = SERVICE_ID if role == SERVICE else "person"
        db.executemany(
            """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
            VALUES(?,?,?, ?,0,0)""",
            [(user, "actor", "Account", ENCODED), ("target", "target", "Target", ENCODED)],
        )
        assigned = []
        if role in ROLES:
            assigned = [(role, None if ROLES[role][1] == "global" else "scope")]
        elif role == MIXED:
            assigned = [("DT_PLANNER", "scope"), ("DT_VIEWER", foreign)]
        for grant, scope in assigned:
            db.execute(
                """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
            VALUES(?,?,?,?,0)""",
                (str(uuid4()), user, grant, scope),
            )
    seed(path)
    return user, foreign, generation


def test_scoped_lookups_match_full_matrix_and_observe_revocation(tmp_path):
    from aimi.core.http import Problem
    from aimi.core.permissions import MATRIX, access_scope, authorize

    path = tmp_path / "scoped.sqlite"
    user, foreign, _ = prepare(path, MIXED)
    with closing(initialize(path)) as db:
        db.execute(
            """INSERT INTO core_role_assignment(id,user_id,role_code,scope_id,granted_at)
               VALUES('also-viewer',?,'DT_VIEWER','scope',0)""",
            (user,),
        )

        def lookup(scope, permission, role=None):
            return access_scope(
                db,
                user_id=user,
                permission=permission,
                scope_id=scope,
                correlation_id="check",
                operation_id="check",
                role=role,
            )

        for scope in ("scope", foreign, "unknown"):
            for permission in MATRIX:
                if not permission.startswith("dt."):
                    continue
                try:
                    expected = authorize(db, user, permission, scope_id=scope)
                except Problem as denial:
                    with pytest.raises(Problem) as rejected:
                        lookup(scope, permission)
                    assert rejected.value.status == denial.status
                else:
                    grant = lookup(scope, permission)
                    assert (grant.role, grant.scope_id) == (expected.role, scope)
        assert lookup("scope", "dt.exercise.read", "DT_PLANNER").role == "DT_PLANNER"
        assert lookup("scope", "dt.report.ingest").role == "DT_PLANNER"
        db.execute(
            """UPDATE core_role_assignment SET revoked_at=1,revoked_by=?,revoke_reason='End assignment'
               WHERE user_id=? AND role_code='DT_PLANNER'""",
            (user, user),
        )
        with pytest.raises(Problem) as revoked:
            lookup("scope", "dt.report.ingest")
        assert revoked.value.status == 403
        assert lookup("scope", "dt.exercise.read").role == "DT_VIEWER"


def footprint(db):
    # Authentication timestamps and rejection history may change. Domain state and stream positions may not.
    return tuple(
        tuple(tuple(row) for row in db.execute(f"SELECT * FROM {table} ORDER BY rowid"))
        for table in (
            "core_user",
            "core_role_assignment",
            "core_setting",
            "core_change_event",
            "core_archive",
            "core_task",
            "core_idempotency",
            "dt_exercise_scope",
            "dt_exercise",
            "core_feed",
            "dt_case_set",
            "dt_case",
            "dt_batch",
            "dt_batch_option",
            "dt_batch_cancellation",
            "dt_run",
            "dt_run_activity",
            "dt_rehearsal",
            "dt_event_template",
            "dt_injection",
            "dt_injection_context",
            "dt_recommendation",
            "dt_recommendation_option",
            "dt_adversary_run",
        )
    )


@pytest.mark.parametrize("role", ACTORS)
def test_all_operations(tmp_path, role):
    path = tmp_path / "aimi.sqlite"
    user, foreign, generation = prepare(path, role)
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<app-root></app-root>", encoding="utf8")
    launch = secrets.token_urlsafe()
    app = create_app(path, web, feed_token=launch)
    assert_coverage(app)
    visited = set()
    signed = role != "anonymous"
    csrf = ""
    with TestClient(app, base_url="http://127.0.0.1") as client, closing(initialize(path)) as db:
        if role == SERVICE:
            client.headers["Authorization"] = "Bearer " + launch

        def call(operation, *, replacements=None, body=None, version=1, expected=200, omit_csrf=False):
            visited.add(operation)
            method, template = operation.split(" ", 1)
            url = template
            for marker, value in (replacements or {}).items():
                url = url.replace("{" + marker + "}", value)
            assert "{" not in url
            cid = str(uuid4())
            headers = {
                "X-Correlation-ID": cid,
                "If-Match": f'"{version}"',
                "Idempotency-Key": "matrix",
                "X-Role": ADMIN,
                "X-User": "admin",
            }
            if csrf and not omit_csrf:
                headers["X-CSRF-Token"] = csrf
            prior = footprint(db) if expected in (401, 403) else None
            result = client.request(method, url, headers=headers, json=body)
            assert result.status_code == expected, (role, operation, result.status_code, result.text[:160])
            assert result.headers["x-data-origin"] == "synthetic"
            if POLICY[operation] not in ("contract", "shell") and expected != 204:
                assert result.json()["data_origin"] == "synthetic"
            if prior is not None:
                assert prior == footprint(db), (role, operation)
                assert result.headers["content-type"].startswith("application/problem+json")
                assert result.json()["correlation_id"] == cid
                entries = db.execute(
                    "SELECT * FROM core_audit_event WHERE correlation_id=?", (cid,)
                ).fetchall()
                assert (
                    len(entries) == 1
                    and entries[0]["operation_id"]
                    and entries[0]["action"].startswith("security.")
                )
                if signed and POLICY[operation] in (ADMIN, AUDIT, CREATORS):
                    assert entries[0]["actor_user_id"] == user
                    assert entries[0]["actor_role_code"] == (role if role in ROLES else None)
                    if role in ROLES and ROLES[role][1] == "exercise":
                        assert entries[0]["scope_id"] == "scope" and entries[0]["exercise_id"] == "gen"
                        assert entries[0]["exercise_xt"] == 5000
            return result

        def authenticate(password):
            nonlocal csrf
            pair = call("GET /api/v1/auth/bootstrap").json()
            csrf = pair["csrf_token"] if signed else ""
            response = call(
                "POST /api/v1/auth/login",
                body={"username": "actor", "password": password},
                expected=200 if signed else 403,
            )
            if signed:
                csrf = response.json()["csrf_token"]

        authenticate(PASSWORD)
        exercise_matrix(client, db, role, csrf)
        # Operational writes use their own store. No negative request may
        # manufacture a source, receipt, decision, stream event or business row.
        with opened(path) as journal:
            for table in (
                "info_source",
                "info_record",
                "info_report",
                "info_claim",
                "info_resolution",
                "info_winner",
                "info_change",
                "core_idempotency",
            ):
                assert journal.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == 0, (role, table)
        if signed:
            logged = db.execute(
                "SELECT * FROM core_audit_event WHERE action='auth.signed_in' AND actor_user_id=?",
                (user,),
            ).fetchone()
            assert logged["actor_role_code"] == (role if role in ROLES else None)
            if role in ROLES and ROLES[role][1] == "exercise":
                assert (logged["scope_id"], logged["exercise_id"], logged["exercise_xt"]) == (
                    "scope",
                    "gen",
                    5000,
                )
        for operation, category in POLICY.items():
            if category in ("contract", "public", "shell"):
                call(operation, replacements={"id": "001", "asset:path": "login"})
        who = call("GET /api/v1/auth/me", expected=200 if signed else 401).json()
        alerts = call("GET /api/v1/notifications", expected=200 if signed else 401).json()
        if signed:
            assert alerts["actor"] == user
            assert all(
                row["scope_id"] in who["scopes"] for row in alerts["items"] if row["kind"] == "exercise"
            )
            call("POST /api/v1/notifications/read", body={"keys": []}, omit_csrf=True, expected=403)
        call("POST /api/v1/notifications/read", body={"keys": []}, expected=200 if signed else 401)
        if signed:
            assert who["user_id"] == user and "password_hash" not in who
            assert (foreign in who["scopes"]) == (role == MIXED)
            if role == MIXED:
                assert {g["scope_id"]: g["generation"] for g in who["grants"]} == {
                    "scope": "gen",
                    foreign: generation,
                }
                assert all(
                    ("dt.exercise.reset" in g["permissions"]) == (g["scope_id"] == "scope")
                    for g in who["grants"]
                )
        pulse = call("GET /api/v1/internal/feed/heartbeat", expected=200 if role == SERVICE else 403)
        if role == SERVICE:
            assert pulse.json()["intent"] == "paused"  # Only B runs, service holds A.
            db.execute("UPDATE core_feed SET state='running' WHERE exercise_id='gen'")
            assert call("GET /api/v1/internal/feed/heartbeat").json()["intent"] == "running"
            # A stale service session cannot carry a removed permission into the next poll.
            db.execute(
                "DELETE FROM core_role_permission WHERE role_code=? AND permission_code='dt.feed.run'",
                (SERVICE,),
            )
            assert call("GET /api/v1/internal/feed/heartbeat").json()["intent"] == "paused"
            db.execute(
                "INSERT INTO core_role_permission(role_code,permission_code) VALUES(?,'dt.feed.run')",
                (SERVICE,),
            )

        def protected(operation, code=200, **kw):
            if signed and not operation.startswith("GET "):
                response = call(operation, expected=403, omit_csrf=True, **kw)
                assert response.json()["code"] == "CSRF_FAILED"
            policy = POLICY[operation]
            allowed = role in policy if isinstance(policy, tuple) else policy == role
            return call(operation, expected=code if allowed else 403 if signed else 401, **kw)

        protected("GET /api/v1/dt/creator")
        protected("POST /api/v1/dt/creator/provider", 403, body={"action": "save"})
        protected(
            "POST /api/v1/dt/creator/generate",
            422,
            body={"description": "A readiness drill", "section": "missing"},
        )
        intent = dict(
            title="Army readiness exercise",
            domain="land",
            objective="Deliver before the deadline",
            description="Synthetic military training support",
            places=["Hilltop"],
            teams=3,
            vehicles=2,
            supplies="normal",
            weather="Fog",
            events=["Storm", "Clear skies"],
            activities=["Prepare", "Move", "Report"],
            deadline_minutes=40,
            staff_limit=5,
            delay_minutes=7,
            instructions="Compare saved projections.",
        )
        draft = dict(draft=intent, scope_id="scope", generation="gen")
        protected("POST /api/v1/dt/creator/validate", 422, body=draft)
        protected(
            "POST /api/v1/dt/creator/save",
            422,
            body=dict(draft, code="EX-AI-AAAAAAAA", token="invalid", confirmed=False),
        )
        users = protected("GET /api/v1/admin/users")
        if role == ADMIN:
            assert {s["id"] for s in users.json()["scopes"]} == {"scope", foreign}
            assert all(set(s) == {"id", "code", "name"} for s in users.json()["scopes"])
        protected(
            "POST /api/v1/admin/users",
            201,
            body={"username": "created", "display_name": "New user", "password": secrets.token_urlsafe()},
        )
        protected(
            "PATCH /api/v1/admin/users/{id}", replacements={"id": "target"}, body={"display_name": "Revised"}
        )
        granted = protected(
            "POST /api/v1/admin/users/{id}/role-assignments",
            201,
            replacements={"id": "target"},
            version=2,
            body={"role_code": "DT_VIEWER", "scope_id": "scope"},
        )
        grant_id = granted.json()["grants"][0]["id"] if role == ADMIN else "grant"
        protected(
            "POST /api/v1/admin/role-assignments/{id}/revoke",
            replacements={"id": grant_id},
            version=3,
            body={"reason": "End trial access"},
        )
        protected("GET /api/v1/admin/settings/{key}", replacements={"key": "default_page_size"})
        protected(
            "PUT /api/v1/admin/settings/{key}", replacements={"key": "default_page_size"}, body={"value": 22}
        )
        protected("GET /api/v1/admin/audit")
        protected("PATCH /api/v1/fixture/{id}", replacements={"id": "001"}, body={"staff_minutes": 72})
        protected("GET /api/v1/admin/archives")
        snapshot = protected("POST /api/v1/admin/archives", 201, body={"scope_id": "scope"})
        key = snapshot.json()["id"] if role == ADMIN else str(uuid4())
        protected("POST /api/v1/admin/archives/{id}/verify", replacements={"id": key})
        protected(
            "POST /api/v1/admin/archives/{id}/restore", replacements={"id": key}, body={"confirm": False}
        )
        if role == ADMIN:
            entries = db.execute(
                """SELECT * FROM core_audit_event WHERE action IN ('role.granted','role.revoked')
                                  AND actor_user_id=? ORDER BY seq""",
                (user,),
            ).fetchall()
            assert len(entries) == 2 and all(
                r["actor_role_code"] == ADMIN
                and r["scope_id"] == "scope"
                and r["exercise_id"] == "gen"
                and r["object_id"] == grant_id
                and r["operation_id"]
                for r in entries
            )
        replacement = secrets.token_urlsafe()
        call(
            "POST /api/v1/auth/password",
            body={"current_password": PASSWORD, "new_password": replacement},
            expected=401 if not signed else 403 if role == SERVICE else 204,
        )
        if signed and role != SERVICE:
            authenticate(replacement)
        call("POST /api/v1/auth/logout", expected=204 if signed else 401)
        call("GET /api/v1/auth/me", expected=401)
        assert visited == set(POLICY)


def exercise_matrix(client, db, role, csrf):
    """Real requests for every combination. Successful mutations have separate end-to-end fixtures."""
    proof = {"lease_token": "wrong", "digest": "0" * 64, "attempt": 1}
    conditions = dict(baseline_id="foreign", objective_id="foreign", horizon_xt="1970-01-01T01:00:00Z")
    plan = [dict(code="TEST", staff=1, predecessors=[])]
    inputs = {
        "/executions": {"decision_id": "foreign", "reason": "Approved new attempt."},
        "/observations": dict(
            decision_id="foreign",
            run_id="foreign",
            observations=[
                dict(
                    activity_code="TEST",
                    completed_xt="1970-01-01T00:00:00Z",
                    staff_min=1,
                    summary="Fictional handover.",
                )
            ],
        ),
        "/objectives": {"name": "Test goal", "completion": ["TEST"], "deadline_xt": "1970-01-01T01:00:00Z"},
        "/runs": dict(conditions, option_version_id="foreign"),
        "/automatic-study": dict(study_key="0" * 64),
        "/recommendations": dict(conditions, case_set_id="foreign", option_version_ids=["foreign", "other"]),
        "/injections": dict(
            event_template_id="foreign",
            baseline_id="foreign",
            horizon_xt=conditions["horizon_xt"],
            at_xt="1970-01-01T00:05:00Z",
        ),
        "/rehearsals": dict(conditions, option_version_id="foreign", injection_id="other"),
        "/revision": dict(option_version_id="foreign"),
        "/case-sets": dict(
            name="Sample set",
            cases=[dict(name="One", changes=[dict(kind="duration", code="TEST", minutes=1)])],
        ),
        "/case-sets/sample": dict(
            name="Sample set",
            seed=7,
            count=25,
            ranges=[dict(kind="duration", code="TEST", unit="min", distribution="uniform", low=0, high=7)],
        ),
        "/batches": dict(conditions, case_set_id="foreign", option_version_ids=["foreign", "other"]),
        "/options": dict(name="Sample", plan=plan),
        "/versions": dict(plan=plan, reason="Review updated staffing."),
        "/option-generations": conditions,
        "/comparisons": dict(name="Test", reference_run_id="foreign", run_ids=["foreign", "another"]),
        "/decisions": dict(
            comparison_id="foreign",
            option_version_id="foreign",
            primary_run_id="foreign",
            run_ids=["foreign"],
            rationale="Review",
            outstanding_assumptions=[],
            reconsider_condition="Change",
        ),
        "/review-notes": dict(decision_id="foreign", kind="lesson", body="Review"),
        "/admin/demo/reset": {
            "confirm": [{"id": "scope", "name": "Unknown", "generation": "old", "version": 1}]
        },
        "/feed/reset": {"confirm": "Synthetic test"},
        "/feed/speed": {"speed": 2},
        "/feed/pause-points": {"enabled": False},
        "/confirm": proof,
        "/cancel": {**proof, "reason": "Unusable."},
        "/baselines": {"name": "Frozen", "assumption_ids": []},
        "/clock": {"action": "pause"},
        "/assumptions": {
            "field_code": "availability",
            "value": "known_available",
            "reason": "Evidence reviewed.",
        },
        "/reports": {"reports": [{"external_ref": "test"}]},
    }
    before = footprint(db)
    for operation, allowed in OPERATIONS.items():
        method, template = operation.split(" ")
        path = template.format(
            xid="scope",
            sid="foreign",
            rid="foreign",
            bid="foreign",
            aid="foreign",
            id="foreign",
            uid="foreign",
            execution_id="foreign",
            oid="foreign",
            vid="foreign",
            version="1",
            key="foreign",
        )
        if path.endswith("/tracks"):
            path += "?from_xt=1970-01-01T00:00:00Z&to_xt=1970-01-01T00:00:01Z"
        if path.endswith("/stream"):
            path += "?once=true&generation=gen"
        if path.endswith("/replay"):
            path += "?at=1970-01-01T00:00:00.100Z"
        if path.endswith("/storyboard"):
            path += "?run_id=foreign"
        if path.endswith("/endings"):
            path += "?left=foreign&right=other"
        headers = {
            "X-Role": ADMIN,
            "X-User": "target",
            "X-Generation": "old" if method != "GET" else "gen",
            "Idempotency-Key": str(uuid4()),
            "If-Match": '"1"',
        }
        options = {}
        origin = "operational" if "/information/" in path else "synthetic"
        if method != "GET":
            options["json"] = next((v for k, v in inputs.items() if path.endswith(k)), {})
            if "/batches/" in path and "/feed/" not in path and path.endswith("/cancel"):
                options["json"] = {"reason": "Cancel this study."}
            if origin == "operational":
                options["json"] = {
                    "mappings": dict(
                        exercise_ref="REF", record_id="foreign", version=1, previous_seq=0, enabled=True
                    ),
                    "sources": dict(code="OFFICE", name="Operator records", adapter="operator_v1"),
                    "foreign": dict(enabled=False, reason="Withdrawn source"),
                    "reports": dict(
                        reports=[
                            dict(
                                source_id="foreign",
                                native_id="e1",
                                business_key="b1",
                                observed_at="1970-01-01T00:00:00Z",
                                quality=95,
                                values=dict(status="limited"),
                            )
                        ]
                    ),
                    "resolutions": dict(field="status", report_id="foreign", reason="Checked against roster"),
                }[path.rsplit("/", 1)[1]]
            if "/adversary/" in path:
                options["json"] = (
                    {
                        "baseline_id": "foreign",
                        "model_version": "1",
                        "model_sha256": "a" * 64,
                        "config": {"waiting": 2, "arrivals_per_minute": 1, "duration_min": 5},
                    }
                    if path.endswith("/runs")
                    else ({"version": 1} if path.endswith("/cancel") else {})
                )
            if path.endswith("/packages"):
                options = {"content": b"invalid"}
                headers["Content-Type"] = "application/zip"
            if csrf:
                denied = client.request(method, path, headers=headers, **options)
                assert denied.status_code == 403 and denied.json()["code"] == "CSRF_FAILED", (
                    operation,
                    denied.text,
                )
                headers["X-CSRF-Token"] = csrf
        reply = client.request(method, path, headers=headers, **options)
        if role == "anonymous":
            expected = {401}
        elif role not in allowed:
            expected = {403, 404} if "{xid}" in template else {403}
        elif path.endswith("/baselines/preview"):
            # The minimal security fixture deliberately has an incomplete projection.
            expected = {422}
            assert reply.json()["errors"][0]["field"] == "records"
        elif method == "GET":
            expected = (
                {404}
                if any(v in template for v in ("{id}", "{rid}", "{aid}", "{bid}", "{key}", "{oid}", "{sid}"))
                else {200}
            )
        else:
            expected = {422} if path.endswith("/packages") else {409}
        assert reply.status_code in expected, (role, operation, reply.status_code, reply.text[:300])
        assert reply.headers["x-data-origin"] == origin
        if reply.status_code >= 400:
            assert reply.headers["content-type"].startswith("application/problem+json")
            assert reply.json()["data_origin"] == origin
        if reply.status_code in (401, 403, 404):
            assert (
                db.execute(
                    "SELECT count(*) FROM core_audit_event WHERE correlation_id=?",
                    (reply.headers["x-correlation-id"],),
                ).fetchone()[0]
                == 1
            )
    assert before == footprint(db)
