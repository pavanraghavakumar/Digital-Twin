"""Compare compact live projections and normal reads on the same SQLite snapshot."""

from contextlib import closing

from aimi.core.db import connect
from aimi.dt.information import queries, stream
from tests.information.test_information import call, receipt, register, submit
from tests.test_wave3 import demo as demo


def events(d, after=0):
    return call(d, f"/stream?once=true&generation={d.north['generation']}&after={after}")


def test_directory_is_scoped_per_reader_and_only_published_when_complete(demo):
    first = register(demo, "FIRST")
    register(demo, "ADDITIONAL")
    current = events(demo)
    assert "sources" not in current[0]
    inline = current[-1]["sources"]
    assert inline["items"] == call(demo, "/sources")["items"]
    assert inline["seq"] == current[-1]["seq"] and inline["next_cursor"] is None
    assert all(item["writable"] for item in inline["items"])
    viewer = demo.client("viewer")
    route = f"/stream?once=true&generation={demo.north['generation']}"
    read_only = call(demo, route, client=viewer)[-1]["sources"]
    assert read_only["items"] == call(demo, "/sources", client=viewer)["items"]
    assert not any(item["writable"] for item in read_only["items"])
    submit(demo, receipt(demo, first, "row"))
    assert "sources" not in events(demo)[-1]
    for n in range(23):
        register(demo, f"OFFICE{n}")
    assert len(events(demo)[-1]["sources"]["items"]) == 25
    register(demo, "OVERFLOW")
    assert "sources" not in events(demo)[-1]


def test_small_stream_reads_only_the_bound_and_ordered_records(demo, monkeypatch):
    d = demo
    observed = []

    def compare(j, deadline):
        assert j.db.in_transaction
        trace = []
        j.db.set_trace_callback(trace.append)
        try:
            actual = queries.compact_snapshot(j, deadline)
            direct = list(trace)
            trace.clear()
            # The previous stream checked the bound before the general snapshot.
            beyond = j.db.execute(
                "SELECT 1 FROM info_record WHERE generation=? LIMIT 1 OFFSET 25", (j.g,)
            ).fetchone()
            expected = None if beyond else queries.snapshot(j, (25, None), {})
            assert actual == expected
            observed.append((len(direct), len(trace)))
            if beyond:
                assert len(direct) == 1 and "SELECT 1" in direct[0]
            else:
                assert len(direct) == 2 and len(trace) == 5
                assert not any("GROUP BY" in sql or "info_winner" in sql for sql in direct)
            return actual
        finally:
            j.db.set_trace_callback(None)

    monkeypatch.setattr(stream, "compact_snapshot", compare)
    primary = register(d, "FIRST")
    empty = events(d)[-1]["snapshot"]
    assert empty["total"] == 0 and empty["items"] == [] and empty["next_transition_at"] is None
    other = register(d, "OTHER", interval_minutes=4)
    rows = [
        receipt(
            d,
            primary,
            f"input-{n}",
            key=f"DEPOT-{n:02}",
            values=dict(
                area="WEST" if n % 2 else "EAST",
                status=("available", "limited", "unavailable", "unknown")[n % 4],
                x_m=n,
                y_m=0,
            ),
        )
        for n in reversed(range(24))
    ]
    rows.append(receipt(d, primary, "last", key="REGISTRY", values={"name": "Stockroom"}))
    assert submit(d, *rows)["accepted"] == 25
    d.stamp += 1000
    submit(d, receipt(d, other, "second", key="DEPOT-00", status="limited"))
    packet = events(d)
    assert all("snapshot" not in e for e in packet[:-1])
    current = packet[-1]["snapshot"]
    assert current["total"] == 25 and current["next_cursor"] is None
    assert current["items"][0]["business_key"] == "DEPOT-00"
    assert current["conflicts"] == 1 and current["stale"] == 0
    assert current["next_transition_at"]
    # The interval includes its final millisecond. The source expires one
    # millisecond later, with a later field deadline still outstanding.
    d.stamp += 119000
    assert events(d)[-1]["snapshot"]["stale"] == 0
    d.stamp += 1
    aged = events(d)[-1]["snapshot"]
    assert aged["stale"] == 23 and aged["next_transition_at"] > current["next_transition_at"]
    d.stamp += 121000
    assert events(d)[-1]["snapshot"]["next_transition_at"] is None
    submit(d, receipt(d, primary, "overflow", key="OVERFLOW"))
    assert all("snapshot" not in e for e in events(d))
    assert observed == [(2, 5)] * 5 + [(1, 1)]


def test_historical_field_timestamps_and_unreported_status_match_current_read(demo):
    d = demo
    source = register(d, "ARCHIVE")
    submit(
        d,
        dict(receipt(d, source, "old", key="HISTORY"), observed_at="1960-01-01T00:00:00Z"),
        receipt(d, source, "name", key="LABEL", values={"name": "Depot"}),
    )
    streamed = events(d)[-1]["snapshot"]
    normal = call(d, "/snapshot")
    assert streamed.pop("operation_id") and normal.pop("operation_id")
    assert streamed == normal
    assert streamed["items"][0]["fields"][0]["confidence"] == 0


def test_source_windows_and_stream_resolve_write_access_once_per_reader(demo, monkeypatch):
    from aimi.dt.information import fusion

    for code in ("ZZ", "AA", "CC", "DD", "BB"):
        register(demo, code)
    reads = []
    original = fusion.can_write

    def checked(j, actor):
        reads.append(j.g)
        return original(j, actor)

    monkeypatch.setattr(fusion, "can_write", checked)
    first = call(demo, "/sources?limit=2")
    assert first["total"] == 5 and [s["code"] for s in first["items"]] == ["AA", "BB"]
    second = call(demo, "/sources?limit=3&cursor=" + first["next_cursor"])
    assert second["total"] == 5 and second["next_cursor"] is None
    assert [s["code"] for s in second["items"]] == ["CC", "DD", "ZZ"]
    assert events(demo)[-1]["sources"]["items"] == first["items"] + second["items"]
    assert reads == [demo.north["generation"]] * 3
    register(demo, "AB")
    call(demo, "/sources?limit=3&cursor=" + first["next_cursor"], status=422)


def test_permission_loss_after_the_read_withholds_the_entire_event(demo, monkeypatch):
    d = demo
    source = register(d, "SHIFT")
    submit(d, receipt(d, source, "one"))

    def revoke(j, deadline):
        candidate = queries.compact_snapshot(j, deadline)
        assert candidate["total"] == 1
        with closing(connect(d.path)) as identity:
            actor = identity.execute("SELECT id FROM core_user WHERE username='demo-planner'").fetchone()[0]
            assert identity.execute(
                """UPDATE core_role_assignment SET revoked_at=?,revoked_by=?,revoke_reason=?
                WHERE user_id=? AND scope_id=? AND revoked_at IS NULL""",
                (d.stamp, actor, "Assignment ended", actor, d.north["id"]),
            ).rowcount
            identity.commit()
        return candidate

    monkeypatch.setattr(stream, "compact_snapshot", revoke)
    assert events(d) == [{"data_origin": "operational", "topic": "revoked"}]
    call(d, "/snapshot", status=404)
