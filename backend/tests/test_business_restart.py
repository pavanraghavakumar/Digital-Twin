"""Reopen both stores after a business revision and an independently approved simulation."""

from contextlib import ExitStack, closing
from types import SimpleNamespace

from information.test_information import call as read_journal
from test_business_bridge import capture, info, link, publish
from test_decision_path import approve, compare, setup, simulate
from test_wave3 import Demo

from aimi.app import create_app
from aimi.core.db import connect


def journal(d, client=None):
    client = client or d.http
    client.headers.update({"X-Generation": d.north["generation"], "If-Match": '"1"'})
    return SimpleNamespace(base="dt/exercises/" + d.north["id"], client=client, request=d.call)


def replay(d, reader, after, receipt):
    route = f"/stream?once=true&generation={d.north['generation']}&after="
    events = read_journal(d, route + str(after), client=reader.client)
    assert [e["predecessor"] for e in events] == [after] + [e["seq"] for e in events[:-1]]
    assert events[-1]["seq"] == receipt["seq"]
    assert read_journal(d, route + str(receipt["seq"]), client=reader.client) == []


def source(x, code):
    actors = info(x, "/actors")["items"]
    planner = next(row["id"] for row in actors if row["username"] == "demo-planner")
    return info(
        x,
        "/sources",
        dict(code=code, name=code, adapter="business_v1", actor_id=planner, trust=90, interval_minutes=60),
    )


def approval_rows(db, identity):
    return [
        tuple(row)
        for row in db.execute(
            "SELECT * FROM core_audit_event WHERE action='dt.decision.recorded' AND object_id=?",
            (identity,),
        )
    ]


def test_reopen_after_revision_keeps_reviewed_runs_approval_and_conflict(tmp_path):
    path = tmp_path / "aimi.sqlite"
    with ExitStack() as stack:
        d = setup(Demo(stack, path))
        x = journal(d)
        current = d.plans["Current"]["option_version_id"]
        inputs = dict(d.conditions, option_version_id=current)
        control = simulate(d, dict(inputs, baseline_id=d.restricted["id"]))
        roster = source(x, "ROSTER")
        first = publish(x, roster, "first", observed=d.stamp)
        info(x, payload=link(x, first))
        unused = d.call("/baselines", capture(x, "Exercise only", business_inputs=[]))
        unlinked = simulate(d, dict(inputs, baseline_id=unused["id"]))
        assert not control["completion_xt"] and unlinked["activities"] == control["activities"]

        frozen = d.call("/baselines", capture(x, "Reviewed roster"))
        inputs["baseline_id"] = frozen["id"]
        d.plans = {
            label: simulate(d, dict(inputs, option_version_id=d.plans[label]["option_version_id"]))
            for label in ("Current", "Fast")
        }
        assert all(run["completion_xt"] for run in d.plans.values())
        d.ids = [item["id"] for item in d.plans.values()]
        d.comparison = compare(d, "Current", d.ids)
        decision = approve(d)
        decision_path = "/decisions/" + decision["id"]
        approved = d.call(decision_path, client=d.owner)
        audit = approval_rows(d.db, decision["id"])
        assert len(audit) == 1

        reader = journal(d, d.owner)
        before_change = info(reader, "/snapshot")["seq"]
        d.stamp += 1000
        changed = publish(x, roster, "second", "unavailable", observed=d.stamp)
        revised = d.call("/baselines", capture(x, "Revised roster"))
        later = simulate(d, dict(inputs, baseline_id=revised["id"]))
        assert not later["completion_xt"] and revised["id"] != frozen["id"]
        replay(d, reader, before_change, changed)
        for session in (x, reader):
            assert info(session, "/mappings?baseline_id=" + frozen["id"])["items"][0]["changed"]
            assert not info(session, "/mappings?baseline_id=" + revised["id"])["items"][0]["changed"]
            saved = d.call("/runs/" + later["id"], client=session.client)
            assert saved["result_sha256"] == later["result_sha256"]
        before_dispute = info(reader, "/snapshot")["seq"]
        dispute = publish(x, source(x, "OTHER"), "third", observed=d.stamp)
        for session in (x, reader):
            replay(d, session, before_dispute, dispute)
            assert "conflict" in info(session)["items"][0]["blocked"]
        d.call("/baselines", capture(x, "Disputed roster"), code=409)
        # Only the two live workspace cursors can advance after the revision.
        latest = d.call(decision_path, client=d.owner)
        assert latest["seq"] > approved["seq"]
        assert latest["committed_seq"] > approved["committed_seq"]
        assert latest == dict(approved, seq=latest["seq"], committed_seq=latest["committed_seq"])

    # Shut down the HTTP clients and original DB connections before reopening.
    # Do not use Demo.__init__ a second time, which would reseed the store.
    with ExitStack() as stack:
        d.stack = stack
        d.db = stack.enter_context(closing(connect(path)))
        d.app = create_app(path, feed_token=d.token, now=lambda: d.stamp)
        d.http = d.client("demo-planner")
        owner = d.client("demo-owner")
        x = journal(d)
        for session in (x, journal(d, owner)):
            replay(d, session, before_dispute, dispute)
            assert "conflict" in info(session)["items"][0]["blocked"]
        repeated = publish(x, roster, "second", "unavailable", observed=d.stamp)
        assert repeated["result"] == "duplicate" and repeated["seq"] == changed["seq"]
        assert d.call(decision_path, client=owner) == latest
        assert approval_rows(d.db, decision["id"]) == audit
        assert d.call("/comparisons/" + d.comparison["id"])["runs"] == d.comparison["runs"]
        for baseline in (unused, frozen, revised):
            saved = d.call("/baselines/" + baseline["id"])
            assert saved["content_sha256"] == baseline["content_sha256"]
        for run in (control, unlinked, *d.plans.values(), later):
            saved = d.call("/runs/" + run["id"])
            assert saved["result_sha256"] == run["result_sha256"]
            assert saved["baseline_id"] == run["baseline_id"]
        assert d.db.execute("PRAGMA foreign_key_check").fetchall() == []
