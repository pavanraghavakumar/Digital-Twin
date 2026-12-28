"""The directory and workflow must agree on the same approved training brief."""

from test_admin_support import grant, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_creator_routes import call, prepare


def test_assigned_directory_brief_is_scoped_verified_and_isolated(runtime, tmp_path):
    client, db, _, other_generation = runtime
    db.execute(
        "INSERT INTO core_feed(exercise_id,scenario_code,scenario_seed) VALUES(?,'EX-B',7)",
        (other_generation,),
    )
    body, receipt = prepare(client, db)
    saved = call(client, "save", body)
    directory = "/api/v1/dt/exercises"
    journey = f"{directory}/{saved['id']}/journey"

    # Administrators see package metadata and controls without an operational assignment.
    managed = client.get("/api/v1/admin/exercises").json()["items"]
    assert any(row["id"] == saved["id"] for row in managed)
    assert all("brief" not in row and "brief_unavailable" not in row for row in managed)

    grant(db, "audit", "DT_VIEWER", "scope")
    client.cookies.set("aimi_session", "audit")
    assert [row["id"] for row in client.get(directory).json()["items"]] == ["scope"]

    token(db, "author", "assigned-planner")
    client.cookies.set("aimi_session", "assigned-planner")

    def assignment():
        rows = client.get(directory).json()["items"]
        for row in rows:
            if row["id"] != saved["id"]:
                assert not row["brief"] and not row["brief_unavailable"]
        return next(row for row in rows if row["id"] == saved["id"])

    item = assignment()
    assert item["generation"] == saved["generation"]
    assert item["brief"] == client.get(journey).json()["brief"] == body["draft"]
    assert not item["brief_unavailable"]

    # A valid-looking but unpinned document must not contribute to a single card or guide.
    path = tmp_path / "content" / ("p-" + receipt["sha256"]) / "exercise.json"
    path.write_bytes(path.read_bytes().replace(b"equipment", b"logistics"))
    for result in (assignment(), client.get(journey).json()):
        assert result["brief"] is None and result["brief_unavailable"]
