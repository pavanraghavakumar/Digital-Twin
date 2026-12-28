"""Glass Yard v1 checked local recipe contract and deterministic pose evaluator."""

import hashlib
import json
import math
from collections import Counter
from datetime import datetime, timedelta
from typing import Annotated, Literal

from pydantic import Field, ValidationError

from aimi.core.assets.export import BANNERS, Key, Label, Record, Vec

KINDS = {
    "person": {"team": 6, "inspector": 2, "mechanic": 2, "medic": 2, "driver": 2},
    "vehicle": {
        "tank": 2,
        "carrier": 2,
        "jeep": 2,
        "truck": 2,
        "tanker": 1,
        "ambulance": 1,
        "van": 1,
        "forklift": 1,
    },
    "building": {
        "headquarters": 1,
        "hall": 1,
        "barracks": 2,
        "store": 1,
        "workshop": 1,
        "clinic": 1,
        "garage": 1,
        "gatehouse": 1,
        "tower": 1,
    },
    "equipment": {"generator": 2, "cabinet": 3, "light": 1, "crate": 6, "pallet": 2, "cart": 1},
    "scenery": {"bridge": 1, "terrain": 1},
}
CLIPS = {
    "parked",
    "moving",
    "braking",
    "reverse",
    "waiting",
    "service",
    "idle",
    "jog",
    "walk",
    "turn",
    "stop",
    "board",
    "seated",
    "exit",
    "inspect",
    "complete",
    "carry",
    "load",
    "lift",
    "operate",
    "power",
    "opening",
    "open",
    "close",
    "out",
    "attached",
    "stowed",
    "wind",
    "occupied",
    "regroup",
    "deliver",
}
Pose = tuple[float, float, float, float]
Colour = Annotated[str, Field(pattern=r"^#[0-9a-f]{6}$")]


class Part(Record):
    shape: Literal["box", "ball", "tube", "cone", "wheel"]
    at: Vec
    size: Vec
    color: Colour
    joint: Literal[
        "fixed",
        "roll",
        "steer",
        "track",
        "door",
        "shutter",
        "gate",
        "lamp",
        "fan",
        "lift",
        "flag",
        "wind",
        "panel",
        "light",
        "head",
        "arm",
        "leg",
        "stretcher",
        "screen",
    ]
    detail: Literal["near", "medium", "far"]


class Level(Record):
    triangles: int
    parts: int
    sha256: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]


class Family(Record):
    data_origin: Literal["synthetic"]
    model_key: Key
    family: Key
    owner: Label
    revision: Literal["1.0.0"]
    source: Literal["scene.json"]
    usage_rights: Literal["original-local-trial"]
    approval: Literal["pending"]
    fallback_label: Label
    category: Literal["person", "vehicle", "building", "equipment", "scenery"]
    axes: Literal["east,north,up"]
    pivot: Vec
    anchors: dict[Key, Vec]
    parts: Annotated[list[Part], Field(min_length=1, max_length=600)]
    clips: dict[Key, float]
    levels: dict[Key, Level]
    bounds: tuple[Vec, Vec]
    sha256: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]


class State(Record):
    at: Annotated[float, Field(ge=0, lt=90)]
    duration: Annotated[float, Field(gt=0, le=90)]
    start: Pose
    end: Pose
    clip: Key
    parent: Key | None
    attachment: Key | None
    visible: bool
    caption: Label
    still: Label
    source_ref: Key


class Placed(Record):
    data_origin: Literal["synthetic"]
    actor_key: Key
    exercise_ref: Key | None
    model_key: Key
    model_revision: Literal["1.0.0"]
    role: Label
    team: Label
    tint: Colour
    height: Annotated[float, Field(ge=0.9, le=1.1)]
    basis: Literal["recorded", "decorative"]
    parent: Key | None
    attachment: Key | None
    test_id: Literal["DR-15.T1"]
    states: Annotated[list[State], Field(min_length=1, max_length=64)]


class Yard(Record):
    data_origin: Literal["synthetic"]
    id: Literal["yard-scene"]
    exercise: Literal["EX-YARD-01"]
    name: Label
    area: Literal["GY"]
    version: Literal["1.0.0", "1.1.0"]
    domain: Literal["land"]
    units: Literal["metres"]
    start_xt: str
    duration: Literal[90]
    scale: Literal[30]
    layers: list[Key]
    modes: list[Key]
    banners: tuple[Label, Label]
    controls: list[Key]
    waypoints: dict[Key, Vec]
    families: list[Family]
    actors: list[Placed]


def digest(item):
    return hashlib.sha256(
        json.dumps(item, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    ).hexdigest()


def levels(parts):
    result = {}
    for index, name in enumerate(["near", "medium", "far", "proxy"]):
        selected = [p for p in parts if ["near", "medium", "far"].index(p["detail"]) >= index]
        facets = {"box": 12, "ball": 48, "tube": 32, "cone": 16, "wheel": 32}
        result[name] = dict(
            parts=len(selected) or 1,
            triangles=sum(facets[p["shape"]] for p in selected) or 12,
            sha256=digest(selected or ["named-proxy"]),
        )
    return result


def bounds(parts):
    return [
        [round(f(p["at"][i] + sign * p["size"][i] / 2 for p in parts), 6) for i in range(3)]
        for f, sign in ((min, -1), (max, 1))
    ]


def at(actor, t):
    return next(s for s in reversed(actor["states"]) if s["at"] <= t)


def pose(actors, models, key, t, chain=()):
    if key in chain:
        raise ValueError(f"{key} parent cycle")
    actor = actors[key]
    state = at(actor, t)
    f = min(1, (t - state["at"]) / state["duration"])
    delta = (state["end"][3] - state["start"][3] + 180) % 360 - 180
    x, y, z = [a + (b - a) * f for a, b in zip(state["start"][:3], state["end"][:3])]
    heading = state["start"][3] + delta * f
    if parent := state["parent"]:
        anchor = models[actors[parent]["model_key"]]["anchors"][state["attachment"]]
        x, y, z = x + anchor[0], y + anchor[1], z + anchor[2]
        a, b, c, h = pose(actors, models, parent, t, (*chain, key))
        sn, cs = math.sin(math.radians(h)), math.cos(math.radians(h))
        x, y, z = a + x * cs + y * sn, b + y * cs - x * sn, c + z
        heading += h
    return [round(x, 5), round(y, 5), round(z, 5), round(heading % 360, 5)]


def indexes(scene):
    return ({a["actor_key"]: a for a in scene["actors"]}, {f["model_key"]: f for f in scene["families"]})


def motion_state(actors, actor, t):
    state = at(actor, t)
    while True:
        if state["start"] != state["end"]:
            return "moving"
        if not state["parent"]:
            break
        state = at(actors[state["parent"]], t)
    if state["clip"] in {
        "operate",
        "power",
        "service",
        "inspect",
        "load",
        "opening",
        "open",
        "close",
        "lift",
        "out",
    }:
        return "working"
    return "parked"


REQUIRED_ANCHORS = {
    "person": {"foot_left", "foot_right", "hand_left", "hand_right", "hip", "head"},
    "building": {"door", "entrance"},
    "vehicle": {"seat", "door", "rear", "service"},
    "generator": {"panel"},
    "pallet": {"top"},
    "bridge": {"west", "east"},
    "ambulance": {"stretcher"},
    "forklift": {"fork"},
    "headquarters": {"display", "desk", "door", "interior"},
    "gatehouse": {"hinge"},
}


def validate_yard(scene, content=None):
    """Refuse promotion of altered keys, rigs, provenance, clocks or cross-area evidence."""
    try:
        parsed = Yard.model_validate_json(json.dumps(scene, allow_nan=False))
        start = datetime.fromisoformat(parsed.start_xt)
    except (ValidationError, ValueError, TypeError) as exc:
        raise ValueError("Invalid synthetic Glass Yard contract or timestamp") from exc
    if (
        not start.tzinfo
        or start.utcoffset() != timedelta(0)
        or parsed.banners != BANNERS
        or set(parsed.layers) != set(KINDS)
        or set(parsed.modes) != {"live", "track", "scripted"}
    ):
        raise ValueError("Glass Yard requires UTC, all layers, modes and both banners")
    if set(parsed.controls) != {"orbit", "pan", "zoom", "follow", "fit", "reset", "interior"}:
        raise ValueError("Glass Yard controls missing")
    actors, models = indexes(scene)
    if len(actors) != len(scene["actors"]) or len(models) != len(scene["families"]):
        raise ValueError("Duplicate actor or model key")
    required = {f: category for category, items in KINDS.items() for f in items}
    if set(models) != set(required) or Counter(a["model_key"] for a in actors.values()) != {
        f: q for group in KINDS.values() for f, q in group.items()
    }:
        raise ValueError("Incorrect yard family or placement count")
    for key, model in models.items():
        parts = model["parts"]
        anchors = (
            {"ground"} | REQUIRED_ANCHORS.get(key, set()) | REQUIRED_ANCHORS.get(model["category"], set())
        )
        if missing := anchors.difference(model["anchors"]):
            actor = next(a for a in actors.values() if a["model_key"] == key)
            raise ValueError(
                f"{actor['actor_key']} {key} {list(model['clips'])} missing anchors {sorted(missing)}"
            )
        if (
            model["family"] != key
            or model["category"] != required[key]
            or model["pivot"] != [0, 0, 0]
            or model["sha256"] != digest({k: v for k, v in model.items() if k != "sha256"})
            or model["bounds"] != bounds(parts)
            or model["levels"] != levels(parts)
            or any(min(p["size"]) <= 0 for p in parts)
        ):
            raise ValueError(f"{key} geometry, levels, contact or checksum mismatch")
        if model["levels"]["medium"]["triangles"] > (18000 if model["category"] == "person" else 45000):
            raise ValueError(f"{key} triangle budget")
        if (
            not model["anchors"]
            or not model["clips"]
            or any(c not in CLIPS or not 0 < d <= 90 for c, d in model["clips"].items())
        ):
            raise ValueError(f"{key} missing rig or clips")
    if not {"display", "desk", "door", "interior"} <= models["headquarters"]["anchors"].keys():
        raise ValueError("Headquarters briefing room anchors missing")
    if not {"west", "east", "bay", "gate", "hall", "panel", "pickup"} <= scene["waypoints"].keys():
        raise ValueError("Missing walkable yard anchors")
    for actor_key, anchor in (("GY-GEN-01", "panel"), ("GY-BRG-01", "west"), ("GY-BRG-01", "east")):
        model = models[actors[actor_key]["model_key"]]
        local = model["anchors"][anchor]
        origin = actors[actor_key]["states"][0]["start"]
        if any(abs(a + b - c) > 1e-5 for a, b, c in zip(local, origin, scene["waypoints"][anchor])):
            raise ValueError(f"{actor_key} mismatched {anchor} contact")
    cuts = {0, 90}
    for key, actor in actors.items():
        model = models[actor["model_key"]]
        decorative = model["category"] == "scenery"
        if actor["exercise_ref"] != (None if decorative else key) or actor["basis"] != (
            "decorative" if decorative else "recorded"
        ):
            raise ValueError(f"{key} invalid exercise or decorative binding")
        end = 0
        for s in actor["states"]:
            clip = s["clip"]
            if (
                s["at"] != end
                or int(end) != end
                or clip not in model["clips"]
                or s["source_ref"] != f"{key}-{int(end):02d}"
            ):
                raise ValueError(f"{key} invalid {clip} timing, source or rig")
            if any(not 0 <= p[3] < 360 for p in [s["start"], s["end"]]):
                raise ValueError(f"{key} invalid heading")
            if (s["parent"] is None) != (s["attachment"] is None):
                raise ValueError(f"{key} missing attachment or parent")
            if parent := s["parent"]:
                if (
                    parent not in actors
                    or s["attachment"] not in models[actors[parent]["model_key"]]["anchors"]
                ):
                    raise ValueError(f"{key} {clip} invalid attachment {s['attachment']}")
            cuts.add(end)
            end += s["duration"]
        first = actor["states"][0]
        if end != 90 or (actor["parent"], actor["attachment"]) != (first["parent"], first["attachment"]):
            raise ValueError(f"{key} invalid initial pose or horizon")
    for t in sorted(cuts):
        for key, actor in actors.items():
            state = at(actor, t)
            xyz = pose(actors, models, key, t)
            if not (0 <= xyz[0] <= 150 and 0 <= xyz[1] <= 100 and 0 <= xyz[2] <= 15):
                raise ValueError(f"{key} outside yard surface")
            if (
                t
                and state["at"] == t
                and math.dist(xyz[:3], pose(actors, models, key, t - 1e-6)[:3]) > 0.0001
            ):
                raise ValueError(f"{key} discontinuous attachment or path")
            if state["attachment"] == "seat" and state["clip"] in ("board", "exit"):
                parent = at(actors[state["parent"]], t)
                if parent["start"] != parent["end"]:
                    raise ValueError(f"{key} boarding moving vehicle")
    for key, t, clip, parent in (
        ("GY-GATE-01", 7, "opening", None),
        ("GY-TNK-01", 28, "moving", None),
        ("GY-TNK-01", 65, "service", None),
        ("GY-GEN-01", 50, "power", None),
        ("GY-CRT-01", 40, "attached", "GY-PAL-01"),
        ("GY-PAL-01", 30, "lift", "GY-FRK-01"),
        ("GY-PAL-01", 52, "stowed", None),
        ("GY-INS-01", 40, "inspect", None),
        ("GY-MEC-01", 40, "operate", None),
        ("GY-MED-01", 50, "carry", None),
        ("GY-MED-02", 56, "load", None),
        ("GY-DRV-01", 7, "board", "GY-TNK-01"),
        ("GY-DRV-02", 62, "exit", "GY-CAR-01"),
    ):
        state = at(actors[key], t)
        if (state["clip"], state["parent"]) != (clip, parent):
            raise ValueError(f"{key} missing required {clip} action at {t}")
    if not 58 <= pose(actors, models, "GY-TNK-01", 28)[0] <= 76:
        raise ValueError("Tank route misses bridge")
    if content is not None:
        verify_reports(scene, content, start)
    return scene


def verify_reports(scene, content, start):
    actors, models = indexes(scene)
    records = content["records"]
    if scene["version"] == "1.1.0":
        registers = [r for r in records if r["exercise_ref"] == "GY-REGISTER"]
        if registers != [
            dict(
                data_origin="synthetic",
                exercise_ref="GY-REGISTER",
                name="Depot readiness register",
                domain="land",
                record_type="depot_register",
                kind="site",
                in_scope=True,
                tracks_availability=False,
                reporting_interval_min=60,
                source="GY-WORK",
            )
        ]:
            raise ValueError("A separate depot readiness register is required")
        records = [r for r in records if r["exercise_ref"] != "GY-REGISTER"]
    keys = {k for k, a in actors.items() if a["exercise_ref"]}
    if (
        {r["exercise_ref"] for r in records} != keys
        or len(records) != len(keys)
        or any(r["in_scope"] or r["area"] != "GY" for r in records)
    ):
        raise ValueError("Yard records cannot affect readiness or another area")
    if (
        content["exercise"]["clock_xt"] != scene["start_xt"]
        or content["exercise"]["code"] != scene["exercise"]
        or content["exercise"]["version"] != scene["version"]
        or len(content["updates"]) != 18
        or len(content["reports"]) != len(keys) * 2
    ):
        raise ValueError("Yard exercise or batch count mismatch")
    for record in records:
        key = record["exercise_ref"]
        if (
            record["record_type"] != actors[key]["model_key"]
            or record["name"] != actors[key]["role"]
            or record["domain"] != "land"
            or record["source"] != "GY-WORK"
            or record["position"]
            != dict(zip(("x_m", "y_m", "z_m"), pose(actors, models, key, 0)[:3], strict=True))
        ):
            raise ValueError(f"{key} registration mismatch")
    for i, u in enumerate(content["updates"], 1):
        if (
            u["mode"] != "feed"
            or datetime.fromisoformat(u["effective_xt"]) != start + timedelta(seconds=i * 150)
            or len(u["reports"]) != len(keys) * 2
            or any(r["received_xt"] != u["effective_xt"] for r in u["reports"])
        ):
            raise ValueError("Misplaced yard receipt or incorrect batch size")
    seen = set()
    for report in [*content["reports"], *(r for u in content["updates"] for r in u["reports"])]:
        key = report["shared_ref"]
        t = (datetime.fromisoformat(report["observed_xt"]) - start).total_seconds() / 30
        role = "position" if "position" in report else "status"
        identity = (key, t, role)
        if (
            key not in keys
            or identity in seen
            or t % 5
            or not 0 <= t <= 90
            or report["data_origin"] != "synthetic"
        ):
            raise ValueError("Duplicate, unknown or off-clock yard report")
        seen.add(identity)
        ref = f"{key}-{int(t):02d}"
        if (
            report["received_xt"] != report["observed_xt"]
            or report["external_ref"] != (ref if role == "position" else ref + "-S")
            or report["source"] != ("GY-LOC" if role == "position" else "GY-WORK")
        ):
            raise ValueError(f"{key} incorrect report binding")
        if role == "status" and report["values"] != {
            "status_note": at(actors[key], t)["caption"],
            "availability": "known_available",
        }:
            raise ValueError(f"{key} work report mismatched")
        if role == "position":
            p = report["position"]
            if (
                report["values"] != {"area": "GY"}
                or p["orientation"]["pitch"] != 0
                or p["orientation"]["roll"] != 0
                or p["motion_state"] != motion_state(actors, actors[key], t)
            ):
                raise ValueError(f"{key} unsupported movement")
            if p["area"] != "GY" or [p["x_m"], p["y_m"], p["z_m"], p["orientation"]["yaw"]] != pose(
                actors, models, key, t
            ):
                raise ValueError(f"Invalid reported point for {key}")
    if len(seen) != len(keys) * 19 * 2:
        raise ValueError("Incomplete yard receipts")
    if (
        scene["version"] == "1.1.0"
        and digest({**content, "scene": scene})
        != "5d01ee6f8fb0dc601486b07fa056fb6227296b691dfbe81fb155045bf61c5b1b"
    ):
        raise ValueError("Unrecognised depot planning register or exercise content")
