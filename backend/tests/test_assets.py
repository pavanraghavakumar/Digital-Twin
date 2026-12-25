"""Regression tests for catalogue preflight, binding, placement counts and offline handover."""

import json
import shutil
import struct
from contextlib import closing
from hashlib import sha256
from pathlib import Path

import pytest

from aimi.core.archives.files import package_files
from aimi.core.assets import (
    Activity,
    AssetError,
    Observation,
    Pose,
    frame,
    identity,
    inventory,
    measure,
    prepare_fragment,
    stage_fragment,
    validate_package,
)
from aimi.core.assets.export import BANNERS
from aimi.core.db import initialize

ROOT = Path(__file__).resolve().parents[2]
LIBRARY = ROOT / "fixtures/assets"
DOCS = ROOT / "docs/assets"


def read(path):
    return json.loads(path.read_bytes())


def rewrite(root, key, value):
    raw = value if isinstance(value, bytes) else json.dumps(value).encode()
    (root / key).write_bytes(raw)
    if key != "manifest.json":
        manifest = read(root / "manifest.json")
        manifest["files"][key] = {"bytes": len(raw), "sha256": sha256(raw).hexdigest()}
        rewrite(root, "manifest.json", manifest)


@pytest.fixture(scope="module")
def packages():
    return {d: validate_package(LIBRARY / d, expected=identity(d)) for d in ("land", "air", "harbour")}


@pytest.fixture
def yard(tmp_path):
    return shutil.copytree(LIBRARY / "land", tmp_path / "sample")


def test_all_actual_exports_are_self_contained_gltf2(packages):
    """Read the container independently, including its embedded image and animation targets."""
    count = 0
    for domain, package in packages.items():
        for model in package.families.values():
            counts = []
            for level, item in model.levels.items():
                raw = (LIBRARY / domain / item.path).read_bytes()
                magic, version, size, n, kind = struct.unpack_from("<4sIII4s", raw)
                assert (magic, version, size, kind) == (b"glTF", 2, len(raw), b"JSON")
                doc = json.loads(raw[20 : 20 + n])
                assert doc["asset"]["version"] == "2.0"
                assert doc["extras"]["model_key"] == model.model_key
                assert not any("uri" in record for record in doc["buffers"] + doc["images"])
                assert doc["images"][0]["mimeType"] == "image/png"
                assert {a["name"] for a in doc.get("animations", [])} == (
                    set() if level == "proxy" else model.clips.keys()
                )
                count += 1
                counts.append(item.triangles)
            assert counts[0] > counts[1] > counts[2] > counts[3] == 12
    assert count == 20


@pytest.mark.parametrize(
    ("key", "message"),
    [
        ("../source/model.json", "Invalid local path"),
        ("/a.json", "Invalid local path"),
        ("//server/share.json", "Invalid local path"),
        ("a\\evil.json", "Invalid local path"),
        ("https://example.invalid/evil.json", "Invalid local path"),
        ("c:escape.json", "Invalid local path"),
        ("file:///path.json", "Invalid local path"),
        ("x%2fy.json", "Invalid local path"),
    ],
)
def test_link_rejected_before_read(yard, key, message):
    manifest = read(yard / "manifest.json")
    manifest["files"][key] = manifest["files"].pop("scene.json")
    manifest["scene"] = key
    rewrite(yard, "manifest.json", manifest)
    with pytest.raises(AssetError, match=message):
        validate_package(yard)


def test_bad_digest_duplicate_json_and_unlisted_content(yard):
    path = yard / "scene.json"
    original = path.read_bytes()
    path.write_bytes(b"!" + original[1:])
    with pytest.raises(AssetError, match="SHA-256"):
        validate_package(yard)
    rewrite(yard, "scene.json", b'{"data_origin":"synthetic",' + original[1:])
    with pytest.raises(AssetError, match="Duplicate JSON key"):
        validate_package(yard)
    rewrite(yard, "scene.json", original)
    (yard / "unlisted.js").write_text("void 0")
    with pytest.raises(AssetError, match="unlisted"):
        validate_package(yard)


@pytest.mark.parametrize(
    ("field", "bad", "message"),
    [
        ("usage_rights", None, "usage_rights"),
        ("usage_rights", "public-domain", "usage_rights"),
        ("owner", "   ", "owner"),
        ("approval", "approved", "approval"),
        ("units", "feet", "units"),
        ("axes", "Z up", "axes"),
        ("dimensions", [2, 1, 3], "dimensions"),
        ("pivot", [1, 0, 0], "pivot"),
        ("anchors", {}, "anchors"),
        ("rig", {}, "rig"),
        ("clips", {"unknown": 5}, "clips"),
        ("source", "https://example.invalid/mesh.json", "manifest reference"),
        ("damage_variants", {"burnt": "unknown"}, "damage_variants"),
        ("data_origin", "recorded", "data_origin"),
        ("levels", {}, "levels"),
    ],
)
def test_family_contract_with_resealed_manifest(yard, field, bad, message):
    key = "catalogue/yard-generator.json"
    model = read(yard / key)
    if bad is None:
        del model[field]
    else:
        model[field] = bad
    rewrite(yard, key, model)
    with pytest.raises(AssetError, match=message):
        validate_package(yard)


def test_rogue_glb_with_updated_outer_hashes_is_rejected(yard):
    key = "catalogue/yard-generator.json"
    model = read(yard / key)
    level = model["levels"]["near"]
    path = level["path"]
    raw = (yard / path).read_bytes()
    altered = raw.replace(b'"buffers":[{', b'"buffers":[{"uri":"https://example.invalid/a.bin",', 1)
    assert raw != altered
    rewrite(yard, path, altered)
    level.update(bytes=len(altered), sha256=sha256(altered).hexdigest())
    rewrite(yard, key, model)
    with pytest.raises(AssetError, match="GY-GEN-01.*yard-generator.*sealed local"):
        validate_package(yard)


@pytest.mark.parametrize(
    ("target", "field", "bad", "message"),
    [
        ("actor", "area", "wrong", "area"),
        ("actor", "package", "wrong", "package"),
        ("actor", "model_revision", "2", "model_revision"),
        ("actor", "actor_key", "GY-GEN-02", "duplicate"),
        ("actor", "parent", "absent", "parent"),
        ("actor", "attachment", "roof", "attachment"),
        ("state", "attachment", "roof", "attachment"),
        ("state", "clip", "unmatched", "clip"),
        ("state", "at", 2, "gap"),
        ("state", "duration", 0, "duration"),
        ("state", "visible", 1, "visible"),
        ("state", "variant", "unknown", "variant"),
        ("state", "caption", " ", "caption"),
        ("track", "source_ref", "GY-CUE-02", "source"),
        ("track", "revision", "other", "revision"),
    ],
)
def test_placement_and_motion_rejections(yard, target, field, bad, message):
    scene = read(yard / "scene.json")
    track = scene["tracks"][-1]
    {"actor": scene["actors"][-1], "track": track, "state": track["states"][0]}[target][field] = bad
    rewrite(yard, "scene.json", scene)
    with pytest.raises(AssetError, match=message):
        validate_package(yard)


def test_cycle_introduced_only_at_later_seek_and_missing_track(yard):
    scene = read(yard / "scene.json")
    scene["tracks"][2]["states"][1].update(parent="GY-MEC-01", attachment="seat")
    rewrite(yard, "scene.json", scene)
    with pytest.raises(AssetError, match="parent cycle"):
        validate_package(yard)
    scene["tracks"].pop()
    rewrite(yard, "scene.json", scene)
    with pytest.raises(AssetError, match="Missing track"):
        validate_package(yard)


def test_dual_mode_never_substitutes_illustration_for_missing_evidence(packages):
    yard = packages["land"]
    a, b = yard.scene.actors[:2]
    assert a.actor_key != b.actor_key and a.model_key == b.model_key
    for mode in ("recorded", "projected"):
        missing = frame(yard, a.actor_key, 5, mode=mode)
        assert missing["status"] == "Unknown" and not missing["visible"] and missing["pose"] is None
    assert frame(yard, b.actor_key, 4)["status"] == "Scripted"
    with pytest.raises(AssetError, match="no scripted"):
        frame(yard, a.actor_key, 5, mode="scripted")
    activity = Activity(
        **identity("land").model_dump(),
        actor_key=a.actor_key,
        source_ref="SERVICE-GEN-01",
        run_id="run",
        start=20,
        end=33,
        status="succeeded",
    )

    def saved(t, run_id="run"):
        return frame(yard, a.actor_key, t, mode="projected", activities=[activity], run_id=run_id)

    assert saved(20, "wrong")["status"] == "Unknown"
    assert [saved(t)["status"] for t in (19, 20, 32.5, 33)] == [
        "Waiting",
        "In progress",
        "In progress",
        "Complete",
    ]
    assert saved(32.5)["clip"] == "cooling" and not saved(33)["clip"]


def test_confirmed_positions_gaps_late_receipts_and_jump(packages):
    def report(t, receipt, x, *, jump=False):
        pose = None if x is None else Pose(enu=(x, 2, 0), heading=0)
        return Observation(
            **identity("land").model_dump(),
            actor_key="GY-GEN-01",
            source_ref="GY-OBS-01",
            report_id=f"r{t}",
            observed=t,
            received=receipt,
            status="Available",
            confirmed=True,
            pose=pose,
            discontinuity=jump,
        )

    entries = [report(2, 3, 1), report(6, 7, 5), report(14, 16, 19, jump=True), report(55, 56, None)]

    def seek(t):
        return frame(packages["land"], "GY-GEN-01", t, observations=entries)

    assert seek(2)["status"] == "Unknown"
    assert seek(6)["pose"].enu == (1, 2, 0)
    assert seek(8)["reported"].enu == (5, 2, 0) and seek(8)["pose"].enu == (3, 2, 0)
    assert seek(8)["illustrative"] and seek(8)["clip"] == "cooling"
    assert seek(12)["pose"].enu == (5, 2, 0)
    assert seek(16)["discontinuity"] and seek(16)["pose"].enu == (19, 2, 0) and not seek(16)["clip"]
    assert seek(54)["stale"] and seek(54)["pose"].enu == (19, 2, 0)
    assert seek(56)["report_id"] == "r55" and not seek(56)["visible"]
    assert seek(4)["report_id"] == "r2"
    entries[0].area = "wrong"
    with pytest.raises(AssetError, match="source.area"):
        seek(10)


def test_one_shared_pose_captions_and_contact_at_every_seek(packages):
    port = packages["harbour"]

    def sample(key, t, **opts):
        return frame(port, key, t, **opts)

    for t in (0, 3, 8, 11, 4):
        boat = sample("BQ-TUG-01", t)
        child = sample("BQ-DECK-01", t)
        assert child["pose"].enu == pytest.approx((5, boat["pose"].enu[1] - 1.95, 1.525))
        assert child["viewer"] == pytest.approx((5, 1.525, -child["pose"].enu[1]))
        assert child["banners"] == BANNERS and child["readiness_contribution"] == 0
        assert sample("BQ-DECK-01", t) == child
    assert not sample("BQ-TUG-01", 8)["clip"]
    near = sample("BQ-TUG-01", 3, detail="near")
    far = sample("BQ-TUG-01", 3, detail="far")
    for field in ("actor_key", "pose", "caption", "clip_seconds"):
        assert near[field] == far[field]
    still = sample("BQ-TUG-01", 3, reduced_motion=True)
    assert not still["clip"] and still["caption"].startswith("BQ-TUG-01")
    assert sample("BQ-TUG-01", 3, detail="proxy")["clip"] is None
    assert frame(packages["air"], "CF-QUAD-01", 4)["pose"].enu == (1, 3, 2)


def test_budget_shared_geometry_and_view_extras(packages):
    yard = packages["land"]
    gen = yard.families["yard-generator"].levels["medium"]
    person = yard.families["yard-mechanic"].levels["medium"]
    costs = measure(yard, "medium", extra_triangles=50, extra_calls=2, render_bytes=4096)
    assert (
        costs["resident_bytes"]
        == gen.buffer_bytes + gen.texture_bytes + person.buffer_bytes + person.texture_bytes + 4096
    )
    assert costs["triangles"] == 2 * gen.triangles + person.triangles + 50
    assert costs["draw_calls"] == 2 * gen.draw_calls + person.draw_calls + 2
    for kwargs in (
        dict(extra_triangles=250000),
        dict(extra_calls=180),
        dict(render_bytes=256 * 2**20),
        dict(extra_texture_edge=1025),
        dict(extra_view_bytes=40 * 2**20),
        dict(render_bytes=-1),
    ):
        with pytest.raises(AssetError):
            measure(yard, "low", **kwargs)


def test_register_and_production_hold(yard):
    proof = read(DOCS / "trial.json")
    actual = inventory(LIBRARY, proof)
    stored = read(DOCS / "inventory-v1.json")
    assert all(stored[k] == v for k, v in actual.items())
    assert actual["summary"] == dict(expected=136, present=6, tested=6, missing=130, approved=0, proxy_only=0)
    counts = actual["minimum_by_exercise"]
    assert sum(q["people"] for q in counts.values()) == 38
    assert counts["EX-LANTERN-01"]["vehicles"] == 4
    assert counts["EX-PORT-01"]["deck_aircraft"] == 1
    assert actual["separate_readiness"]["records"] == 10
    assert actual["review"]["status"] == "pending"
    with pytest.raises(AssetError, match="Production rights"):
        validate_package(yard, release=True)
    proof["rows"].pop()
    with pytest.raises(AssetError, match="missing or stale"):
        inventory(LIBRARY, proof)


def test_existing_schema_staging_immutable_files_and_rollback(tmp_path):
    root = LIBRARY / "land"
    manifest = read(root / "manifest.json")
    prepared = prepare_fragment(root, identity("land"))
    with closing(initialize(tmp_path / "art.sqlite")) as db:
        with pytest.raises(AssetError, match="transaction"):
            stage_fragment(db, prepared)
        db.execute("BEGIN IMMEDIATE")
        with pytest.raises(AssetError, match="mismatched package"):
            stage_fragment(db, prepared)
        db.execute(
            "INSERT INTO core_user(id,username,display_name,password_hash,created_at) VALUES('artist','artist','Artist','!disabled',0)"
        )
        db.execute("""INSERT INTO core_import_batch(id,kind,sha256,accepted_count,rejected_count,problems_json,imported_by,imported_at)
                      VALUES ('batch','dt_package','test',1,0,'[]','artist',0)""")
        db.execute(
            """INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id)
              VALUES(?,?,?,'test',?,'batch')""",
            (manifest["package"], manifest["exercise"], manifest["revision"], json.dumps(manifest)),
        )
        scene = stage_fragment(db, prepared)
        assert (
            db.execute("SELECT count(*) FROM dt_track WHERE scene_id=?", (scene,)).fetchone()[0],
            db.execute("SELECT count(*) FROM dt_placement").fetchone()[0],
        ) == (4, 3)
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        package = db.execute("SELECT * FROM dt_package").fetchone()
        files = package_files(db, package)
        assert files == {f"{manifest['package']}/{k}": v["sha256"] for k, v in manifest["files"].items()}
        db.rollback()
        assert db.execute("SELECT count(*) FROM dt_asset").fetchone()[0] == 0


def test_proxy_and_inventory_review_are_not_approval(packages):
    from aimi.core.assets.inventory import verify_receipt
    from aimi.core.assets.validation import inspection_export

    model = packages["land"].families["yard-generator"]
    assert inspection_export(model).triangles == 1080
    with pytest.raises(AssetError, match="cannot qualify"):
        inspection_export(model, "proxy")
    with pytest.raises(AssetError, match="cannot qualify"):
        inspection_export(model.model_copy(update={"proxy_only": True}))
    report = b"test-only inventory"
    receipt = dict(
        role="Asset lead",
        reviewer="Synthetic test only",
        reviewed_at="2026-01-01T00:00:00Z",
        register_sha256=sha256(report).hexdigest(),
        scope="inventory-only",
        decision="reviewed-with-gaps",
    )
    assert verify_receipt(report, json.dumps(receipt).encode()).decision == "reviewed-with-gaps"
    with pytest.raises(AssetError, match="different inventory"):
        verify_receipt(report + b" changed", json.dumps(receipt).encode())
    receipt["scope"] = "production"
    with pytest.raises(AssetError, match="scope"):
        verify_receipt(report, json.dumps(receipt).encode())


def test_decorative_has_no_record_and_visibility_is_reconstructed(yard):
    scene = read(yard / "scene.json")
    scene["actors"][0].update(
        basis="decorative", bindings={"decorative": {"kind": "none", "source_ref": None}}, exercise_ref=None
    )
    scene["tracks"].pop(1)
    track = scene["tracks"][0]
    track.update(basis="decorative", source_ref=None)
    track["states"][1]["visible"] = False
    rewrite(yard, "scene.json", scene)
    checked = validate_package(yard)
    hidden = frame(checked, "GY-GEN-01", 9)
    assert not hidden["visible"] and not hidden["clip"]
    start = frame(checked, "GY-GEN-01", 0)
    assert start["visible"] and start["status"] is None and start["readiness_contribution"] == 0
    scene["actors"][0]["exercise_ref"] = "original-readiness"
    rewrite(yard, "scene.json", scene)
    with pytest.raises(AssetError, match="Decorative"):
        validate_package(yard)


def test_mismatched_identity_and_stale_browser_proof(packages):
    with pytest.raises(AssetError, match="manifest.package"):
        validate_package(LIBRARY / "air", expected=identity("harbour"))
    proof = read(DOCS / "trial.json")
    proof["manifests"]["land"] = "0" * 64
    with pytest.raises(AssetError, match="predates"):
        inventory(LIBRARY, proof)


def test_projection_scales_the_entire_authored_sequence(packages):
    """Multi-state activity still ends at its saved time when a final hold follows."""
    yard = packages["land"].model_copy(deep=True)
    track = next(t for t in yard.scene.tracks if t.basis == "projected")
    active, hold = track.states
    active.duration = 2
    second = active.model_copy(deep=True)
    second.at = 2
    second.duration = 6
    second.caption = "Second inspection"
    second.end = Pose(enu=(9, 2, 0), heading=90)
    hold.start = hold.end = second.end
    track.states.insert(1, second)
    activity = Activity(
        **identity("land").model_dump(),
        actor_key=track.actor_key,
        source_ref=track.source_ref,
        run_id="run",
        start=10,
        end=26,
        status="succeeded",
    )

    def seek(seconds):
        return frame(yard, track.actor_key, seconds, mode="projected", activities=[activity], run_id="run")

    assert seek(20)["caption"] == "Second inspection"
    assert seek(20)["pose"] == Pose(enu=(6, 2, 0), heading=45)
    assert seek(26)["pose"] == hold.start and not seek(26)["clip"]
    assert seek(14)["caption"] == "Second inspection"
    assert seek(9)["status"] == "Waiting" and not seek(9)["clip"]


def test_mutually_exclusive_parent_links_and_cycle_at_same_instant(yard):
    scene = read(yard / "scene.json")
    # Detach the mechanic when the second generator switches to the mechanic's seat.
    # Neither time slice has a cycle even though the union of the old and new links does.
    first = scene["tracks"][2]["states"]
    second = scene["tracks"][3]["states"]
    first[1].update(parent="GY-MEC-01", attachment="seat")
    second[1].update(parent=None, attachment=None)
    rewrite(yard, "scene.json", scene)
    checked = validate_package(yard)
    assert frame(checked, "GY-MEC-01", 7)["parent"] == "GY-GEN-02"
    assert frame(checked, "GY-GEN-02", 8)["parent"] == "GY-MEC-01"
    assert frame(checked, "GY-MEC-01", 8)["parent"] is None
    second[1].update(parent="GY-GEN-02", attachment="seat")
    rewrite(yard, "scene.json", scene)
    with pytest.raises(AssetError, match="parent cycle"):
        validate_package(yard)


def test_only_linked_unavailable_variant_falls_back_to_proxy(packages):
    from aimi.core.assets.validation import check_scene

    yard = packages["land"].model_copy(deep=True)
    gen = yard.families["yard-generator"]
    gen.damage_variants = {"service": "service-generator"}
    variant = gen.model_copy(deep=True)
    variant.model_key = "service-generator"
    variant.variant = "service"
    variant.damage_variants = {}
    variant.proxy_only = True
    variant.levels = {"proxy": variant.levels["proxy"]}
    yard.families[variant.model_key] = variant
    track = next(t for t in yard.scene.tracks if t.actor_key == "GY-GEN-02")
    track.states[1].variant = variant.variant
    check_scene(yard)
    before = frame(yard, track.actor_key, 3, detail="near")
    held = frame(yard, track.actor_key, 8, detail="near")
    assert before["detail"] == "near" and before["clip"] == "cooling"
    assert held["detail"] == "proxy" and held["clip"] is None
    assert held["asset"] == variant.levels["proxy"].path


def test_json_renamed_as_glb_is_not_a_valid_scene(yard):
    manifest = read(yard / "manifest.json")
    manifest["scene"] = "scene.glb"
    manifest["files"]["scene.glb"] = manifest["files"].pop("scene.json")
    (yard / "scene.json").rename(yard / "scene.glb")
    rewrite(yard, "manifest.json", manifest)
    with pytest.raises(AssetError, match="type"):
        validate_package(yard)


def test_reject_stale_extra_render_evidence():
    proof = read(DOCS / "trial.json")
    proof["rows"].append(dict(proof["rows"][0], key="retired-family"))
    with pytest.raises(AssetError, match="orphan"):
        inventory(LIBRARY, proof)


def test_proxy_only_art_can_be_staged_but_never_pass_inspection(tmp_path):
    from aimi.core.assets.validation import inspection_export

    root = shutil.copytree(LIBRARY / "air", tmp_path / "trial")
    manifest = read(root / "manifest.json")
    key = manifest["catalogue"][0]
    model = read(root / key)
    model["proxy_only"] = True
    for name in ["near", "medium", "far"]:
        path = model["levels"].pop(name)["path"]
        del manifest["files"][path]
        (root / path).unlink()
    rewrite(root, "manifest.json", manifest)
    rewrite(root, key, model)
    pkg = validate_package(root)
    assert frame(pkg, "CF-QUAD-01", 2, detail="near")["detail"] == "proxy"
    assert measure(pkg, "high")["triangles"] == 12
    with pytest.raises(AssetError, match="cannot qualify"):
        inspection_export(pkg.families[model["model_key"]])


def test_checked_fragment_survives_real_snapshot_verification_and_activation(tmp_path):
    from uuid import uuid4

    from aimi.core.archives.service import ArchiveStore
    from aimi.core.db import create_exercise
    from aimi.core.permissions import migrate
    from aimi.core.recovery.activation import preview, restore

    ident = identity("land")
    path = tmp_path / "archive.sqlite"
    root = shutil.copytree(LIBRARY / "land", tmp_path / "content" / ident.package)
    prepared = prepare_fragment(root, ident)
    manifest = read(root / "manifest.json")
    store = ArchiveStore(path, "artist")
    with closing(initialize(path)) as db:
        migrate(db)
        db.execute("BEGIN IMMEDIATE")
        db.execute("""INSERT INTO core_user(id,username,display_name,password_hash,must_change_password,created_at)
                      VALUES ('artist','artist','Artist','!disabled',0,0)""")
        db.execute("""INSERT INTO core_role_assignment(id,user_id,role_code,granted_at)
                      VALUES('local','artist','PLATFORM_ADMIN',0)""")
        db.execute("""INSERT INTO core_import_batch(id,kind,sha256,accepted_count,rejected_count,problems_json,imported_by,imported_at)
                      VALUES ('batch','dt_package','test',1,0,'[]','artist',0)""")
        db.execute(
            """INSERT INTO dt_package(id,code,package_version,sha256,manifest_json,import_batch_id)
                      VALUES(?,?,?,'test',?,'batch')""",
            (ident.package, ident.exercise, ident.revision, prepared.manifest_json),
        )
        scene = stage_fragment(db, prepared)
        scope, generation = create_exercise(
            db,
            code=ident.exercise,
            name="Art test",
            package_id=ident.package,
            snapshot="initial",
            context="corps_division",
            start_xt=0,
            operation_id="initial",
            now=0,
        )
        db.commit()
        snap = store.create(scope)["id"]
        assert preview(store, snap)["current_generations"] == {scope: generation}
        pinset = {k: sha256((root / k).read_bytes()).hexdigest() for k in manifest["files"]}
        archived = {
            k.removeprefix(ident.package + "/"): digest
            for k, digest in db.execute(
                "SELECT file_key,content_digest FROM core_archive_content WHERE archive_id=?", (snap,)
            )
            if k.startswith(ident.package + "/")
        }
        assert archived == pinset
        activation = restore(store, snap, str(uuid4()), {scope: generation})
        assert activation["generations"][scope] != generation
        assert db.execute("SELECT count(*) FROM dt_placement WHERE scene_id=?", (scene,)).fetchone()[0] == 3
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
    reloaded = validate_package(root, expected=ident)
    assert frame(reloaded, "GY-MEC-01", 4)["parent"] == "GY-GEN-02"


def test_browser_trial_denies_substituted_materials_and_non_synthetic_origin():
    trial = read(DOCS / "trial.json")
    trial["data_origin"] = "recorded"
    with pytest.raises(AssetError, match="synthetic"):
        inventory(LIBRARY, trial)
    trial["data_origin"] = "synthetic"
    trial["rows"][0]["materials"] = ["unreviewed"]
    with pytest.raises(AssetError, match="stale browser trial"):
        inventory(LIBRARY, trial)
