"""Offline replay and conflict resolution against disposable, independently authorised sources."""

import json
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from contextlib import ExitStack, closing
from multiprocessing import get_context
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient

from aimi.app import create_app
from aimi.core.db import connect
from aimi.core.http.operations import utc_iso
from aimi.dt.information import fusion, storage
from aimi.feed.__main__ import sign_in
from tests.information.test_information import call, evidence, receipt, register, submit
from tests.test_wave3 import Demo
from tests.test_wave3 import demo as demo


def _journal(path):
    with storage.opened(path) as db:
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        return tuple(db.iterdump())


def test_parallel_retry_commits_once_and_padded_disable_reason_has_no_effect(demo):
    d = demo
    source = register(d, "SUPPLY")
    report = receipt(d, source, "delivery")
    barrier = Barrier(2, timeout=20)

    def send(_):
        barrier.wait()
        return submit(d, report, key="lost-response")

    with ThreadPoolExecutor(max_workers=2) as clients:
        first, second = clients.map(send, range(2))
    assert first == second and first["accepted"] == 1
    assert evidence(d, first["items"][0]["record_id"])["total"] == 1
    with storage.opened(d.path) as db:
        assert (
            db.execute(
                "SELECT count(*) FROM info_audit WHERE action='information.reports.received'"
            ).fetchone()[0]
            == 1
        )
        assert (
            db.execute(
                "SELECT count(*) FROM info_change WHERE topic='information.reports.received'"
            ).fetchone()[0]
            == 1
        )
    before = _journal(d.path)
    call(
        d,
        "/sources/" + source["id"],
        dict(enabled=False, reason="  x  "),
        method="PATCH",
        version=1,
        status=422,
    )
    assert _journal(d.path) == before


def _check_after_restart(path, north, stamp, submissions, expected, grant):
    """Run with a new interpreter, ASGI lifespan, SQLite connections and login sessions."""
    credentials = json.loads((path.parent / "credentials.json").read_text())
    app = create_app(path, now=lambda: stamp)
    context = SimpleNamespace(north=north)
    with ExitStack() as stack:
        clients = {}
        for account, report, result in submissions:
            if account not in clients:
                client = stack.enter_context(TestClient(app, base_url="http://127.0.0.1/api/v1/"))
                client.headers["X-CSRF-Token"] = sign_in(
                    client, {"username": account, "password": credentials[account]}
                )
                clients[account] = client
            context.http = clients[account]
            assert submit(context, report, key=report["native_id"]) == result

        # Compare every receipt and decision, not just the latest status.
        rid = expected["record"]["id"]
        for seq in range(expected["items"][-1]["seq"], expected["seq"] + 1):
            snapshot = evidence(context, rid, seq)
            item = snapshot["record"]
            assert call(context, "/snapshot?as_of_seq=" + str(seq))["items"] == [item]
            with storage.opened(path) as db:
                g = north["generation"]
                computed = fusion.derive(fusion.claims(db, g, rid, seq), fusion.heads(db, g, rid, seq))
                state = db.execute(
                    "SELECT state_json FROM info_state_log WHERE generation=? AND id=? AND seq=?",
                    (g, rid, seq),
                ).fetchone()
                assert json.loads(state[0]) == list(computed.values())
                if seq == expected["seq"]:
                    index = db.execute(
                        "SELECT field,report_id FROM info_winner WHERE generation=? AND record_id=?", (g, rid)
                    )
                    assert dict(index) == {field: row["report_id"] for field, row in computed.items()}
        current = evidence(context, rid)
        for name in ("items", "resolutions", "record", "total", "seq"):
            assert current[name] == expected[name]
        with closing(connect(path)) as db:
            db.execute(
                """UPDATE core_role_assignment SET revoked_at=?,revoked_by=?,revoke_reason=?
                WHERE id=?""",
                (stamp, expected["items"][-1]["actor_id"], "Export completed", grant),
            )
        submit(context, submissions[1][1], client=clients["viewer"], key="export", status=403)


def test_independent_writers_replay_every_receipt_and_race_single_successor(tmp_path):
    path = tmp_path / "aimi.sqlite"
    with ExitStack() as stack:
        d = Demo(stack, path)
        office = register(d, "OFFICE")
        actor = d.db.execute("SELECT id FROM core_user WHERE username='viewer'").fetchone()[0]
        grant = str(uuid4())
        d.db.execute(
            """INSERT INTO core_role_assignment
            (id,user_id,role_code,scope_id,granted_by,granted_at) VALUES(?,?,'DT_PLANNER',?,?,?)""",
            (grant, actor, d.north["id"], office["actor_id"], d.stamp),
        )
        partner = register(d, "EXPORT", adapter="business_v1", actor_id=actor, trust=75)
        business = d.client("viewer")
        submissions = []

        def post(report, client=None):
            result = submit(d, report, key=report["native_id"], client=client)
            submissions.append(("viewer" if client else "demo-planner", report, result))
            return result["items"][0]

        main = post(
            receipt(
                d,
                office,
                "office",
                aliases=["ANNEX"],
                values=dict(name="Store", status="available", capacity=4, area="A", x_m=4, y_m=10),
            )
        )
        rid = main["record_id"]
        d.stamp += 1000
        raw = receipt(d, partner, "export", "ANNEX", values=dict(status="limited", capacity=0))
        other = post(raw, business)
        assert other["record_id"] == rid
        disputed = evidence(d, rid)["record"]
        assert {f["field"] for f in disputed["fields"] if f["conflict"]} == {"status", "capacity"}
        assert {f["confidence"] for f in disputed["fields"] if f["conflict"]} == {30}
        endpoint = "/records/" + rid + "/resolutions"
        choice = dict(field="status", report_id=main["id"], reason="Checked the office record.")
        original = call(d, endpoint, choice, version=2)
        barrier = Barrier(2, timeout=20)

        def revise(client):
            barrier.wait()
            return call(
                d,
                endpoint,
                dict(choice, supersedes_id=original["id"], report_id=other["id"]),
                version=3,
                client=client,
                status={200, 409},
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(revise, (business, d.http)))
        assert sum(row.get("code") == "VERSION_CONFLICT" for row in results) == 1
        revised = evidence(d, rid)
        assert len(revised["resolutions"]) == 2
        assert revised["resolutions"][0]["supersedes_id"] == original["id"]
        assert revised["record"]["status"] == "limited"
        d.stamp += 1000
        post(dict(receipt(d, office, "lag", status="unavailable"), observed_at=utc_iso(d.stamp - 360000)))
        assert evidence(d, rid)["record"]["status"] == "limited"
        corrected = post(
            receipt(
                d,
                partner,
                "correct",
                "ANNEX",
                corrects_id=other["id"],
                values=dict(status="available", capacity=4, work_minutes=0),
            ),
            business,
        )
        final = evidence(d, rid)
        projected = {f["field"]: (f["value"], f["report_id"]) for f in final["record"]["fields"]}
        assert projected == {
            "name": ("Store", main["id"]),
            "area": ("A", main["id"]),
            "x_m": (4, main["id"]),
            "y_m": (10, main["id"]),
            "status": ("available", corrected["id"]),
            "capacity": (4, corrected["id"]),
            "work_minutes": (0, corrected["id"]),
        }
        assert final["total"] == 4 and not final["record"]["has_conflict"]
        for source, native_ids in ((office, ["lag", "office"]), (partner, ["correct", "export"])):
            rows = call(d, "/sources/" + source["id"] + "/history")["items"]
            assert [row["native_id"] for row in rows] == native_ids
            assert {row["actor_id"] for row in rows} == {source["actor_id"]}
        before = _journal(path)
        submit(d, raw, status=404)
        submit(d, raw, client=business, ex=d.yard, status={403, 404})
        submit(d, dict(raw, source_id=str(uuid4())), status=404)
        submit(d, dict(raw, values={"x_m": 0}), client=business, status=422)
        assert _journal(path) == before

    with ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn")) as worker:
        worker.submit(_check_after_restart, path, d.north, d.stamp, submissions, final, grant).result(
            timeout=90
        )
    assert _journal(path) == before


def test_disputed_points_are_resolved_as_one_area_claim(demo):
    d = demo
    office, partner = register(d, "OFFICE"), register(d, "PARTNER")

    def position(source, key, **values):
        d.stamp += 1000
        return submit(d, receipt(d, source, key, values=values))["items"][0]

    first = position(office, "first", area="A", x_m=0, y_m=-2)
    second = position(partner, "second", area="B", x_m=6, y_m=7)
    rid = first["record_id"]
    endpoint = "/records/" + rid + "/resolutions"
    choice = dict(field="area", report_id=first["id"], reason="Checked both signed office records.")
    decision = call(d, endpoint, choice, version=2)
    selected = evidence(d, rid)["record"]
    assert (selected["area"], selected["x_m"], selected["y_m"]) == ("A", 0, -2)
    assert not selected["has_conflict"]
    assert {f["report_id"] for f in selected["fields"]} == {first["id"]}
    assert {f["resolution_id"] for f in selected["fields"]} == {decision["id"]}
    # The choice is not retrospective. Both original reports remain available.
    before = evidence(d, rid, second["seq"])
    assert (before["record"]["area"], before["record"]["x_m"], before["record"]["y_m"]) == ("B", 6, 7)
    assert before["record"]["has_conflict"] and before["total"] == 2

    # Direct coordinate decisions are forbidden. Contradictory positions in the
    # same area must therefore expose a resolvable dispute on the area itself.
    third = position(partner, "third", area="A", x_m=0, y_m=7)
    disputed = evidence(d, rid)["record"]
    assert next(f for f in disputed["fields"] if f["field"] == "area")["conflict"]
    call(d, endpoint, dict(choice, field="y_m"), version=4, status=422)
    call(d, endpoint, dict(choice, supersedes_id=decision["id"], report_id=third["id"]), version=4)
    updated = evidence(d, rid)["record"]
    assert (updated["area"], updated["x_m"], updated["y_m"]) == ("A", 0, 7)
    assert not updated["has_conflict"]
    position(partner, "move", area="C")
    moved = evidence(d, rid)["record"]
    assert moved["area"] == "C" and moved["x_m"] is moved["y_m"] is None


def test_old_business_receipts_are_stale_and_distinct_from_unreported(demo):
    d = demo
    source = register(d, "HISTORY")
    rows = [
        dict(receipt(d, source, "old", key="OLD"), observed_at="1960-01-01T00:00:00Z"),
        dict(receipt(d, source, "edge", key="EDGE"), observed_at="1969-12-31T23:56:30Z"),
        receipt(d, source, "empty", key="EMPTY", values={"name": "No status yet"}),
    ]
    saved = submit(d, *rows)
    for query in ("", "?as_of_seq=" + str(saved["seq"])):
        page = call(d, "/snapshot" + query)
        assert page["total"] == 3 and page["stale"] == 2
        assert [r["freshness"] for r in page["items"]] == ["stale", "unreported", "stale"]
    stale = call(d, "/records?freshness=stale")
    assert stale["total"] == len(stale["items"]) == 2
    assert all(f["confidence"] == 0 for r in stale["items"] for f in r["fields"])
    unknown = call(d, "/records?freshness=unreported")
    assert unknown["total"] == 1 and unknown["items"][0]["business_key"] == "EMPTY"
    assert {r["observed_at"] for r in call(d, "/sources/" + source["id"] + "/history")["items"]} == {
        "1960-01-01T00:00:00.000Z",
        "1969-12-31T23:56:30.000Z",
        utc_iso(d.stamp),
    }
