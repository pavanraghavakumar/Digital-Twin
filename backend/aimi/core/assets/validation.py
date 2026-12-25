"""Validate a sealed domain handover before the package importer publishes it."""

import gzip
import json
import re
from collections import defaultdict
from hashlib import sha256
from pathlib import Path

from pydantic import ValidationError

from aimi.core.archives.files import ArchiveError, checked_key

from .contracts import Family, Identity, Manifest, Package, Scene
from .export import BANNERS, LEVELS, Source, bounds, dimensions, emit

# Limits include the minimap and effects. The fragment only consumes part of each allowance.
PRESETS = {
    "low": ("far", 250000, 180, 1024, 256, 8, 6),
    "medium": ("medium", 600000, 350, 2048, 512, 16, 12),
    "high": ("near", 1200000, 600, 4096, 1024, 32, 24),
}


class AssetError(ValueError):
    """Safe package diagnostic with the invalid actor or model and field."""


def unique(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise AssetError(f"Duplicate JSON key {key!r}")
        obj[key] = value
    return obj


def parse(raw, schema, field):
    value = None
    try:
        value = json.loads(raw.decode("utf8"), object_pairs_hook=unique)
        return schema.model_validate_json(raw)
    except ValidationError as exc:
        first = exc.errors(include_url=False, include_input=False)[0]
        loc = first["loc"]
        context = value
        label = []
        for token in loc:
            if isinstance(context, dict):
                label.extend(str(context[k]) for k in ("actor_key", "model_key") if k in context)
                context = context.get(token)
            elif isinstance(context, list) and isinstance(token, int) and token < len(context):
                context = context[token]
        raise AssetError(f"{field} {' '.join(label)} {'.'.join(map(str, loc))}: {first['msg']}") from exc
    except (ValueError, RecursionError) as exc:
        raise AssetError(f"{field} invalid JSON: {exc}") from exc


def read_local(root, key, limit):
    try:
        checked_key(key)
        if not re.fullmatch(r"[A-Za-z0-9._/-]+", key):
            raise AssetError("Local ASCII file key required")
        path = root
        for part in key.split("/"):
            path = path / part
            if path.is_symlink() or path.is_junction():
                raise AssetError("Linked content is forbidden")
        if not path.is_file() or path.stat().st_size > limit:
            raise AssetError("File is missing or too large")
        with path.open("rb") as stream:
            data = stream.read(limit + 1)
            if len(data) > limit:
                raise AssetError("Oversize file")
            return data
    except (ArchiveError, OSError, AssetError) as exc:
        raise AssetError(f"Invalid local path {key!r}: {exc}") from exc


def check_family(family, take):
    key = family.model_key
    source = parse(take(family.source), Source, f"{key}.source")
    expected = {
        "model_key": source.model_key,
        "revision": source.revision,
        "bounds": bounds(source),
        "dimensions": dimensions(bounds(source)),
        "pivot": (0, 0, 0),
        "anchors": source.anchors,
        "rig": source.joints,
        "clips": {k: v.seconds for k, v in source.clips.items()},
    }
    for name, value in expected.items():
        if getattr(family, name) != value:
            raise AssetError(f"{key}.{name} disagrees with retained source")
    if not family.anchors or family.poster.camera == family.poster.target:
        raise AssetError(f"{key}.anchors or poster view missing")
    for name, pos in family.anchors.items():
        if not all(lo <= p <= hi for lo, p, hi in zip(family.bounds[0], pos, family.bounds[1])):
            raise AssetError(f"{key}.anchors.{name} outside collision bounds")
    required = ("proxy",) if family.proxy_only and set(family.levels) == {"proxy"} else LEVELS
    if set(family.levels) != set(required):
        raise AssetError(f"{key}.levels requires near, medium, far and proxy")
    previous = None
    for level in required:
        meta = family.levels[level]
        raw = take(meta.path, ".glb")
        try:
            actual, stats = emit(source, level)
        except ValueError as exc:
            raise AssetError(f"{key}.{level} invalid source geometry: {exc}") from exc
        if actual != raw:
            raise AssetError(f"{key}.{level}.glb is not the sealed local rig, clip and material export")
        if len(raw) != meta.bytes or sha256(raw).hexdigest() != meta.sha256:
            raise AssetError(f"{key}.{level} size or SHA-256 mismatch")
        measured = meta.model_dump(mode="json", exclude={"path", "bytes", "sha256"})
        if measured != stats:
            raise AssetError(f"{key}.{level} invalid geometry, texture or memory counts")
        if previous is not None and meta.triangles >= previous:
            raise AssetError(f"{key}.{level} is not simplified")
        previous = meta.triangles
    if "near" not in family.levels:
        return
    if family.levels["near"].bounds != family.bounds:
        raise AssetError(f"{key}.bounds does not enclose the near export")
    cap = 18000 if family.category == "people" else 45000
    if family.levels["medium"].triangles > cap:
        raise AssetError(f"{key}.medium exceeds the {cap} triangle budget")


def check_identity(manifest, item, label):
    for attr in Identity.model_fields:
        if getattr(manifest, attr) != getattr(item, attr):
            raise AssetError(f"{label}.{attr} does not match package identity")


def check_scene(package):
    manifest, scene, families = package.manifest, package.scene, package.families
    check_identity(manifest, scene, "scene")
    if scene.banners != BANNERS:
        raise AssetError("scene.banners must include both synthetic labels")
    actors = {}
    relative = defaultdict(lambda: defaultdict(set))
    changes = defaultdict(lambda: defaultdict(dict))
    expected = set()
    for actor in scene.actors:
        key = actor.actor_key
        label = f"{key}/{actor.model_key}"
        check_identity(manifest, actor, label)
        if key in actors:
            raise AssetError(f"{label}.actor_key duplicate")
        model = families.get(actor.model_key)
        if model is None or actor.model_revision != model.revision:
            raise AssetError(f"{label}.model_revision unknown model or revision")
        actors[key] = actor
        expected.update((key, b) for b in actor.bindings)

    def attach(actor, item, basis):
        label = f"{actor.actor_key}/{actor.model_key}"
        if item.parent is None:
            if item.attachment is not None:
                raise AssetError(f"{label}.attachment has no parent")
            return
        parent = actors.get(item.parent)
        if not parent or basis not in parent.bindings:
            raise AssetError(f"{label}.parent absent from scene or mode")
        if item.attachment not in families[parent.model_key].anchors:
            raise AssetError(f"{label}.attachment missing from {parent.model_key}")

    for actor in actors.values():
        attach(actor, actor, actor.basis)
    for track in scene.tracks:
        pair = (track.actor_key, track.basis)
        actor = actors.get(track.actor_key)
        label = f"{track.actor_key}/{actor.model_key if actor else 'unknown'}"
        if pair not in expected:
            raise AssetError(f"{label}.track duplicate or orphan binding")
        expected.remove(pair)
        if track.revision != manifest.revision or track.source_ref != actor.bindings[track.basis].source_ref:
            raise AssetError(f"{label}.track source or revision mismatch")
        model = families[actor.model_key]
        cursor = 0
        for i, state in enumerate(track.states):
            attach(actor, state, track.basis)
            if (i == 0 and state.at != 0) or abs(state.at - cursor) > 1e-6:
                raise AssetError(f"{label}.states[{i}].at gap, overlap or duplicate")
            if i and state.at <= track.states[i - 1].at:
                raise AssetError(f"{label}.states[{i}].at must increase")
            cursor = state.at + state.duration
            if track.basis in ("scripted", "decorative"):
                if not i or state.parent != track.states[i - 1].parent:
                    changes[track.basis][state.at][actor.actor_key] = state.parent
            else:
                parents = relative[track.basis][actor.actor_key]
                if state.parent is not None:
                    parents.add(state.parent)
            variant = (
                families[model.damage_variants[state.variant]]
                if state.variant in model.damage_variants
                else model
            )
            if state.clip is not None and state.clip not in variant.clips:
                raise AssetError(f"{label}.states[{i}].clip missing from rig")
            if state.variant != model.variant and state.variant not in model.damage_variants:
                raise AssetError(f"{label}.states[{i}].variant unknown")
            if (
                i == 0
                and actor.basis == track.basis
                and (state.start, state.parent, state.attachment, state.pose)
                != (actor.pose, actor.parent, actor.attachment, actor.state)
            ):
                raise AssetError(f"{label}.pose or attachment disagrees with starting state")
    if expected:
        raise AssetError(f"Missing track for {sorted(expected)[0]}")
    # Each mode has its own parent graph. Recorded and projected actors can use
    # different relative clocks, so every available combination must be safe.
    for links in relative.values():
        check_links(actors, links)
    # Authored actors share one cursor. Apply every handoff at a timestamp together
    # before checking cycles, so inverse links at different times remain legal.
    for events in changes.values():
        links = {}
        for at in sorted(events):
            for key, parent in events[at].items():
                links[key] = {parent} if parent else set()
            check_links(actors, links)


def check_links(actors, links):
    done = set()
    depth = 0
    while remaining := links.keys() - done:
        ready = {k for k in remaining if links[k] <= done}
        if not ready:
            key = sorted(remaining)[0]
            raise AssetError(f"{key}/{actors[key].model_key}.parent cycle")
        depth += 1
        if depth > 64:
            raise AssetError("Actor hierarchy exceeds 64 levels")
        done.update(ready)


def measure(
    package,
    preset,
    *,
    extra_triangles=0,
    extra_calls=0,
    render_bytes=0,
    extra_texture_edge=0,
    extra_view_bytes=0,
):
    """Count all placed shapes and unique resident resources in the active fragment."""
    costs = (extra_triangles, extra_calls, render_bytes, extra_texture_edge, extra_view_bytes)
    if any(type(n) is not int or n < 0 for n in costs):
        raise AssetError("Invalid minimap, target or effects allowance")
    level, tris, calls, edge, mib, people, movers = PRESETS[preset]
    usage = dict(
        triangles=extra_triangles,
        draw_calls=extra_calls,
        texture_edge=extra_texture_edge,
        resident_bytes=render_bytes,
        people=0,
        movers=0,
        first_view_bytes=package.manifest_bytes + extra_view_bytes,
    )
    seen = set()
    variants = defaultdict(set)
    for track in package.scene.tracks:
        variants[track.actor_key].update(state.variant for state in track.states)
    for actor in package.scene.actors:
        model = package.families[actor.model_key]
        options = [
            model,
            *[
                package.families[key]
                for name, key in model.damage_variants.items()
                if name in variants[actor.actor_key]
            ],
        ]
        meshes = [option.levels["proxy" if option.proxy_only else level] for option in options]
        # A single variant is visible at a time. Reserve the largest draw and count
        # every distinct export that may be resident during a transition.
        usage["triangles"] += max(mesh.triangles for mesh in meshes)
        usage["draw_calls"] += max(mesh.draw_calls for mesh in meshes)
        for mesh in meshes:
            usage["texture_edge"] = max(usage["texture_edge"], mesh.texture_edge)
            if mesh.sha256 not in seen:
                seen.add(mesh.sha256)
                usage["resident_bytes"] += mesh.buffer_bytes + mesh.texture_bytes
                usage["first_view_bytes"] += mesh.bytes
        if any(not option.proxy_only for option in options):
            usage["people"] += model.category == "people"
            usage["movers"] += model.category in ("vehicles", "aircraft", "vessels")
    usage["first_view_bytes"] += sum(
        f.bytes for k, f in package.manifest.files.items() if k.endswith(".json")
    )
    limits = dict(
        triangles=tris,
        draw_calls=calls,
        texture_edge=edge,
        resident_bytes=mib * 2**20,
        people=people,
        movers=movers,
        first_view_bytes=40 * 2**20,
    )
    for item, limit in limits.items():
        if usage[item] > limit:
            raise AssetError(f"{preset}.{item} exceeds {limit}")
    return usage


def validate_package(root: Path, *, expected: Identity | None = None, release=False):
    """Preflight an extracted, dedicated asset fragment. Publication stays with the importer."""
    root = Path(root)
    if root.is_symlink() or root.is_junction() or not root.is_dir():
        raise AssetError("Missing or linked package root")
    raw = read_local(root, "manifest.json", 2**20)
    manifest = parse(raw, Manifest, "manifest")
    if expected is not None:
        check_identity(expected, manifest, "manifest")
    files = manifest.files
    if sum(m.bytes for m in files.values()) > 512 * 2**20:
        raise AssetError("Expanded asset fragment exceeds the 512 MiB safety limit")
    if len({name.casefold() for name in files} | {"manifest.json"}) != len(files) + 1:
        raise AssetError("Duplicate or recursive manifest file")
    seen = set()
    compressed = len(gzip.compress(raw, mtime=0))

    def take(name, suffix=".json"):
        nonlocal compressed
        if name not in files or name in seen:
            raise AssetError(f"Missing or repeated manifest reference {name!r}")
        seen.add(name)
        meta = files[name]
        if not name.endswith(suffix) or (suffix == ".json" and meta.bytes > 4 * 2**20):
            raise AssetError(f"Unsupported type or oversized record {name}")
        data = read_local(root, name, meta.bytes)
        if len(data) != meta.bytes or sha256(data).hexdigest() != meta.sha256:
            raise AssetError(f"{name} size or SHA-256 mismatch")
        compressed += len(gzip.compress(data, compresslevel=1, mtime=0))
        if compressed > 200 * 2**20:
            raise AssetError("Compressed assets exceed 200 MiB")
        return data

    scene = parse(take(manifest.scene), Scene, "scene")
    families = {}
    for path in manifest.catalogue:
        family = parse(take(path), Family, path)
        key = family.model_key
        if key in families:
            raise AssetError(f"{key}.model_key duplicate")
        try:
            check_family(family, take)
        except AssetError as exc:
            actors = ", ".join(a.actor_key for a in scene.actors if a.model_key == key)
            raise AssetError(f"{actors}/{key}: {exc}") from exc
        families[key] = family
    if files.keys() != seen:
        raise AssetError(f"Unreferenced file {sorted(files.keys() - seen)[0]}")
    for path in root.rglob("*"):
        if (
            path.is_symlink()
            or path.is_junction()
            or (not path.is_dir() and path.relative_to(root).as_posix() not in seen | {"manifest.json"})
        ):
            raise AssetError(f"Linked or unlisted file {path.name!r}")
    for family in families.values():
        for variant, key in family.damage_variants.items():
            replacement = families.get(key)
            if (
                not replacement
                or replacement.family != family.family
                or replacement.category != family.category
                or replacement.anchors != family.anchors
                or variant == family.variant
                or replacement.variant != variant
                or key == family.model_key
            ):
                raise AssetError(f"{family.model_key}.damage_variants unknown replacement")
    package = Package(manifest_bytes=len(raw), manifest=manifest, scene=scene, families=families)
    check_scene(package)
    for preset in PRESETS:
        measure(package, preset)
    if release:
        raise AssetError(
            "Trial-only catalogue. Production rights, visual review and asset-lead approval pending"
        )
    return package


def inspection_export(model: Family, level="near"):
    """An inspection needs a real near view. Development markers can never pass this check."""
    if model.proxy_only or level != "near":
        raise AssetError(f"{model.model_key} requires the detailed close-up export. A proxy cannot qualify")
    return model.levels["near"]
