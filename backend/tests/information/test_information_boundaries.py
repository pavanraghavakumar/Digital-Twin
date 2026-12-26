"""Denial, provenance and replay boundaries on separate disposable stores."""

from uuid import uuid4

import pytest

from aimi.core.http import Problem
from aimi.core.http.operations import utc_iso
from aimi.dt.picture import profiles, records
from aimi.dt.picture.common import instant
from aimi.dt.picture.ingest import ingest, validate_report, validate_value
from aimi.dt.picture.projection import project
from tests.information.test_information import call, evidence, receipt, register, submit
from tests.test_wave3 import demo as demo


def test_assignment_loss_corrections_late_claims_and_resolution_guards(demo):
    d = demo
    author = register(d, "CONTROLS")
    actor = author["actor_id"]
    viewer = d.db.execute("SELECT id FROM core_user WHERE username='viewer'").fetchone()[0]
    registry = dict(code="OFFICE-BOOK", name="Office book", adapter="business_v1", actor_id=viewer)
    assert actor in {row["id"] for row in call(d, "/actors")["items"]}
    call(d, "/sources", registry, status=404)
    call(d, "/sources", dict(registry, adapter="operator_v1"), status=404)
    call(d, "/sources", dict(registry, actor_id=actor, code="CONTROLS"), status=409)
    call(d, "/sources/absent/history", status=404)
    assignment = str(uuid4())
    d.db.execute(
        """INSERT INTO core_role_assignment
        (id,user_id,role_code,scope_id,granted_by,granted_at) VALUES(?,?,'DT_PLANNER',?,?,?)""",
        (assignment, viewer, d.north["id"], actor, d.stamp),
    )
    delegated = call(d, "/sources", registry)
    assert not delegated["writable"]
    submit(d, receipt(d, delegated, "foreign"), status=404)
    edit = "/sources/" + delegated["id"]
    reason = dict(enabled=False, reason="End the export window")
    disabled = call(d, edit, reason, version=1, method="PATCH")
    d.db.execute(
        """UPDATE core_role_assignment SET revoked_at=?,revoked_by=?,revoke_reason=?
        WHERE id=?""",
        (d.stamp + 1, actor, "Temporary assignment ended", assignment),
    )
    call(d, edit, dict(reason, enabled=True), version=disabled["version"], method="PATCH", status=404)
    assert not next(row for row in call(d, "/sources")["items"] if row["id"] == delegated["id"])["enabled"]
    row = receipt(d, author, "BASE", values={"status": "available", "area": "A", "x_m": 4, "y_m": 3})
    accepted = submit(d, row)["items"][0]
    rid = accepted["record_id"]
    endpoint = "/records/" + rid + "/resolutions"
    choice = dict(field="status", report_id=accepted["id"], reason="Reviewed against the source book")
    call(d, "/records/missing/resolutions", choice, version=1, status=404)
    call(d, endpoint, dict(choice, supersedes_id="foreign"), version=1, status=409)
    call(d, endpoint, dict(choice, report_id="absent"), version=1, status=404)
    call(d, endpoint, dict(choice, field="x_m"), version=1, status=422)
    call(d, endpoint, choice, version=1, status=422)
    submit(d, receipt(d, author, "CORR", key="ANOTHER", corrects_id=accepted["id"]), status=422)
    assert call(d, "/records")["total"] == 1
    late = receipt(d, author, "LATE", status="unavailable")
    late["observed_at"] = utc_iso(d.stamp - 10000)
    older = submit(d, late)["items"][0]
    call(d, endpoint, dict(choice, report_id=older["id"]), version=2, status=422)
    snapshot = evidence(d, rid)
    assert snapshot["record"]["status"] == "available" and snapshot["total"] == 2
    assert snapshot["resolutions"] == []
    other = register(d, "STORE")
    d.stamp += 121000
    submit(d, receipt(d, other, "CURRENT", status="limited"))
    call(d, endpoint, choice, version=3, status=422)
    assert evidence(d, rid)["record"]["status"] == "limited"


def test_fictional_profiles_validate_metadata_before_projection(demo):
    db = demo.db
    generation = demo.north["generation"]
    row = dict(
        data_origin="synthetic",
        profile="track",
        profile_version=1,
        family="staff",
        source="STF-1",
        external_ref="AUTHORED-TRACK",
        shared_ref="TF-02",
        layer="land",
        quality=80,
        area="NORTH",
        observed_xt="2026-12-25T08:50:00Z",
        received_xt="2026-12-25T08:51:00Z",
        unit="m",
        point_m=[20, 10, 0],
    )
    for change, field in (
        ({"area": "UNDECLARED"}, "area"),
        ({"point_m": None}, "point_m"),
        ({"layer": "air"}, "layer"),
        ({"profile": "image_annotation", "layer": "imagery"}, "annotation"),
        ({"profile": "status", "point_m": None}, "status"),
        ({"profile": "status", "point_m": None, "layer": "coverage", "annotation": "Prepared"}, "coverage_m"),
        ({"unit": "code"}, "unit"),
        ({"profile_version": True}, "profile_version"),
        ({"point_m": [1, 2, "not-a-measurement"]}, "point_m"),
    ):
        with pytest.raises(ValueError, match=field):
            profiles.normalise(db, generation, row | change)
    assert profiles.normalise(db, generation, row)["position"]["y_m"] == 10
    # A valid-looking old summary is not a profile. Neither is a profile event with no wrapper.
    old = dict(
        source_event_key="STF-1/authored",
        source="STF-1",
        external_ref="authored",
        summary=profiles.TAG + "{}",
    )
    assert profiles.unpack(old) is None
    assert (
        profiles.unpack(
            dict(old, source_event_key=profiles.PREFIX + "STF-1/authored", summary="Untyped memo")
        )
        is None
    )
    assert demo.call("/reports?profiles_only=true")["total"] == 0


def test_scoped_windows_untimed_events_and_rejected_report_batches(demo):
    d = demo
    db = d.db
    g = d.north["generation"]
    when = "2026-12-25T09:00:00Z"
    now = instant(when)
    event = str(uuid4())
    event_type = str(uuid4())
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute(
            "INSERT INTO dt_record_type VALUES(?,?,?,?,'event',0,15)",
            (event_type, g, "notice", "Site notices"),
        )
        db.execute(
            """INSERT INTO dt_entity(id,exercise_id,record_type_id,exercise_ref,name,domain,event_xt)
           VALUES(?,?,?,'NOTE-01','Access times changed','air',?)""",
            (event, g, event_type, now),
        )
        project(db, g, {event})
        db.commit()
    except BaseException:
        db.rollback()
        raise
    row = d.call("/records/" + event)
    assert row["position"] is None and not row["tracks_availability"]
    assert all(f["field_code"] != "availability" for f in row["fields"])
    d.call("/records/does-not-exist", code=404)
    assert d.call("/records?q=Access%20times")["total"] == 1
    d.call("/records?q=one&q=two", code=422)
    assert d.call("/records?match_none=true")["total"] == 0
    empty = d.call("/summary?match_none=true")
    assert empty["total"] == 0 and empty["groups"] == []
    filtered = d.call("/summary?group_by=type&availability=known_available")
    assert filtered["filters"]["known_limited"]["match_none"] == "true"
    assert (
        records.freshness_summary(db, g, now)["unreported"] == d.call("/summary")["freshness"]["unreported"]
    )
    assert any(r["position"] for r in d.call("/records", exercise=d.yard)["items"])
    fix = dict(
        area="NORTH", location="HALL", motion_state="stationary", orientation=dict(yaw=0, pitch=0, roll=0)
    )
    common = dict(
        data_origin="synthetic",
        external_ref="CONTROL-01",
        source="STF-1",
        shared_ref="TF-02",
        observed_xt=when,
        received_xt=when,
        values={"status_note": "Opening log"},
    )
    for change, reason in (
        ({"position": dict(fix, x_m=3)}, "Invalid report position"),
        ({"values": {"unregistered": "x"}}, "Invalid material"),
        ({"values": {"availability": "ready"}}, "supported availability"),
        ({"position": fix, "shared_ref": "unknown"}, "registered actor"),
        ({"position": fix, "values": {"area": "STORE"}}, "match its report area"),
        ({"position": fix, "values": {"location": "EQUIPMENT"}}, "Conflicting location"),
        (
            {"position": dict(fix, location=None, x_m=0, y_m=1, z_m=-1), "shared_ref": "NOTE-01"},
            "nonnegative",
        ),
        ({"observed_xt": "2026-12-25T09:00:01Z"}, "Observation"),
        ({"summary": profiles.TAG + "{}"}, "reserved"),
        ({"values": {}}, "needs field values"),
        ({"units": {"status_note": "m"}}, "Units"),
        ({"shared_ref": "NOTE-01", "values": {"availability": "known_available"}}, "does not track"),
        ({"withdraws_id": "unknown"}, "no replacement"),
        ({"withdraws_id": "unknown", "values": {}}, "already withdrawn"),
    ):
        with pytest.raises(ValueError, match=reason):
            validate_report(db, g, common | change, now)
    reserved = db.execute(
        """SELECT json_extract(e.value,'$.source'), json_extract(e.value,'$.external_ref')
        FROM dt_package_update u,json_each(u.payload_json,'$.reports') e WHERE u.exercise_id=? AND u.applied_at IS NULL LIMIT 1""",
        (g,),
    ).fetchone()
    rejected = d.call(
        "/reports",
        [
            dict(common, external_ref="execution:unauthorised"),
            dict(common, source=reserved[0], external_ref=reserved[1]),
        ],
    )["rejected"]
    assert len(rejected) == 2 and "reserved" in rejected[1]["reason"].lower()
    receipt_id = d.call("/reports", [common])["accepted"][0]["report_id"]
    withdrawn = dict(common, external_ref="CONTROL-WITHDRAW", values={}, withdraws_id=receipt_id)
    assert d.call("/reports", [withdrawn])["accepted"][0]["report_id"] != receipt_id
    actor = db.execute("SELECT id FROM core_user WHERE username='demo-planner'").fetchone()[0]
    kwargs = {"actor": actor, "now": d.stamp, "receipt_xt": now}
    with pytest.raises(ValueError, match="transaction"):
        ingest(db, g, [common], **kwargs)
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute("""UPDATE dt_field_def SET allowed_values_json='["checked"]' WHERE code='status_note'""")
        with pytest.raises(ValueError, match="allowed list"):
            validate_value(db, g, "status_note", "outside")
        validate_value(db, g, "status_note", "checked")
        with pytest.raises(Problem):
            ingest(db, g, [], **kwargs)
        with pytest.raises(Problem):
            ingest(db, g, [common], batch_id="wrong-generation", **kwargs)
        before = db.execute("SELECT count(*) FROM dt_report WHERE exercise_id=?", (g,)).fetchone()[0]
        with pytest.raises(Problem):
            ingest(
                db,
                g,
                [dict(common, values={"status_note": "checked"}, external_ref="ROLLBACK"), {}],
                **kwargs,
            )
        assert db.execute("SELECT count(*) FROM dt_report WHERE exercise_id=?", (g,)).fetchone()[0] == before
    finally:
        db.rollback()
