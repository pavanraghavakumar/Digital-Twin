"""DR-14 historical bindings, schedule evidence, content-pinning and access checks."""

import hashlib
import json
from contextlib import closing
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from test_admin_support import NOW, grant, token

from aimi.app import create_app
from aimi.core.archives.service import ArchiveStore
from aimi.core.db import immediate, initialize
from aimi.core.http import Problem
from aimi.core.permissions import migrate
from aimi.core.recovery.activation import restore
from aimi.dt.packages import build_package, publish, staged, unpack
from aimi.dt.simulation.engine import simulate
from aimi.dt.storyboard import validate_lantern
from aimi.dt.storyboard.authored import CODE, FORECAST, SCENE, digest, file_bytes, reference
from aimi.dt.storyboard.service import catalogue, deadline_frame, pair, timeline
from aimi.dt.storyboard.validation import reviewed_manifest, script

ROOT = Path(__file__).parents[2] / "fixtures" / CODE


@pytest.fixture
def runtime(tmp_path, request):
    path = tmp_path / "demo.db"
    source = ROOT
    if getattr(request, "param", None) == "1.0.0":
        source = tmp_path / CODE
        source.mkdir()
        for name, data in file_bytes("1.0.0").items():
            (source / name).write_bytes(data)
    packages = [unpack(build_package(folder)) for folder in (source, ROOT.parent / "EX-YARD-01")]
    with closing(initialize(path)) as db:
        migrate(db)
        for user in ("visitor", "reader", "operator"):
            db.execute(
                """INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
              VALUES(?,?,?,'!disabled',0,?)""",
                (user, user, user, NOW),
            )
            token(db, user, user)
        for package in packages:
            staged(path, package)

        def install(connection):
            return [
                publish(connection, p, "operator", None, NOW, str(uuid4()), str(uuid4()), opened=True)
                for p in packages
            ]

        lantern, yard = immediate(db, install)
        grant(db, "reader", "DT_VIEWER", lantern["id"])
        grant(db, "visitor", "DT_VIEWER", yard["id"])
        grant(db, "operator", "PLATFORM_ADMIN")
        client_app = create_app(path, now=lambda: NOW, log_dir=tmp_path / "logs")
        with TestClient(client_app, base_url="http://127.0.0.1") as client:
            client.cookies.set("aimi_session", "reader")
            client.headers.update({"X-Generation": lantern["generation"]})
            yield client, db, lantern, path
        for handler in client_app.state.logger.handlers:
            handler.close()


def fetch(client, lantern, resource, status=200, **params):
    url = "/api/v1/dt/exercises/" + lantern["id"] + "/scenes/" + SCENE + "/" + resource
    response = client.get(url, params=params)
    assert response.status_code == status, response.text[:430]
    if status == 200:
        assert response.json()["generation"] == lantern["generation"]
        assert response.json()["data_origin"] == "synthetic"
    return response.json()


def test_passive_story_check_does_not_keep_an_idle_session_alive(runtime):
    from aimi.core.auth.session import IDLE_MS

    client, db, lantern, _ = runtime
    clock = NOW + 5000
    client.app.state.now = lambda: clock
    db.execute("UPDATE core_session SET expires_at=? WHERE user_id='reader'", (NOW + 2 * IDLE_MS,))

    def last_seen():
        return db.execute("SELECT last_seen_at FROM core_session WHERE user_id='reader'").fetchone()[0]

    stories = fetch(client, lantern, "stories")
    assert last_seen() == NOW
    # Opening a storyboard is a foreground action and renews the session.
    fetch(client, lantern, "storyboard", run_id=stories["story_a"])
    assert last_seen() == clock
    clock += IDLE_MS - 1
    assert fetch(client, lantern, "stories") == stories
    assert last_seen() == NOW + 5000
    clock += 1
    fetch(client, lantern, "stories", status=401)
    assert last_seen() == NOW + 5000
    assert db.execute("SELECT revoked_at FROM core_session WHERE user_id='reader'").fetchone()[0] == clock


def test_repeated_catalogue_reads_reuse_only_idle_handles(runtime, monkeypatch):
    import sqlite3

    from aimi.dt.storyboard import service

    if sqlite3.threadsafety != 3:
        pytest.skip("The shared connection pool requires serialized SQLite.")
    client, _, lantern, _ = runtime
    handles = []
    original = service.catalogue

    def observe(db, *args):
        assert db.in_transaction
        handles.append(db)
        return original(db, *args)

    monkeypatch.setattr(service, "catalogue", observe)
    first = fetch(client, lantern, "stories")
    assert fetch(client, lantern, "stories") == first
    assert len(handles) == 2 and handles[0] is handles[1]
    assert not handles[0].in_transaction
    # An unrelated account must not inherit the previous reader's access.
    client.cookies.set("aimi_session", "visitor")
    assert "story_a" not in fetch(client, lantern, "stories", status=404)
    assert len(handles) == 2
    client.cookies.set("aimi_session", "reader")
    assert fetch(client, lantern, "stories") == first
    assert handles[-1] is not handles[0]  # A failed lease was discarded.


def test_story_access_rechecked_after_catalogue_read(runtime, monkeypatch):
    from aimi.core.db import connect
    from aimi.dt.storyboard import service

    client, _, lantern, path = runtime
    original = service.catalogue

    def revoke_during_read(*args):
        value = original(*args)
        with closing(connect(path)) as writer:
            writer.execute("UPDATE core_session SET revoked_at=? WHERE user_id='reader'", (NOW,))
        return value

    monkeypatch.setattr(service, "catalogue", revoke_during_read)
    assert "story_a" not in fetch(client, lantern, "stories", status=401)


def test_original_content_and_immutable_handoff():
    raw = build_package(ROOT)
    assert unpack(raw).manifest == reviewed_manifest()
    assert {p.name: p.read_bytes() for p in ROOT.iterdir()} == file_bytes()
    data = reference()["scene"]
    assert len(data["actors"]) == 13
    assert len(set(a["actor_key"] for a in data["actors"])) == 13
    assert len([a for a in data["actors"] if a["parent"]]) == 2
    assert data["opening"]["forecast"] == FORECAST
    for branch in data["branches"]:
        assert (branch["handoff"], branch["reveal"], branch["deadline"], branch["end"]) == (18, 22, 40, 45)
        assert [c["at"] for c in branch["cues"] if c["action"] == "impact"] == [25.5, 28]


@pytest.mark.parametrize("version", ("1.0.0", "1.1.0"))
def test_client_inventory_pins_and_manifest_rejection(version):
    source = ROOT.parents[1] / "frontend/src/app/shared/playback/story-scorecard/score.ts"
    verifier = source.read_text(encoding="utf-8")
    scene = reference(version)["scene"]
    manifest = reviewed_manifest(version)
    values = [
        manifest["files"]["scene.json"]["sha256"],
        digest(manifest),
        *(hashlib.sha256(script(scene, key).encode()).hexdigest() for key in ("A", "B")),
    ]
    assert all(value in verifier for value in values)
    for field in ("sha256", "bytes"):
        altered = deepcopy(manifest)
        altered["files"]["scene.json"][field] = "unreviewed"
        with pytest.raises(Problem) as error:
            validate_lantern(scene, manifest=altered)
        assert error.value.status == 422
        assert error.value.errors[0]["field"] == "manifest.files.scene.json." + field


@pytest.mark.parametrize(
    "change",
    [
        "override",
        "lost",
        "duplicate",
        "missing",
        "damage",
        "early",
        "unknown",
        "origin",
        "track",
        "external",
        "actor",
        "time",
        "duration",
        "version",
        "live",
    ],
)
def test_unreviewed_story_rejected_with_field(change):
    content = deepcopy(reference())
    scene = content.pop("scene")
    branch = scene["branches"][0]
    if change == "override":
        branch["count"] = 2
    if change == "lost":
        scene["branches"].pop()
    if change == "duplicate":
        scene["branches"][1]["key"] = "A"
    if change == "missing":
        del branch["bindings"]["Luma"]
    if change == "damage":
        branch["cues"][4]["target"] = "unknown"
    if change == "early":
        branch["reveal"] = 21.9
    if change == "unknown":
        branch["cues"][1]["action"] = "unsupported"
    if change == "origin":
        scene["actors"][1]["data_origin"] = "real"
    if change == "track":
        branch["tracks"]["sunbird-1"][0][1] += 1
    if change == "external":
        scene["families"][0]["source"] = "https://example.invalid/model"
    if change == "actor":
        scene["actors"][0]["parent"] = "basin"
    if change == "time":
        scene["opening"]["forecast_at"] = 22
    if change == "duration":
        content["options"][0]["plan"][2]["duration_min"] = 14
    if change == "version":
        scene["version"] = "2.0.0"
    if change == "live":
        content["reports"].append({"real": "no"})
    with pytest.raises(Problem) as err:
        validate_lantern(scene, content)
    assert err.value.status == 422 and err.value.errors[0]["field"]


@pytest.mark.parametrize("runtime", ("1.0.0", "1.1.0"), indirect=True)
def test_dr14_t3_t4_real_projections_and_no_mutation(runtime):
    client, db, lantern, _ = runtime

    def proof():
        return {
            name: [tuple(r) for r in db.execute("SELECT * FROM " + name)]
            for name in (
                "dt_run",
                "dt_run_activity",
                "dt_report",
                "dt_story_binding",
                "dt_decision",
                "dt_execution",
                "dt_outcome",
                "dt_baseline",
                "dt_exercise",
                "dt_option_version",
            )
        }

    before = proof()
    catalogue = fetch(client, lantern, "stories")
    a, b, changed = (catalogue[k] for k in ("story_a", "story_b", "changed_a"))
    scripts = [fetch(client, lantern, "storyboard", run_id=k) for k in (a, b, changed)]
    assert all(s["package_version"] == s["scene_revision"] == lantern["package_version"] for s in scripts)
    assert scripts[0]["script_json"] == scripts[2]["script_json"]
    assert (
        json.loads(scripts[0]["script_json"])["opening"] == json.loads(scripts[1]["script_json"])["opening"]
    )
    assert scripts[0]["baseline_id"] == scripts[1]["baseline_id"] == scripts[2]["baseline_id"]
    assert [(m["team"], m["completed_min"]) for m in scripts[1]["milestones"]] == [
        ("Luma", 37),
        ("Vale", None),
    ]
    assert "09:48" not in json.dumps(scripts[1])
    normal = fetch(client, lantern, "endings", left=a, right=b)
    varied = fetch(client, lantern, "endings", left=changed, right=b)
    assert [(x["count"], x["attained"]) for x in (normal["left"], normal["right"], varied["left"])] == [
        (2, True),
        (1, False),
        (1, False),
    ]
    assert normal["right"] == varied["right"]
    assert [m["completed_min"] for m in normal["left"]["milestones"]] == [37, 39]
    assert [m["completed_min"] for m in varied["left"]["milestones"]] == [37, 41]
    assert varied["left"]["projected"][1]["label"] == "In transit"
    assert normal["right"]["projected"][1]["label"] == "Glass Yard"
    assert normal["left"]["scripted_damage"] == varied["left"]["scripted_damage"] == ["sunbird-1", "dusk-1"]
    assert normal["right"]["scripted_damage"] == ["sunbird-1", "sunbird-2"]
    assert normal == fetch(client, lantern, "endings", left=a, right=b)
    for left, right in [(a, a), (b, a), (changed, a)]:
        fetch(client, lantern, "endings", status=422, left=left, right=right)
    fetch(client, lantern, "endings", status=404, left=a, right=str(uuid4()))
    assert before == proof()
    data = json.loads(db.execute("SELECT inputs_json FROM dt_run WHERE id=?", (a,)).fetchone()[0])
    next(r for r in data["plan"] if r["code"] == "VALE")["duration_min"] = 10
    boundary = timeline(simulate(data)["activities"])
    assert boundary[1]["completed_min"] == 40
    assert (
        deadline_frame(dict(scripts[0], milestones=boundary), reference(lantern["package_version"])["scene"])[
            "count"
        ]
        == 2
    )


def test_revocation_stale_generation_and_changed_files(runtime):
    client, db, lantern, path = runtime
    data = fetch(client, lantern, "stories")
    client.headers["X-Generation"] = "stale"
    fetch(client, lantern, "storyboard", status=409, run_id=data["story_a"])
    client.headers["X-Generation"] = lantern["generation"]
    for item in ("scene.json", "options.json"):
        file = path.parent / "content" / data["package_id"] / item
        original = file.read_bytes()
        file.write_bytes(original.replace(b"synthetic", b"different", 1))
        try:
            # Both the periodic access check and a new comparison must signal
            # lost integrity, so the player cannot retain a stale score.
            for failure in (
                fetch(client, lantern, "stories", status=503),
                fetch(client, lantern, "endings", status=503, left=data["story_a"], right=data["story_b"]),
            ):
                assert failure["code"] == "ASSET_UNAVAILABLE"
                assert not {"story_a", "story_b", "left", "right"} & failure.keys()
        finally:
            file.write_bytes(original)
        assert fetch(client, lantern, "stories") == data
    client.cookies.set("aimi_session", "visitor")
    error = fetch(client, lantern, "stories", status=404)
    assert "story_a" not in error and "package_id" not in error
    client.cookies.set("aimi_session", "reader")
    db.execute(
        "UPDATE core_role_assignment SET revoked_at=?,revoke_reason='revoked' WHERE user_id='reader'", (NOW,)
    )
    fetch(client, lantern, "storyboard", status=404, run_id=data["story_a"])


def test_restore_relinks_scenes_and_cannot_leak_retired_run(runtime):
    _, db, lantern, path = runtime
    old = catalogue(db, lantern["generation"], SCENE)
    store = ArchiveStore(path, "operator")
    archive = store.create(lantern["id"])["id"]
    result = restore(store, archive, str(uuid4()), {lantern["id"]: lantern["generation"]})
    generation = result["generations"][lantern["id"]]
    db.execute("UPDATE dt_exercise SET status='open' WHERE id=?", (generation,))
    restored = catalogue(db, generation, SCENE)
    assert old["story_a"] != restored["story_a"]
    assert pair(db, generation, SCENE, restored["story_a"], restored["story_b"])["left"]["count"] == 2
    with pytest.raises(Problem) as error:
        pair(db, generation, SCENE, old["story_a"], restored["story_b"])
    assert error.value.status == 404
