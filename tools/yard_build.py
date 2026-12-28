"""Author the fictional metre-grid yard and its independently received synthetic reports."""

import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from aimi.core.assets.export import BANNERS
from aimi.dt.yard import KINDS, at, bounds, digest, indexes, levels, motion_state, pose, validate_yard

ROOT = Path(__file__).resolve().parents[1] / "fixtures/EX-YARD-01"
START = datetime(2026, 1, 1, 9, tzinfo=UTC)
ORIGIN = {"data_origin": "synthetic"}
DARK = "#233b46"
TYRE = "#1e2e33"
LIGHT = "#e6e6d5"
GLASS = "#497e8d"
GOLD = "#f4b842"
TEAL = "#328c89"
RED = "#c05142"
ROOF = "#41606b"
TINT = "#ff00ff"
NAMES = {
    "team": "Team member",
    "tank": "Tracked training tank",
    "carrier": "Personnel carrier",
    "jeep": "Utility jeep",
    "truck": "Cargo truck",
    "tanker": "Fuel tanker",
    "van": "Maintenance van",
    "hall": "Training hall",
    "store": "Equipment store",
    "tower": "Observation tower",
    "generator": "Portable generator",
    "cabinet": "Control cabinet",
    "light": "Mobile light tower",
    "pallet": "Supply pallet",
    "cart": "Service cart",
    "terrain": "Glass Yard landscape",
}


def iso(t):
    return (START + timedelta(seconds=t * 30)).isoformat().replace("+00:00", "Z")


def family(key, category):
    parts = []
    anchors = {"ground": [0, 0, 0]}

    def add(color, at, size, shape="box", joint="fixed", detail="far"):
        parts.append(dict(shape=shape, at=list(at), size=list(size), color=color, joint=joint, detail=detail))

    if category == "building":
        width = 6 if key in ("tower", "gatehouse") else 13 if key == "barracks" else 16
        height = 10 if key == "tower" else 3.6 if key == "gatehouse" else 5
        depth = 8 if width == 6 else 11
        anchors.update(door=[0, -depth / 2, 0], entrance=[0, -depth / 2 - 1, 0])
        # Actual shell with open frontage, recessed bay and a removable roof for the room view.
        add(TINT, (0, depth / 2, height / 2), (width, 0.35, height))
        for side in (-1, 1):
            add(TINT, (side * width / 2, 0, height / 2), (0.35, depth, height))
            add(TINT, (side * width * 0.36, -depth / 2, height / 2), (width * 0.29, 0.35, height))
            for y in (-2, 0, 2):
                add(GLASS, (side * (width / 2 + 0.2), y, height - 0.95), (0.06, 1.4, 0.96), detail="medium")
            add(GLASS, (side * width * 0.36, -depth / 2 - 0.2, height - 0.96), (width * 0.225, 0.11, 1.27))
            add(
                LIGHT,
                (side * width * 0.36, -depth / 2 - 0.24, height - 0.96),
                (0.08, 0.08, 1.32),
                detail="near",
            )
            add(
                DARK,
                (side * width * 0.48, -depth / 2 - 0.25, height / 2),
                (0.18, 0.18, height),
                detail="medium",
            )
        add(ROOF, (0, 0, height + 0.18), (width + 0.9, depth + 0.85, 0.36))
        add(LIGHT, (0, 0, height + 0.45), (width + 0.4, depth + 0.34, 0.19), detail="medium")
        add(DARK, (width * 0.21, 0.4, height + 0.73), (2.2, 1.3, 0.5), detail="near")
        add(LIGHT, (0, -depth / 2, height - 0.5), (width * 0.48, 0.36, 1))
        add(DARK, (0, -depth / 2 - 0.26, height - 0.5), (width * 0.25, 0.14, 0.61), detail="medium")
        add(
            GOLD,
            (0, -depth / 2 - 0.37, height - 0.5),
            (width * 0.205, 0.04, 0.12),
            joint="light",
            detail="medium",
        )
        if key in ("garage", "workshop", "store"):
            add(
                ROOF,
                (0, -depth / 2 - 0.04, (height - 1) / 2),
                (width * 0.42, 0.14, height - 1),
                joint="shutter",
            )
            for j in (1, 2, 3):
                add(
                    DARK,
                    (0, -depth / 2 - 0.14, j),
                    (width * 0.42, 0.08, 0.075),
                    joint="shutter",
                    detail="near",
                )
            add(GOLD, (0, -2, 0.48), (4, 1.5, 0.96), detail="medium")
        if key == "gatehouse":
            add(RED, (0, -7, 1.35), (0.28, 6, 0.29), joint="gate")
            for i in (0, 1, 2):
                add(LIGHT, (0, -5 - 1.6 * i, 1.35), (0.3, 0.58, 0.31), joint="gate", detail="medium")
            anchors["hinge"] = [0, -4, 1.35]
        if key == "headquarters":
            anchors.update(display=[0, 4.95, 2.2], desk=[0, -1, 1], interior=[0, -4, 1.75])
            add(DARK, (0, 5, 2.3), (6, 0.25, 3), joint="screen")
            add(TEAL, (0, 4.84, 2.3), (5.6, 0.05, 2.6), joint="screen")
            for j in range(4):
                add(LIGHT, (-0.5, 4.78, 3 - j * 0.45), (3.4 - j * 0.35, 0.02, 0.12), joint="screen")
            for x in (-4, 0, 4):
                add(ROOF, (x, -0.5, 0.55), (2.7, 1.26, 1.1))
                if x:
                    add(GLASS, (x, -0.05, 1.64), (1.46, 0.18, 0.98), detail="medium")
                add(DARK, (x, -1.65, 0.45), (0.85, 0.7, 0.9), detail="near")
        if key == "tower":
            add(DARK, (0, 0, height + 1.66), (0.12, 0.12, 3), "tube")
            add(GOLD, (0.6, 0, height + 2.7), (1.25, 0.05, 0.68), joint="flag")
    elif category == "vehicle":
        tracked = key == "tank"
        forklift = key == "forklift"
        w, length = (
            (3.2, 6.7) if tracked else (1.7, 3) if forklift else (2.2, 4.1) if key == "jeep" else (2.54, 5.9)
        )
        anchors.update(
            seat=[0.42, length * 0.22, 0.61],
            door=[w / 2, length * 0.22, 0.58],
            rear=[0, -length / 2, 0.78],
            service=[-w * 0.5, 0, 1.15],
        )
        add(DARK, (0, 0, 0.58), (w * 0.92, length, 0.35))
        add(TINT, (0, 0, 1.07), (w, length, 0.77))
        if not forklift:
            add(TINT, (0, length * 0.24, 1.89), (w * 0.94, length * 0.42, 1.1))
            add(GLASS, (0, length * 0.435, 2.05), (w * 0.84, 0.12, 0.58))
            add(ROOF, (0, length * 0.24, 2.5), (w, length * 0.44, 0.14), detail="medium")
        for side in (-1, 1):
            for j in range(6) if tracked else range(3 if length > 5 else 2):
                total = 6 if tracked else 3 if length > 5 else 2
                y = length * (-0.36 + j * 0.72 / (total - 1))
                add(
                    TYRE,
                    (side * w * 0.46, y, 0.46),
                    (0.42, 0.92, 0.92),
                    "wheel",
                    "steer" if not j else "roll",
                )
                add(ROOF, (side * (w * 0.46 + 0.215), y, 0.46), (0.05, 0.5, 0.5), "wheel", "roll", "medium")
                add(
                    LIGHT,
                    (side * (w * 0.46 + 0.245), y, 0.46),
                    (0.04, 0.09, 0.42),
                    joint="roll",
                    detail="near",
                )
            if tracked:
                add(TYRE, (side * w * 0.46, 0, 0.52), (0.54, length * 0.9, 1.04))
                for j in range(12):
                    add(
                        ROOF,
                        (side * (w * 0.46 + 0.29), length * (-0.42 + j * 0.075), 0.52),
                        (0.085, 0.17, 0.78),
                        joint="track",
                        detail="medium",
                    )
            if not forklift:
                add(
                    GLASS,
                    (side * w * 0.48, length * 0.24, 2.05),
                    (0.09, length * 0.31, 0.57),
                    detail="medium",
                )
                add(DARK, (side * w * 0.5, length * 0.22, 1.52), (0.06, 0.36, 0.065), detail="near")
            add(
                GOLD,
                (side * w * 0.33, length * 0.504, 1.13),
                (0.42, 0.08, 0.23),
                joint="lamp",
                detail="medium",
            )
            add(
                RED,
                (side * w * 0.33, -length * 0.505, 0.98),
                (0.33, 0.08, 0.21),
                joint="lamp",
                detail="medium",
            )
        if tracked:
            add(TINT, (0, -0.62, 1.8), (2.35, 2.5, 1), "tube")
            add(DARK, (0, -0.62, 2.34), (1.1, 1.1, 0.15), "tube", detail="medium")
        elif forklift:
            for side in (-1, 1):
                add(DARK, (side * 0.61, 1.51, 1.62), (0.17, 0.19, 3.24))
                add(GOLD, (side * 0.46, 2.15, 0.08), (0.17, 1.55, 0.14), joint="lift")
                add(DARK, (side * 0.75, 0.22, 1.98), (0.11, 0.12, 1.6))
            add(TINT, (0, 0.2, 2.8), (1.76, 1.65, 0.17))
            anchors["fork"] = [0, 2, 0.15]
        elif key in ("truck", "ambulance", "van"):
            add(TINT, (0, -length * 0.2, 1.99), (w, length * 0.58, 1.92))
            for side in (-1, 1):
                add(ROOF, (side * w * 0.235, -length * 0.5, 1.91), (w * 0.45, 0.10, 1.7), joint="door")
            if key == "ambulance":
                add(RED, (0, length * 0.24, 2.67), (1.22, 0.35, 0.23), joint="lamp")
                for side in (-1, 1):
                    add(RED, (side * w * 0.503, -1, 2), (0.04, 1.38, 0.25))
                    add(RED, (side * w * 0.503, -1, 2), (0.04, 0.25, 1.38))
                anchors["stretcher"] = [0, -1, 0.89]
        elif key == "tanker":
            add(LIGHT, (0, -length * 0.2, 1.99), (w * 0.93, length * 0.61, 2), "ball")
        elif key == "carrier":
            add(TINT, (0, -length * 0.2, 1.83), (w, length * 0.59, 1.4))
            for side in (-1, 1):
                for j in range(3):
                    add(GLASS, (side * w * 0.51, -0.51 - j * 0.78, 2), (0.06, 0.52, 0.37), detail="medium")
    elif category == "person":
        anchors.update(
            foot_left=[-0.115, 0, 0],
            foot_right=[0.115, 0, 0],
            hand_left=[-0.25, 0.39, 1.06],
            hand_right=[0.25, 0.39, 1.06],
            hip=[0, 0, 0.88],
            head=[0, 0, 1.65],
        )
        add(TINT, (0, 0, 1.2), (0.48, 0.31, 0.64))
        add("#a96e4b", (0, 0, 1.67), (0.295, 0.296, 0.35), "ball", "head")
        add(
            GOLD if key in ("inspector", "mechanic") else TINT,
            (0, 0.01, 1.83),
            (0.35, 0.38, 0.18),
            "ball",
            "head",
        )
        add(LIGHT, (0, 0, 1.17), (0.49, 0.33, 0.055), detail="medium")
        add(DARK, (0, 0.16, 1.34), (0.15, 0.03, 0.11), detail="near")
        for side in (-1, 1):
            add(DARK, (side * 0.115, 0, 0.46), (0.15, 0.185, 0.84), joint="leg")
            add(TINT, (side * 0.3, 0, 1.23), (0.15, 0.17, 0.54), joint="arm")
        if key == "medic":
            add(RED, (0, -0.19, 1.32), (0.28, 0.055, 0.09))
            add(RED, (0, -0.19, 1.32), (0.09, 0.055, 0.28))
            add("#e0bc72", (0, 1.2, 1.03), (0.64, 2.05, 0.08), joint="stretcher")
            for side in (-1, 1):
                add(DARK, (side * 0.25, 1.2, 1.05), (0.045, 2.44, 0.05), joint="stretcher")
        if key == "mechanic":
            add(ROOF, (0.25, 0, 0.87), (0.11, 0.24, 0.26), detail="medium")
        if key == "inspector":
            add(GOLD, (0.31, 0.14, 1.0), (0.22, 0.08, 0.32), detail="medium")
    elif category == "equipment":
        if key == "generator":
            add(DARK, (0, 0, 0.13), (1.85, 1.12, 0.26))
            add(TINT, (0, 0, 0.79), (1.78, 1.02, 1.1))
            add(DARK, (0, 0, 1.4), (1.92, 1.15, 0.14))
            add(DARK, (-0.31, -0.53, 0.8), (0.8, 0.09, 0.8), "ball")
            for size in ((0.67, 0.055, 0.12), (0.12, 0.055, 0.67)):
                add(LIGHT, (-0.31, -0.59, 0.8), size, joint="fan")
            add(ROOF, (0.48, -0.56, 0.9), (0.69, 0.08, 0.71), joint="panel")
            add(GOLD, (0.49, -0.61, 1.08), (0.41, 0.05, 0.17), joint="lamp", detail="medium")
            for i in range(6):
                add(DARK, (0.91, -0.02, 0.48 + i * 0.1), (0.04, 0.72, 0.05), detail="near")
            anchors["panel"] = [0.48, -0.64, 1.06]
        elif key == "light":
            add(TINT, (0, 0, 0.4), (1.4, 1.3, 0.8))
            add(DARK, (0, 0, 2.5), (0.14, 0.14, 5), "tube")
            add(LIGHT, (0, 0, 5), (2.4, 0.45, 0.65), joint="light")
        elif key == "cabinet":
            add(TINT, (0, 0, 1.16), (1.2, 0.83, 2.32))
            add(ROOF, (0, -0.44, 1.2), (1.04, 0.06, 2), joint="panel")
            add(GOLD, (0, -0.51, 1.6), (0.57, 0.07, 0.21), joint="lamp", detail="medium")
        else:
            h = {"crate": 1.12, "pallet": 0.23, "cart": 0.88}[key]
            add(TINT, (0, 0, h / 2), (1.38, 1.12, h))
            for x in (-0.46, 0.46):
                add(DARK, (x, 0, h * 0.5), (0.08, 1.13, h * 1.01), detail="medium")
                if key == "cart":
                    add(TYRE, (x, 0, 0.22), (0.15, 0.44, 0.44), "wheel", "roll")
            add(LIGHT, (0, -0.57, h * 0.62), (0.43, 0.05, h * 0.26), detail="near")
            anchors["top"] = [0, 0, h]
    elif key == "bridge":
        add(ROOF, (0, 0, -0.45), (18, 10, 0.9))
        for side in (-1, 1):
            add(GOLD, (0, side * 4.8, 0.83), (18, 0.15, 0.16))
            for x in range(-8, 10, 2):
                add(DARK, (x, side * 4.8, 0.39), (0.18, 0.18, 0.86), detail="medium")
        anchors.update(west=[-9, 0, 0], east=[9, 0, 0])
    else:
        # Keep the watercourse physically below the road deck even at distant LOD.
        for e, width in ((-45, 60), (37, 76)):
            add("#93ad79", (e, 0, -0.82), (width, 100, 1.6))
        add("#4d969f", (-8, 0, -0.55), (14, 100, 0.2))
        for x, width in ((-46, 58), (38, 74)):
            add("#626f70", (x, -6, -0.02), (width, 9.4, 0.04))
        for x in (-45, 39):
            add("#76817b", (x, 0, -0.012), (6.8, 76, 0.04))
            for y in (-23, 14):
                add("#aba78f", (x, y, -0.013), (52, 3, 0.026))
        for i in range(36):
            add(LIGHT, (i * 4 - 71, -6, 0.013), (2.2, 0.16, 0.026))
        for x in (-62, -43, -27, 11, 28, 46, 61):
            add("#72896a", (x, 46, 0.2), (29, 13, 11), "cone")
            add("#6d8d59", (x, -44, 0.36), (23, 14, 4.8), "ball")
        for i in range(32):
            x = (i * 23) % 136 - 69
            y = 37 if i % 2 else -37
            add("#815e45", (x, y, 1), (0.45, 0.45, 2), "tube", detail="medium")
            add("#3e7258", (x, y, 3), (3, 3, 5), "cone", "wind")
            add("#639349", (x + 1.4, y, 0.2), (1.8, 1.6, 0.5), "ball", detail="near")
        for i in range(24):
            add("#67766e", (i * 6 - 69, -31, 0.7), (0.18, 0.18, 1.4), detail="medium")
        add(ROOF, (0, -31, 1.12), (140, 0.09, 0.09))
        for x in (-63, -58):
            add(GOLD, (x, -13, 0.63), (3, 0.33, 1.25), detail="medium")
    return dict(
        **ORIGIN,
        model_key=key,
        family=key,
        category=category,
        owner="3D artist",
        revision="1.0.0",
        source="scene.json",
        usage_rights="original-local-trial",
        approval="pending",
        fallback_label=NAMES.get(key, key.title()),
        axes="east,north,up",
        pivot=[0, 0, 0],
        anchors=anchors,
        parts=parts,
        clips={},
        levels=levels(parts),
        bounds=bounds(parts),
    )


def make_scene():
    families = {key: family(key, cat) for cat, group in KINDS.items() for key in group}
    actors = []

    def place(key, model, point, steps=(), *, tint=TEAL, team="", height=1, heading=0):
        f = families[model]
        name = NAMES.get(model, model.capitalize())
        decorative = f["category"] == "scenery"
        role = (name + " " + key[-2:]) if not decorative else name
        states = []
        start = [*point, 0, heading]
        cursor = 0
        for step in steps or [
            (
                90,
                "idle"
                if f["category"] == "person"
                else "parked"
                if f["category"] == "vehicle"
                else "occupied",
                None,
                role,
            )
        ]:
            end, clip, target, caption, *links = step
            parent = attachment = None
            if links:
                parent, attachment, entry = links
                start = entry
            finish = target or start
            if len(finish) == 2:
                finish = [*finish, 0, start[-1]]
            states.append(
                dict(
                    at=cursor,
                    duration=end - cursor,
                    start=start,
                    end=finish,
                    clip=clip,
                    parent=parent,
                    attachment=attachment,
                    visible=True,
                    caption=caption,
                    still=f"{role} · {caption}",
                    source_ref=f"{key}-{cursor:02d}",
                )
            )
            f["clips"][clip] = min(5, end - cursor)
            cursor = end
            start = finish
        actors.append(
            dict(
                **ORIGIN,
                actor_key=key,
                model_key=model,
                model_revision="1.0.0",
                exercise_ref=None if decorative else key,
                role=role,
                team=team or name,
                tint=tint,
                height=height,
                basis="decorative" if decorative else "recorded",
                parent=states[0]["parent"],
                attachment=states[0]["attachment"],
                test_id="DR-15.T1",
                states=states,
            )
        )

    place("GY-LAND-01", "terrain", (75, 50), [(90, "wind", None, "Roads, service paths and trees")])
    place("GY-BRG-01", "bridge", (67, 44), [(90, "occupied", None, "Level crossing at the channel")])
    for code, model, x, y, c in [
        ("HQ-01", "headquarters", 18, 80, "#e5d7b0"),
        ("HALL-01", "hall", 42, 80, "#cad6c8"),
        ("BRK-01", "barracks", 88, 80, "#d6c89f"),
        ("BRK-02", "barracks", 107, 80, "#d6c89f"),
        ("STO-01", "store", 44, 27, "#a0b4aa"),
        ("WS-01", "workshop", 132, 56, "#92b6b0"),
        ("CLN-01", "clinic", 19, 28, "#f1eee0"),
        ("GAR-01", "garage", 129, 28, "#b0b9ad"),
        ("GATE-01", "gatehouse", 10, 51, "#e5c486"),
        ("TWR-01", "tower", 137, 83, "#d9e0d0"),
    ]:
        actions = {
            "gatehouse": [
                (5, "waiting", None, "Gate closed"),
                (10, "opening", None, "Gate arm lifts"),
                (90, "open", None, "Gate clear"),
            ],
            "workshop": [
                (35, "waiting", None, "Workshop shutter down"),
                (45, "opening", None, "Shutter opens"),
                (60, "open", None, "Bay ready"),
                (90, "service", None, "Workshop inspection in progress"),
            ],
            "hall": [
                (35, "waiting", None, "Awaiting inspectors"),
                (55, "inspect", None, "Inspection in progress"),
                (90, "complete", None, "Training hall inspection complete"),
            ],
            "headquarters": [
                (90, "occupied", None, "Open the briefing display for the local exercise summary")
            ],
        }.get(model, ())
        place("GY-" + code, model, (x, y), actions, tint=c)
    place(
        "GY-TNK-01",
        "tank",
        (22, 44),
        [
            (15, "parked", None, "Crew boarding"),
            (35, "moving", [89, 44], "Cross the bridge"),
            (50, "moving", [115, 44], "Approach the workshop"),
            (55, "braking", [119, 44], "Brake at the marked bay"),
            (60, "parked", None, "Tank secured"),
            (90, "service", None, "Parked for inspection"),
        ],
        tint="#547557",
        heading=90,
    )
    place("GY-TNK-02", "tank", (41, 53), tint="#607a55", heading=90)
    place(
        "GY-CAR-01",
        "carrier",
        (27, 41),
        [
            (15, "parked", None, "Board while parked"),
            (30, "moving", [49, 41], "Approach the carrier stop"),
            (35, "braking", [52, 41], "Slow at the stop"),
            (90, "parked", None, "Carrier parked"),
        ],
        tint="#546e68",
        heading=90,
    )
    for code, model, x, y, color in [
        ("CAR-02", "carrier", 45, 61, "#667762"),
        ("JEP-01", "jeep", 85, 32, "#749076"),
        ("JEP-02", "jeep", 90, 32, "#527668"),
        ("TRK-02", "truck", 137, 39, "#678a9a"),
        ("FUEL-01", "tanker", 130, 39, "#8b8152"),
        ("VAN-01", "van", 121, 63, "#c4bd92"),
    ]:
        place("GY-" + code, model, (x, y), tint=color)
    place(
        "GY-TRK-01",
        "truck",
        (88, 60),
        [
            (20, "waiting", None, "Await delivery slot"),
            (35, "reverse", [88, 53], "Reverse into marked bay"),
            (45, "opening", None, "Cargo doors opening"),
            (70, "deliver", None, "Delivery at the loading point"),
            (90, "parked", None, "Delivery complete"),
        ],
        tint="#416a81",
    )
    place(
        "GY-AMB-01",
        "ambulance",
        (29, 66),
        [
            (35, "parked", None, "Ambulance waiting"),
            (45, "opening", None, "Open rear doors"),
            (60, "load", None, "Training stretcher pickup"),
            (65, "close", None, "Doors close"),
            (90, "parked", None, "Pickup complete"),
        ],
        tint="#f6eee0",
    )
    place(
        "GY-FRK-01",
        "forklift",
        (103, 22),
        [
            (15, "waiting", None, "Forks lowered"),
            (25, "moving", [103, 29], "Approach pallet"),
            (35, "lift", None, "Lift the crate and pallet"),
            (45, "moving", [103, 36], "Transfer load"),
            (50, "out", None, "Lower pallet at destination"),
            (60, "reverse", [103, 30], "Reverse clear"),
            (90, "parked", None, "Forklift parked"),
        ],
        tint=GOLD,
    )
    place(
        "GY-GEN-01",
        "generator",
        (105, 62),
        [
            (35, "waiting", None, "Generator switched off"),
            (45, "service", None, "Check the panel"),
            (80, "power", None, "Generator running"),
            (90, "stop", None, "Cooling fan stopped"),
        ],
        tint="#ed922e",
    )
    place(
        "GY-GEN-02",
        "generator",
        (110, 62),
        [
            (50, "waiting", None, "Standby generator off"),
            (75, "power", None, "Standby unit on test"),
            (90, "stop", None, "Standby test complete"),
        ],
        tint="#efaa45",
    )
    for i in range(3):
        place(
            f"GY-CAB-0{i + 1}",
            "cabinet",
            (107 + i * 2, 68),
            [
                (35, "waiting", None, "Cabinet closed"),
                (60, "operate", None, "Panel check"),
                (90, "complete", None, "Cabinet check complete"),
            ],
            tint="#839fa6",
        )
    place(
        "GY-LGT-01",
        "light",
        (120, 50),
        [(35, "waiting", None, "Work lights off"), (90, "power", None, "Work lights on")],
        tint=GOLD,
    )
    place(
        "GY-PAL-01",
        "pallet",
        (103, 31),
        [
            (25, "waiting", None, "Pallet in pickup lane"),
            (35, "lift", [0, 0, 1.05, 0], "Pallet rising", "GY-FRK-01", "fork", [0, 0, -0.15, 0]),
            (45, "attached", None, "Pallet follows forks", "GY-FRK-01", "fork", [0, 0, 1.05, 0]),
            (50, "out", [0, 0, -0.15, 0], "Lower pallet", "GY-FRK-01", "fork", [0, 0, 1.05, 0]),
            (90, "stowed", None, "Pallet delivered", None, None, [103, 38, 0, 0]),
        ],
        tint="#b8864f",
    )
    place("GY-PAL-02", "pallet", (95, 29), tint="#ac814f")
    place(
        "GY-CRT-01",
        "crate",
        (103, 31),
        [(90, "attached", None, "Crate secured on pallet", "GY-PAL-01", "top", [0, 0, 0, 0])],
        tint="#cf9957",
    )
    for i in range(2, 7):
        place(f"GY-CRT-0{i}", "crate", (92 + 2 * (i % 3), 23 + 2 * (i // 3)), tint="#cf9957")
    place(
        "GY-CART-01",
        "cart",
        (117, 55),
        [
            (40, "waiting", None, "Service cart ready"),
            (55, "moving", [124, 55], "Roll cart into bay"),
            (90, "parked", None, "Tools parked at bay"),
        ],
        tint=TEAL,
    )
    for i in range(6):
        x, y = 14 + 2 * (i % 3), 55 + (i // 3) * 3
        place(
            f"GY-TM-0{i + 1}",
            "team",
            (x, y),
            [
                (10, "idle", None, "Form up at the gate"),
                (25, "jog", [x + 7, y], "Jog on the service path"),
                (35, "turn", [x + 7, y, 0, 0], "Turn towards the hall"),
                (60, "walk", [x + 7, y + 6], "Walk to the assembly point"),
                (90, "regroup", None, "Team regrouped"),
            ],
            team="Alder" if i < 3 else "Birch",
            tint="#377464" if i < 3 else "#456d99",
            height=0.93 + 0.025 * i,
            heading=90,
        )
    for i in (1, 2):
        x = 39 + i * 2
        place(
            f"GY-INS-0{i}",
            "inspector",
            (x, 57),
            [
                (15, "idle", None, "Inspectors at the path"),
                (35, "walk", [x, 73], "Walk to the training hall"),
                (55, "inspect", None, "Inspect the entrance"),
                (60, "complete", None, "Record completion"),
                (90, "stop", None, "Inspection complete"),
            ],
            tint="#db982d",
            height=0.94 + i * 0.04,
        )
        x = 100 + i * 5 + 0.48
        place(
            f"GY-MEC-0{i}",
            "mechanic",
            (x, 53),
            [
                (20, "idle", None, "Tools ready"),
                (35, "walk", [x, 60.97], "Approach the generator"),
                (45, "operate", None, "Operate the generator panel"),
                (60, "service", None, "Inspect running unit"),
                (90, "stop", None, "Service complete"),
            ],
            tint="#137977",
            height=1,
        )
        # The stretcher rails span the two facing medics' hand anchors.
        y = 50 + (i - 1) * 2.4
        place(
            f"GY-MED-0{i}",
            "medic",
            (29, y),
            [
                (35, "idle", None, "Medics with the training stretcher"),
                (55, "carry", [29, y + 9.6], "Carry to the ambulance"),
                (60, "load", None, "Load the training stretcher"),
                (90, "stop", None, "Pickup complete"),
            ],
            tint="#edf0e4",
            heading=0 if i == 1 else 180,
        )
        parent = "GY-TNK-01" if i == 1 else "GY-CAR-01"
        x, y = (22, 44) if i == 1 else (27, 41)
        dest = (119, 44) if i == 1 else (52, 41)
        # Convert each vehicle's local door approach to a world point before parent changes.
        seat = families["tank" if i == 1 else "carrier"]["anchors"]["seat"]
        foot = [2.4 - seat[0], 0, -seat[2], 270]
        approach = [round(x + seat[1], 5), y - 2.4]
        place(
            f"GY-DRV-0{i}",
            "driver",
            (approach[0], y - 3.2),
            [
                (5, "walk", approach, "Approach parked vehicle"),
                (10, "board", [0, 0, 0, 0], "Enter the marked seat", parent, "seat", foot),
                (60, "seated", None, "Seated in vehicle", parent, "seat", [0, 0, 0, 0]),
                (65, "exit", foot, "Disembark while parked", parent, "seat", [0, 0, 0, 0]),
                (
                    90,
                    "stop",
                    None,
                    "Driver clear of vehicle",
                    None,
                    None,
                    [round(dest[0] + seat[1], 5), dest[1] - 2.4, 0, 0],
                ),
            ],
            tint="#395b68",
        )
    for f in families.values():
        f["sha256"] = digest(f)
    return dict(
        **ORIGIN,
        id="yard-scene",
        exercise="EX-YARD-01",
        name="Glass Yard",
        area="GY",
        version="1.0.0",
        domain="land",
        units="metres",
        start_xt=iso(0),
        duration=90,
        scale=30,
        layers=list(KINDS),
        modes=["live", "track", "scripted"],
        banners=BANNERS,
        controls=["orbit", "pan", "zoom", "follow", "fit", "reset", "interior"],
        waypoints={
            "west": [58, 44, 0],
            "east": [76, 44, 0],
            "bay": [119, 44, 0],
            "gate": [10, 44, 0],
            "hall": [42, 73, 0],
            "panel": [105.48, 61.36, 1.06],
            "pickup": [103, 31, 0],
        },
        families=list(families.values()),
        actors=actors,
    )


def depot_study():
    """The readiness register is separate from all 51 illustrative object tracks."""
    activities = [
        dict(
            code=code,
            name=name,
            modes=[dict(staff=staff, duration_min=duration) for staff, duration in modes],
            predecessors=prior,
            required_refs=[],
            accepts_limited=False,
            binding=site,
        )
        for code, name, modes, prior, site in (
            ("INSPECT", "Inspect the depot training hall", [(1, 18), (2, 12)], [], "hall"),
            ("SERVICE", "Review maintenance bay service logs", [(1, 22), (2, 16)], [], "bay"),
            ("HANDOVER", "Sign the depot readiness register", [(1, 6)], ["INSPECT", "SERVICE"], "west"),
        )
    ]
    options = []
    for index, name in enumerate(("Single depot section", "Parallel depot sections")):
        plan = []
        for activity in activities:
            code = activity["code"]
            prior = ["INSPECT"] if not index and code == "SERVICE" else activity["predecessors"]
            mode = activity["modes"][index if code != "HANDOVER" else 0]
            plan.append(dict(code=code, predecessors=prior, **mode))
        options.append(dict(name=name, is_reference=index == 0, plan=plan))
    return dict(
        activities=activities,
        objectives=[
            dict(
                name="Complete the depot inspection by 09:40",
                completion=["INSPECT", "SERVICE", "HANDOVER"],
                deadline_xt=iso(80),
                max_staff_min=90,
                max_concurrent_staff=4,
            )
        ],
        options=options,
    )


def build(*, version="1.1.0"):
    if version not in {"1.0.0", "1.1.0"}:
        raise ValueError("Unknown depot revision")
    scene = make_scene()
    readiness = version == "1.1.0"
    if readiness:
        scene.update(version=version, name="Glass Yard depot inspection")
        for item in scene["actors"]:
            role = {
                "GY-HQ-01": "Headquarters 01 · depot duty office",
                "GY-HALL-01": "Training hall 01 · inspection point",
                "GY-STO-01": "Equipment store 01 · depot stores",
                "GY-WS-01": "Workshop 01 · service section",
            }.get(item["actor_key"])
            if role:
                previous = item["role"]
                item["role"] = role
                for state in item["states"]:
                    state["still"] = state["still"].replace(previous, role)
    validate_yard(scene)
    actors, models = indexes(scene)
    tracked = [a for a in actors.values() if a["exercise_ref"]]

    def reports(t):
        result = []
        for a in tracked:
            key = a["actor_key"]
            x, y, z, h = pose(actors, models, key, t)
            s = at(a, t)
            ref = f"{key}-{t:02d}"
            common = dict(**ORIGIN, shared_ref=key, observed_xt=iso(t), received_xt=iso(t))
            result.append(
                dict(
                    **common,
                    source="GY-LOC",
                    external_ref=ref,
                    values={"area": "GY"},
                    position=dict(
                        area="GY",
                        x_m=x,
                        y_m=y,
                        z_m=z,
                        orientation=dict(yaw=h, pitch=0, roll=0),
                        motion_state=motion_state(actors, a, t),
                    ),
                )
            )
            result.append(
                dict(
                    **common,
                    source="GY-WORK",
                    external_ref=ref + "-S",
                    values={"availability": "known_available", "status_note": s["caption"]},
                )
            )
        return result

    data = {
        "exercise": dict(
            **ORIGIN,
            code="EX-YARD-01",
            name="Glass Yard",
            version="1.0.0",
            clock_xt=iso(0),
            scenario_seed=15,
            context="corps_division",
        ),
        "scene": scene,
        "areas": [
            dict(
                **ORIGIN,
                code="GY",
                name="Glass Yard",
                boundary=[[0, 0], [150, 0], [150, 100], [0, 100]],
                locations=[
                    dict(code=k, name=k.capitalize(), x_m=p[0], y_m=p[1], z_m=p[2])
                    for k, p in scene["waypoints"].items()
                ],
            )
        ],
        "records": [
            dict(
                **ORIGIN,
                exercise_ref=a["actor_key"],
                name=a["role"],
                domain="land",
                record_type=a["model_key"],
                kind="site" if models[a["model_key"]]["category"] == "building" else "asset",
                reporting_interval_min=5,
                tracks_availability=True,
                in_scope=False,
                area="GY",
                source="GY-WORK",
                position=dict(zip(["x_m", "y_m", "z_m"], pose(actors, models, a["actor_key"], 0)[:3])),
            )
            for a in tracked
        ],
        "sources": [
            dict(**ORIGIN, code="GY-LOC", name="Yard observations", source_type="ground_sensor"),
            dict(**ORIGIN, code="GY-WORK", name="Yard work register", source_type="staff"),
        ],
        "reports": reports(0),
        "updates": [
            dict(**ORIGIN, name=f"Yard at {t} seconds", mode="feed", effective_xt=iso(t), reports=reports(t))
            for t in range(5, 91, 5)
        ],
        "activities": [],
        "objectives": [],
        "options": [],
        "cases": [],
        "events": [],
    }
    if readiness:
        data["exercise"].update(
            name=scene["name"],
            version=version,
            horizon_min=60,
            instructions="Inspect the depot tracks for 90 seconds of training playback. Capture the separate planning register at 09:00 and compare serial and parallel checks against the 09:40 handover. Model movement does not confirm completion.",
        )
        data["records"].append(
            dict(
                **ORIGIN,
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
        )
        data["sources"][0]["name"] = "Depot exercise log"
        data["sources"][1]["name"] = "Depot work register"
        for i, update in enumerate(data["updates"], 1):
            update["name"] = f"Depot service update · {5 * i} s"
        data.update(depot_study())
    validate_yard(scene, data)
    return data


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf8", newline="\n"
    )


if __name__ == "__main__":
    for name, part in build().items():
        if name == "updates":
            for i, update in enumerate(part, 1):
                write(ROOT / f"updates/{i:03}.json", update)
        else:
            write(ROOT / f"{name}.json", part)
