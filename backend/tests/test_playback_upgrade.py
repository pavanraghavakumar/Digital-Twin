"""A newer active scene must never become evidence for an older projection."""

import json
from hashlib import sha256
from types import SimpleNamespace
from uuid import uuid4

import pytest
import test_admin_support
import test_creator_routes as creator
from test_admin_support import NOW, token
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_picture import package, stamp
from test_simulation_support import planning as planning
from test_simulation_support import queue, run

from aimi.core.db import immediate
from aimi.worker.compute import evaluate
from aimi.worker.queue import claim, finish


def scene_file(tmp_path, package_id, revision, **metadata):
    content = tmp_path / "content" / package_id
    content.mkdir(parents=True)
    raw = json.dumps(dict(id="hall", revision=revision, **metadata)).encode()
    (content / "scene.json").write_bytes(raw)
    tasks = package()["activities"]
    if revision != "1":
        tasks[0]["name"] = "Replacement task"
    (content / "activities.json").write_bytes(json.dumps(tasks).encode())
    files = {
        f.name: {"bytes": f.stat().st_size, "sha256": sha256(f.read_bytes()).hexdigest()}
        for f in content.iterdir()
    }
    return json.dumps({"files": files})


@pytest.fixture
def original_art(tmp_path, monkeypatch):
    # Supply a digest before creating the immutable package. The generic SQL
    # fixture normally contains no catalogue files at all.
    manifest = scene_file(tmp_path, "pkg", "1")
    script = test_admin_support.EVIDENCE.read_text(encoding="utf8")
    assert script.count('{"files":{}}') == 1
    evidence = tmp_path / "evidence.sql"
    evidence.write_text(script.replace('{"files":{}}', manifest), encoding="utf8")
    monkeypatch.setattr(test_admin_support, "EVIDENCE", evidence)
    return tmp_path / "content" / "pkg" / "scene.json"


def test_playback_exposes_no_results_until_the_worker_publishes_incomplete_work(planning):
    x = planning
    queued = queue(x, dict(x.run_body, horizon_xt=stamp(33)))
    url = f"/runs/{queued['id']}/playback"

    def unfinished(status):
        result = x.request(url)
        assert result["status"] == status and result["progress"] and not result["can_repeat"]
        assert result["activities"] == []
        assert all(
            result[k] is None for k in ("objective_met", "staff_min", "completion_xt", "result_sha256")
        )

    unfinished("queued")
    job = claim(x.db, now=lambda: NOW)
    unfinished("running")
    assert finish(x.db, job, evaluate(job.kind, job.payload_json), now=lambda: NOW + 1) == "succeeded"
    final = x.request(url)
    assert final["status"] == "succeeded" and final["objective_met"] is False
    assert final["completion_xt"] is None and final["staff_min"] == 6
    assert {r["status"] for r in final["activities"]} == {"incomplete", "not_started"}
    assert all("activity_name" not in r for r in final["activities"])
    assert x.request(url) == final


def test_saved_projection_remains_pinned_after_reports_and_scene_replacement(
    original_art, planning, tmp_path
):
    x = planning
    x.db.execute("INSERT INTO dt_scene VALUES('original','pkg','hall','1','land','[]','synthetic')")
    fast = x.request("/option-generations", x.conditions)["options"][0]["head"]
    saved = run(x, dict(x.run_body, option_version_id=fast["id"]))
    url = f"/runs/{saved['id']}/playback"
    before = x.request(url)
    assert before["objective_met"] and before["staff_min"] == 120 and before["completion_xt"] == stamp(50)
    assert {v["activity_code"]: (v["start_xt"], v["end_xt"]) for v in before["activities"]} == {
        "INSPECT": (stamp(30), stamp(45)),
        "EQUIP": (stamp(30), stamp(39)),
        "REPORT": (stamp(45), stamp(50)),
    }
    assert before["scene_revision"] == "1" and before["artwork_available"]
    assert {r["activity_code"]: r["activity_name"] for r in before["activities"]} == {
        t["code"]: t["name"] for t in package()["activities"]
    }
    x.step(30, 32)
    assert x.record()["availability"] == "known_limited"
    # Give the incoming catalogue the same logical scene key and conflicting
    # presentation metadata. Only the new generation should see these bytes.
    manifest = scene_file(tmp_path, "new-art", "2", staff_min=0, objective_met=False, completion_xt=stamp(31))

    def upgrade(db):
        db.execute(
            """INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id)
               SELECT 'new-art',code,'2','new-digest',?,import_batch_id FROM dt_package WHERE id='pkg'""",
            (manifest,),
        )
        db.execute("INSERT INTO dt_scene VALUES('updated','new-art','hall','2','land','[]','synthetic')")
        db.execute(
            """INSERT INTO dt_exercise(id,scope_id,generation_no,starting_snapshot,name,context,
               package_id,start_xt,clock_xt,version,status)
               SELECT 'next',scope_id,generation_no+1,'new-snapshot',name,context,'new-art',start_xt,clock_xt,1,'open'
               FROM dt_exercise WHERE id=?""",
            (x.g,),
        )
        db.execute("UPDATE dt_exercise_scope SET active_id='next',version=version+1 WHERE id=?", (x.xid,))
        db.execute(
            """INSERT INTO dt_activation(scope_id,exercise_id,activated_at,operation_id)
               VALUES(?,'next',7000,'replacement')""",
            (x.xid,),
        )

    immediate(x.db, upgrade)
    x.g = "next"
    x.client.headers.update({"X-Generation": "next"})

    def evidence():
        return {
            table: x.db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            for table in (
                "dt_report",
                "dt_run",
                "dt_decision",
                "dt_outcome",
                "dt_run_activity",
                "dt_receipt_order",
                "core_change_event",
            )
        }

    counts = evidence()
    last = x.db.execute("SELECT max(seq) FROM core_audit_event").fetchone()[0]
    assert x.request("/scenes/hall")["package_version"] == "2"
    assert x.request("/scenes/hall", run_id=saved["id"])["package_version"] == "1"
    concealed = x.request(f"/runs/{saved['id']}", expected=404)
    expected = dict(before, generation="next", can_repeat=False, seq=0)
    assert x.request(url) == expected
    tasks = original_art.with_name("activities.json")
    original_tasks = tasks.read_bytes()
    tasks.write_bytes(original_tasks.replace(b"Inspect North Hall", b"Deliver North Hall"))
    assert x.request(url) == dict(expected, activities=saved["activities"])
    tasks.unlink()
    assert x.request(url) == dict(expected, activities=saved["activities"])
    tasks.write_bytes(original_tasks)
    assert x.request(url) == expected
    original_bytes = original_art.read_bytes()
    original_art.unlink()
    x.request("/scenes/hall", expected=503, run_id=saved["id"])
    assert x.request("/scenes/hall")["package_version"] == "2"
    for _ in range(2):
        assert x.request(url) == dict(expected, artwork_available=False)
    original_art.write_bytes((tmp_path / "content/new-art/scene.json").read_bytes())
    assert x.request(url) == dict(expected, artwork_available=False)
    original_art.write_bytes(original_bytes)
    assert x.request(url) == expected
    x.client.cookies.set("aimi_session", "none")
    denied = x.client.get(x.base + url)
    assert denied.status_code in (403, 404)
    assert [
        r[0] for r in x.db.execute("SELECT action FROM core_audit_event WHERE seq>? ORDER BY seq", (last,))
    ] == [
        "security." + concealed["code"],
        "security." + denied.json()["code"],
    ]
    assert evidence() == counts
    assert not x.db.execute("PRAGMA foreign_key_check").fetchall()


def test_published_creator_labels_survive_replay_without_rewriting_run(runtime):
    client, db, *_ = runtime
    body, _ = creator.prepare(client, db)
    saved = creator.call(client, "save", body)
    token(db, "author", "new-planner")
    client.cookies.set("aimi_session", "new-planner")
    client.headers.update({"X-Generation": saved["generation"]})
    base = "/api/v1/dt/exercises/" + saved["id"]
    response = client.post(
        base + "/baselines",
        json={"name": "Verified start", "assumption_ids": []},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert response.status_code == 200, response.text[:400]
    option = client.get(base + "/options").json()["items"][0]
    objective = client.get(base + "/objectives").json()["items"][0]
    body = dict(
        baseline_id=response.json()["id"],
        option_version_id=option["head"]["id"],
        objective_id=objective["id"],
        horizon_xt=objective["deadline_xt"],
    )
    x = SimpleNamespace(client=client, db=db, g=saved["generation"], base=base)
    x.request = lambda path: client.get(base + path).json()
    plan = run(x, body)
    playback = x.request("/runs/" + plan["id"] + "/playback")
    assert {a["activity_code"]: a["activity_name"] for a in playback["activities"]} == {
        f"ACTION-{i}": name for i, name in enumerate(creator.draft()["activities"], 1)
    }
    assert playback["activities"] != plan["activities"]
    assert dict(playback, activities=plan["activities"]) == plan
    assert x.request("/runs/" + plan["id"]) == plan
