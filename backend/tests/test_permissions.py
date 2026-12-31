"""Permission matrix, stale grants, guarded children and approval separation."""

import pytest
from test_admin_support import grant
from test_admin_support import store as store

from aimi.core.db import Conflict, immediate, resolve, write
from aimi.core.http import Problem
from aimi.core.permissions import (
    SERVICE_ID,
    access_scope,
    authorize,
    check_approval,
    grants,
    migrate,
    require,
    scopes_for,
    verify_child,
)
from aimi.core.permissions.migration import BINDINGS, MATRIX, ROLES


def scope_for(db, user="author", scope="scope", permission="dt.exercise.read", **kw):
    return access_scope(
        db,
        user_id=user,
        scope_id=scope,
        permission=permission,
        operation_id="operation",
        correlation_id="request",
        **kw,
    )


def test_scoped_read_snapshot_rechecks_the_live_assignment(store):
    db, *_ = store
    expected = scope_for(db)
    db.execute("BEGIN")
    try:
        assert scope_for(db) == expected
        assert expected.assignment_id
        assert all("assignment_id" not in item for item in grants(db, "author"))
        with pytest.raises(Conflict, match="STALE_GENERATION"):
            scope_for(db, generation="old")
        db.execute(
            """UPDATE core_role_assignment SET revoked_at=10,revoke_reason='replaced' WHERE id=?""",
            (expected.assignment_id,),
        )
        with pytest.raises(Problem, match="NOT_FOUND"):
            scope_for(db)
        db.execute("""INSERT INTO core_role_assignment(id,user_id,scope_id,role_code,granted_at)
                      VALUES('replacement','author','scope','DT_PLANNER',11)""")
        assert scope_for(db).assignment_id == "replacement"
        assert scope_for(db) != expected
    finally:
        db.rollback()


def test_data_migration_is_exact_idempotent_and_refuses_drift(store):
    db, _, _ = store
    migrate(db)
    assert len(ROLES) == 7 and len(MATRIX) == 20
    assert (
        set(
            tuple(r)
            for r in db.execute(
                "SELECT role_code,permission_code FROM core_role_permission WHERE role_code!='test_owner'"
            )
        )
        == BINDINGS
    )
    db.execute(
        "DELETE FROM core_role_permission WHERE role_code='DT_PLANNER' AND permission_code='dt.clock.control'"
    )
    db.execute("INSERT INTO core_role_permission VALUES ('DT_VIEWER','dt.clock.control')")
    with pytest.raises(ValueError, match="Unexpected"):
        migrate(db)
    assert not db.execute(
        "SELECT 1 FROM core_role_permission WHERE role_code='DT_PLANNER' AND permission_code='dt.clock.control'"
    ).fetchone()
    assert "dt.clock.control" not in grants(db, "author")[-1]["permissions"]


def test_role_scope_validation_cannot_be_bypassed_by_malformed_data(store):
    db, _, _ = store
    grant(db, "none", "DT_PLANNER")
    grant(db, "none", "PLATFORM_ADMIN", "scope")
    assert grants(db, "none") == []
    with pytest.raises(ValueError, match="inconsistent"):
        migrate(db)
    with pytest.raises(ValueError, match="Unknown"):
        require("unknown")


def test_matrix_checks_every_grant_and_all_permissions(store):
    db, other, _ = store
    identities = {
        "PLATFORM_ADMIN": "admin",
        "SECURITY_AUDITOR": "audit",
        "DT_PLANNER": "author",
        "DT_VIEWER": "author",
        "DT_DECISION_OWNER": "owner",
        "INGEST_SERVICE": SERVICE_ID,
        "DT_REVIEWER": "none",
    }
    grant(db, "none", "DT_REVIEWER", "scope")
    for role, user in identities.items():
        scope = None if ROLES[role][1] == "global" else other if role == "DT_VIEWER" else "scope"
        for permission in MATRIX:
            if (role, permission) in BINDINGS:
                actor = authorize(db, user, permission, scope_id=scope, role=role)
                assert (actor.role, actor.global_access) == (role, scope is None)
                assert actor.scopes == (frozenset({scope}) if scope else frozenset())
            else:
                with pytest.raises(Problem):
                    authorize(db, user, permission, scope_id=scope, role=role)


def test_multi_role_filter_before_total_and_404_equivalence(store):
    db, other, generation = store
    assert set(scopes_for(db, "author", "dt.exercise.read")) == {"scope", other}
    assert scopes_for(db, "author", "dt.exercise.reset") == ("scope",)
    assert not scopes_for(db, "admin", "dt.exercise.read")
    assert not scopes_for(db, "none", "dt.exercise.read")
    assert scope_for(db, scope=other).generation == generation
    assert scope_for(db, permission="dt.exercise.reset").role == "DT_PLANNER"
    with pytest.raises(Problem) as denied:
        scope_for(db, scope=other, permission="dt.exercise.reset")
    assert denied.value.status == 403
    errors = []
    for foreign in ("not-an-exercise", other):
        with pytest.raises(Problem) as missing:
            scope_for(db, "owner", foreign)
        errors.append((missing.value.status, missing.value.code, missing.value.detail))
    assert errors[0] == errors[1] and errors[0][0] == 404
    assert {g["content_version"] for g in grants(db, "author")} == {"pkg"}
    with pytest.raises(Conflict, match="STALE_GENERATION"):
        scope_for(db, scope=other, generation="gen")


@pytest.mark.parametrize(
    "kind,identifier,parent",
    [
        ("report", "report", ("entity", "entity")),
        ("option_version", "version", ("option", "plan")),
        ("execution", "execution", ("decision", "decision")),
        ("run", "run", ("comparison", "compare")),
        ("area", "area", None),
        ("baseline", "baseline", None),
        ("entity", "entity", None),
    ],
)
def test_child_and_parent_matching_inside_each_generation(store, kind, identifier, parent):
    db, other, _ = store
    verify_child(db, scope_for(db), kind, identifier, parent=parent)
    with pytest.raises(Problem) as missing:
        verify_child(db, scope_for(db, scope=other), kind, identifier, parent=parent)
    assert missing.value.status == 404
    if parent:
        with pytest.raises(Problem) as wrong:
            verify_child(db, scope_for(db), kind, identifier, parent=(parent[0], "current"))
        assert wrong.value.status == 404


def test_historical_planner_cannot_approve_same_option_and_admin_cannot_bypass(store):
    db, _, _ = store
    grant(db, "author", "DT_DECISION_OWNER", "scope")
    db.execute(
        "UPDATE core_role_assignment SET revoked_at=1,revoke_reason='changed' WHERE role_code='DT_PLANNER'"
    )
    with pytest.raises(Problem) as denied:
        immediate(db, lambda c: check_approval(c, scope_for(c, permission="dt.decision.record"), "version"))
    assert denied.value.status == 403
    immediate(
        db, lambda c: check_approval(c, scope_for(c, "owner", permission="dt.decision.record"), "version")
    )
    grant(db, "owner", "PLATFORM_ADMIN")
    with pytest.raises(Problem):
        scope_for(db, "owner", permission="dt.decision.record")
    with pytest.raises(Conflict, match="PERMISSION_DENIED"):
        resolve(
            db,
            actor="owner",
            role="DT_DECISION_OWNER",
            permission="dt.decision.record",
            scope_id="scope",
            operation_id="op",
            correlation_id="trace",
        )


def test_revocation_and_activation_stop_old_unit_before_callback(store):
    db, _, _ = store
    scope = scope_for(db, permission="dt.clock.control")

    def change(c):
        c.execute("""INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,package_id,start_xt,clock_xt)
            SELECT 'new',scope_id,2,starting_snapshot,name,context,package_id,start_xt,start_xt FROM dt_exercise WHERE id='gen'""")
        c.execute("UPDATE dt_exercise_scope SET active_id='new' WHERE id='scope'")
        c.execute(
            "INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id) VALUES('scope','new',10,'reset')"
        )

    immediate(db, change)
    with pytest.raises(Conflict, match="STALE_GENERATION"):
        write(
            db,
            scope,
            lambda c: pytest.fail("stale callback"),
            action="clock.control",
            object_type="clock",
            object_id="gen",
        )
    active = scope_for(db, permission="dt.clock.control")
    assert active.generation == "new"
    db.execute(
        "UPDATE core_role_assignment SET revoked_at=10,revoke_reason='revoked' WHERE role_code='DT_PLANNER'"
    )
    with pytest.raises(Conflict, match="NOT_FOUND"):
        write(
            db,
            active,
            lambda c: pytest.fail("unauthorized callback"),
            action="clock.control",
            object_type="clock",
            object_id="new",
        )


def test_operational_sql_filters_before_counts_search_page_and_stream_queries(store, tmp_path):
    from sqlalchemy import column, create_engine, func, select, table
    from sqlalchemy.pool import NullPool

    from aimi.core.db import connect
    from aimi.core.permissions import permitted_generations

    db, other, generation = store
    grant(db, "author", "DT_REVIEWER", "scope")
    db.executemany(
        "INSERT INTO core_change_event(occurred_at,topic,object_id,exercise_id) VALUES(1,'changed',?,?)",
        [("first", "gen"), ("second", generation), ("global", None)],
    )
    stream = table("core_change_event", column("object_id"), column("exercise_id"), column("topic"))
    engine = create_engine("sqlite://", creator=lambda: connect(tmp_path / "aimi.sqlite"), poolclass=NullPool)

    def search(conn, user, permission):
        filtered = stream.c.exercise_id.in_(permitted_generations(user, permission)) & (
            stream.c.topic == "changed"
        )
        total = conn.scalar(select(func.count()).select_from(stream).where(filtered))
        names = conn.scalars(
            select(stream.c.object_id).where(filtered).order_by(stream.c.object_id).limit(1)
        ).all()
        return total, names

    try:
        with engine.connect() as conn:
            assert search(conn, "author", "dt.exercise.read") == (2, ["first"])
            assert search(conn, "author", "dt.exercise.reset") == (1, ["first"])
            assert search(conn, "none", "dt.exercise.read") == (0, [])
            assert search(conn, "admin", "dt.exercise.read") == (0, [])
            assert search(conn, SERVICE_ID, "dt.feed.run") == (1, ["first"])
            db.execute(
                "UPDATE core_role_assignment SET revoked_at=1,revoke_reason='test' WHERE role_code='DT_VIEWER'"
            )
            assert search(conn, "author", "dt.exercise.read") == (1, ["first"])
            grant(db, "author", "PLATFORM_ADMIN")
            grant(db, "author", "DT_DECISION_OWNER", "scope")
            assert search(conn, "author", "dt.decision.record") == (0, [])
    finally:
        engine.dispose()


def test_assets_tasks_and_cache_rechecks_do_not_disclose_foreign_generation(store):
    db, other, generation = store
    db.execute("""INSERT INTO core_task(id,kind,payload_json,exercise_id,dedupe_key,not_before_at,created_at)
      VALUES('job','probe','{}','gen','k',1,1)""")
    db.execute("""INSERT INTO dt_scene(id,package_id,scene_code,revision,domain,layers_json)
       VALUES('scene','pkg','code','1','land','{}')""")
    current = scope_for(db)
    verify_child(db, current, "task", "job")
    verify_child(db, current, "scene", "scene", parent=("package", "pkg"))
    with pytest.raises(Problem, match="NOT_FOUND"):
        verify_child(db, current, "scene", "scene", parent=("package", "wrong"))
    with pytest.raises(Problem, match="NOT_FOUND"):
        verify_child(db, scope_for(db, scope=other), "task", "job")
    db.execute("UPDATE core_role_assignment SET revoked_at=2,revoke_reason='removed' WHERE user_id='author'")
    with pytest.raises(Problem, match="NOT_FOUND"):
        verify_child(db, current, "task", "job")


@pytest.mark.parametrize(
    "user,role,permission",
    [("none", "INGEST_SERVICE", "dt.feed.run"), (SERVICE_ID, "DT_VIEWER", "dt.exercise.read")],
)
def test_malformed_service_binding_cannot_authorize_resolve_publish_or_filter(
    store, tmp_path, user, role, permission
):
    from sqlalchemy import create_engine
    from sqlalchemy.pool import NullPool

    from aimi.core.db import AccessScope, connect
    from aimi.core.permissions import permitted_generations

    db, *_ = store
    grant(db, user, role, "scope")
    assert not any(g["role_code"] == role for g in grants(db, user))
    with pytest.raises(Problem):
        authorize(db, user, permission, scope_id="scope", role=role)
    with pytest.raises(Conflict):
        resolve(
            db,
            actor=user,
            role=role,
            scope_id="scope",
            permission=permission,
            operation_id="op",
            correlation_id="req",
        )
    forged = AccessScope(user, role, permission, "scope", "gen", "req", "op")
    with pytest.raises(Conflict):
        write(
            db,
            forged,
            lambda c: pytest.fail("forged grant entered write"),
            action="test",
            object_type="task",
            object_id="job",
        )
    engine = create_engine("sqlite://", creator=lambda: connect(tmp_path / "aimi.sqlite"), poolclass=NullPool)
    try:
        with engine.connect() as conn:
            assert conn.scalars(permitted_generations(user, permission, role=role)).all() == []
    finally:
        engine.dispose()
    with pytest.raises(ValueError, match="service"):
        migrate(db)


def test_commit_gate_rolls_back_self_approval_including_evidence_and_allows_independent_decision(store):
    db, *_ = store
    grant(db, "author", "DT_DECISION_OWNER", "scope")

    def publish(actor):
        scope = scope_for(db, actor, permission="dt.decision.record")

        def decide(c):
            c.execute("INSERT INTO dt_decision_run VALUES ('next-decision','run')")
            c.execute(
                """INSERT INTO dt_decision VALUES ('next-decision','gen','version','compare','run',
                'Reconsidered','[]','New circumstances',?,2000,2001,'decision','Review')""",
                (actor,),
            )

        write(
            db, scope, decide, action="decision.recorded", object_type="decision", object_id="next-decision"
        )

    with pytest.raises(Problem, match="PERMISSION_DENIED"):
        publish("author")
    for table, field in (
        ("dt_decision_run", "decision_id"),
        ("dt_decision", "id"),
        ("core_audit_event", "object_id"),
        ("core_change_event", "object_id"),
    ):
        assert not db.execute(f"SELECT 1 FROM {table} WHERE {field}='next-decision'").fetchone()
    publish("owner")
    assert db.execute("SELECT decided_by FROM dt_decision WHERE id='next-decision'").fetchone()[0] == "owner"
    assert (
        db.execute("SELECT actor_role_code FROM core_audit_event WHERE object_id='next-decision'").fetchone()[
            0
        ]
        == "DT_DECISION_OWNER"
    )


def test_cached_reply_must_reauthorize_after_revocation_and_before_replay(store):
    from aimi.core.http.operations import Operation, once

    db, *_ = store
    op = Operation("author", "POST", "/api/v1/tasks", "idempotency", "scope", "gen")

    def request(c):
        active = access_scope(
            c,
            user_id=op.actor,
            scope_id=op.scope,
            permission="dt.run.execute",
            correlation_id="request",
            operation_id="operation",
            generation=op.generation,
        )
        assert active.role == "DT_PLANNER"
        return once(c, op, {"option": "version"}, 12, lambda: (201, {"result": "permitted"}))

    assert immediate(db, request) == (201, {"result": "permitted"})
    assert immediate(db, request) == (201, {"result": "permitted"})
    db.execute("UPDATE core_role_assignment SET revoked_at=2,revoke_reason='removed' WHERE user_id='author'")
    with pytest.raises(Problem, match="NOT_FOUND"):
        immediate(db, request)
    assert db.execute("SELECT COUNT(*) FROM core_idempotency WHERE user_id='author'").fetchone()[0] == 1


def test_revoked_then_reissued_grant_cannot_resurrect_resolved_access(store):
    db, *_ = store
    old = scope_for(db, permission="dt.clock.control")
    db.execute(
        "UPDATE core_role_assignment SET revoked_at=10,revoke_reason='expire' WHERE role_code='DT_PLANNER'"
    )
    db.execute("""INSERT INTO core_role_assignment(id,user_id,scope_id,role_code,granted_at)
                  VALUES('replacement','author','scope','DT_PLANNER',11)""")
    with pytest.raises((Conflict, Problem), match="NOT_FOUND"):
        verify_child(db, old, "task", "unpublished")
    with pytest.raises((Conflict, Problem), match="NOT_FOUND"):
        verify_child(db, old, "report", "report")
    entered = []
    with pytest.raises(Conflict, match="NOT_FOUND"):
        write(
            db,
            old,
            lambda c: entered.append(True),
            action="clock.changed",
            object_type="clock",
            object_id="gen",
        )
    assert entered == []
    fresh = scope_for(db, permission="dt.clock.control")
    assert fresh != old
    write(
        db,
        fresh,
        lambda c: entered.append(True),
        action="clock.changed",
        object_type="clock",
        object_id="gen",
    )
    assert entered == [True]


def test_admin_approval_remains_forbidden_when_management_permissions_are_missing(store):
    db, *_ = store
    grant(db, "owner", "PLATFORM_ADMIN")
    db.execute("DELETE FROM core_role_permission WHERE role_code='PLATFORM_ADMIN'")
    assert not any("dt.decision.record" in g["permissions"] for g in grants(db, "owner"))
    with pytest.raises(Problem, match="PERMISSION_DENIED"):
        authorize(db, "owner", "dt.decision.record", scope_id="scope")


def test_read_only_grant_cannot_enter_a_business_write_or_allocate_receipts(store):
    from aimi.core.db import record_receipt

    db, other, _ = store
    viewer = scope_for(db, scope=other)
    entered = []
    with pytest.raises(Conflict, match="PERMISSION_DENIED"):
        write(
            db,
            viewer,
            lambda c: entered.append(True),
            action="report.changed",
            object_type="report",
            object_id="other",
        )
    assert entered == []
    with pytest.raises(Conflict, match="PERMISSION_DENIED"):
        immediate(db, lambda c: record_receipt(c, viewer, received_xt=1, kind="report", object_id="other"))


@pytest.mark.parametrize(
    "actor,role,permission",
    [
        ("admin", "PLATFORM_ADMIN", "core.user.manage"),
        ("audit", "SECURITY_AUDITOR", "core.audit.read"),
        (SERVICE_ID, "INGEST_SERVICE", "dt.feed.run"),
    ],
)
def test_management_and_service_grants_cannot_read_operational_receipts(store, actor, role, permission):
    from aimi.core.db import receipt_history

    db, *_ = store
    with pytest.raises(Conflict, match="PERMISSION_DENIED|NOT_FOUND"):
        scope = resolve(
            db,
            actor=actor,
            role=role,
            permission=permission,
            scope_id="scope",
            correlation_id="req",
            operation_id="op",
        )
        receipt_history(db, scope)


def test_mismatched_active_pointer_fails_closed_in_scope_and_sql_guard(store, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.pool import NullPool

    from aimi.core.db import connect
    from aimi.core.permissions import permitted_generations

    db, _, foreign = store
    engine = create_engine("sqlite://", creator=lambda: connect(tmp_path / "aimi.sqlite"), poolclass=NullPool)
    try:
        with engine.connect() as conn:
            # Deferred FKs allow a transient mismatch during replacement. It must never authorize a read.
            conn.exec_driver_sql("BEGIN IMMEDIATE")
            conn.exec_driver_sql("UPDATE dt_exercise_scope SET active_id=? WHERE id='scope'", (foreign,))
            raw = conn.connection.driver_connection
            assert conn.scalars(permitted_generations("owner")).all() == []
            with pytest.raises(Conflict, match="NOT_FOUND"):
                resolve(
                    raw,
                    actor="owner",
                    role="DT_DECISION_OWNER",
                    permission="dt.exercise.read",
                    scope_id="scope",
                    operation_id="op",
                    correlation_id="req",
                )
            conn.rollback()
    finally:
        engine.dispose()


@pytest.mark.parametrize("permission", ["dt.report.ingest", "dt.feed.run"])
def test_ingest_context_may_validate_feed_work_but_not_probe_planning_evidence(store, permission):
    db, *_ = store
    service = scope_for(db, SERVICE_ID, permission=permission)
    batch = db.execute("SELECT id FROM core_feed_batch WHERE exercise_id='gen'").fetchone()[0]
    verify_child(db, service, "feed_batch", batch)
    for kind, value in (
        ("decision", "decision"),
        ("option_version", "version"),
        ("run", "run"),
        ("baseline", "baseline"),
    ):
        with pytest.raises(Problem, match="NOT_FOUND"):
            verify_child(db, service, kind, value)


def test_nested_parent_must_belong_to_same_scope_even_when_foreign_key_exists(store):
    db, other, foreign = store
    db.execute(
        """INSERT INTO dt_area(id,exercise_id,code,name,boundary_json) VALUES('opposite',?,'other','Foreign','{}')""",
        (foreign,),
    )
    db.execute("""INSERT INTO dt_location(id,area_id,code,name,x_m,y_m,z_m) VALUES('a-location','area','a','Location',1,2,3),
       ('b-location','opposite','b','Location',1,2,3)""")
    a = scope_for(db)
    b = scope_for(db, scope=other)
    verify_child(db, a, "location", "a-location", parent=("area", "area"))
    verify_child(db, b, "location", "b-location", parent=("area", "opposite"))
    for child, parent in (
        ("a-location", "opposite"),
        ("b-location", "area"),
        ("b-location", "opposite"),
        ("missing", "missing"),
    ):
        with pytest.raises(Problem, match="NOT_FOUND"):
            verify_child(db, a, "location", child, parent=("area", parent))
