"""Build the two fictional training packages. All geometry is local and dimensioned in metres."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from yard_build import BANNERS, DARK, GLASS, GOLD, LIGHT, RED, TEAL, TINT, family

from aimi.dt.yard import at, bounds, digest, indexes, levels, motion_state, pose

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = {"data_origin": "synthetic"}
NAVY = "#274b63"
SAND = "#d7c596"
SEA = "#317989"
AIRCRAFT = {"jet", "transport", "utility", "rescue", "survey", "quad"}
SHIPS = {
    "training-ship": (6, 21),
    "support": (6, 18),
    "patrol": (3, 10),
    "tug": (4, 8),
    "cargo": (6, 19),
    "carrier-deck": (9, 29),
    "submarine": (3, 16),
}


def model(key):
    if key == "person":
        m = family("team", "person")
        m.update(model_key=key, family=key)
        return m
    if key == "cart":
        return family(key, "equipment")
    parts = []
    anchors = {"ground": [0, 0, 0]}

    def add(color, at, size, shape="box", joint="fixed", detail="far"):
        parts.append(dict(shape=shape, at=list(at), size=list(size), color=color, joint=joint, detail=detail))

    category = "equipment"
    if key in AIRCRAFT:
        category = "vehicle"
        quad = key == "quad"
        heli = key in ("utility", "rescue")
        drone = quad or key == "survey"
        length = {"transport": 16, "jet": 10, "survey": 3, "quad": 1.2}.get(key, 9)
        width = length * (0.21 if heli else 0.15)
        h = 0.4 if drone else (2.1 if key == "transport" else 1.55)
        anchors.update(
            stand=[0, 0, 0],
            cockpit=[0, length * 0.22, max(0, h - 0.64)],
            ramp=[0, -length * 0.5, 0],
            gear=[0, 0, 0],
            rotor=[0, 0, 3.2],
            camera=[0, 0.1, 0.2],
        )
        add(TINT, (0, 0, h), (width, length, width * 0.86), "ball")
        add(
            GLASS,
            (0, length * 0.22, h + width * 0.25),
            (width * 0.84, length * 0.31, width * 0.69),
            "ball",
            "canopy",
        )
        if quad:
            for i in (-1, 1):
                add(DARK, (i * 0.4, 0, 0.43), (0.09, 1.13, 0.08))
                add(GOLD, (0, i * 0.42, 0.44), (0.96, 0.09, 0.08))
                for j in (-1, 1):
                    add(NAVY, (i * 0.4, j * 0.47, 0.54), (0.64, 0.052, 0.04), "box", "prop")
        elif heli:
            add(NAVY, (0, -3.6, 1.85), (0.5, 4.2, 0.54))
            add(TINT, (0, -5, 2.43), (0.14, 1.3, 1.63))
            add(DARK, (0, 0, 2.57), (0.21, 1.05, 1.14), "tube")
            for dim in [(11, 0.26, 0.065), (0.26, 11, 0.065)]:
                add(DARK, (0, 0, 3.2), dim, "box", "rotor")
            add(GOLD, (0.2, -5, 2.45), (0.08, 0.18, 1.84), "box", "tailrotor")
            for i in (-1, 1):
                add(DARK, (i * 0.72, 0, 0.13), (0.14, 3.6, 0.23))
                for j in (-1, 1):
                    add(DARK, (i * 0.72, j * 0.96, 0.61), (0.12, 0.13, 1.05))
            if key == "rescue":
                for i in (-1, 1):
                    add(LIGHT, (i * 0.9, 0.1, h), (0.12, 1.34, 0.55))
        else:
            span = length * (1.38 if drone else 1.14 if key == "transport" else 0.95)
            add(TINT, (0, -length * 0.12, h), (span, length * 0.2, width * 0.13))
            add(NAVY, (0, -length * 0.41, h + 0.08), (span * 0.4, length * 0.1, width * 0.15))
            add(TINT, (0, -length * 0.38, h + width * 0.45), (width * 0.12, length * 0.19, width * 1.1))
            for i in (-1, 1):
                add(DARK, (i * span * 0.31, -length * 0.24, h), (span * 0.35, 0.27, 0.085), "box", "flap")
                add(
                    RED if i < 0 else GOLD,
                    (i * span * 0.49, -length * 0.1, h + 0.09),
                    (0.12, 0.2, 0.13),
                    "ball",
                    "beacon",
                )
                if not drone:
                    add(NAVY, (i * span * 0.18, -0.1, h - 0.45), (0.67, 2.38, 0.65), "ball")
            if key == "transport":
                add(DARK, (0, -6.5, 0.67), (2.2, 3.2, 0.16), "box", "ramp")
            if drone:
                add(DARK, (0, 1.47, 0.4), (0.11, 0.06, 1.28), "box", "noseprop")
        if drone:
            add(GLASS, (0, 0.1, 0.2), (0.27, 0.3, 0.32), "ball", "camera")
        if not heli and not drone:
            for x, y in ((-0.82, -1.2), (0.82, -1.2), (0, 2.65)):
                add(DARK, (x, y, 0.31), (0.19, 0.62, 0.62), "wheel", "gear")
                add(LIGHT, (x, y, 0.72), (0.08, 0.08, 0.91), "tube", "gear")
    elif key in SHIPS:
        category = "vehicle"
        w, d = SHIPS[key]
        anchors.update(
            deck=[0, 0, 1.9],
            bow=[0, d * 0.39, 1.9],
            stern=[0, -d * 0.36, 1.9],
            propeller=[0, -d * 0.47, -0.27],
            mooring=[-w * 0.5, 0, 1.9],
        )
        if key == "submarine":
            add(NAVY, (0, 0, -0.1), (w, d, 2.65), "ball")
            add(TINT, (0, 1.1, 1.4), (1.04, 2.15, 1.65))
            add(DARK, (0, 1.5, 2.2), (0.14, 0.14, 1.48), "tube")
            add(NAVY, (0, -6.5, 0), (5, 1, 0.22))
        else:
            add(TINT, (0, -d * 0.06, 0.57), (w, d * 0.84, 2.04))
            add(TINT, (0, d * 0.33, 0.53), (w, d * 0.37, 2.02), "ball")
            add(SAND, (0, 0, 1.74), (w * 0.98, d * 0.93, 0.32))
            add(RED, (0, -d * 0.06, 0.14), (w * 1.015, d * 0.84, 0.26))
            offset = w * 0.31 if key == "carrier-deck" else 0
            add(LIGHT, (offset, d * 0.11, 2.92), (w * 0.52, d * 0.27, 2.04))
            add(GLASS, (offset, d * 0.12, 3.6), (w * 0.56, d * 0.29, 0.51))
            add(DARK, (offset, d * 0.11, 4.93), (0.16, 0.16, 2.6), "tube")
            add(GOLD, (offset, d * 0.11, 6.26), (0.25, 0.25, 0.25), "ball", "beacon")
            if key == "carrier-deck":
                for y in range(-12, 14, 3):
                    add(LIGHT, (-2, y, 1.925), (0.24, 1.7, 0.05))
            elif key == "cargo":
                for i in (-1, 1):
                    for j in range(3):
                        add([TEAL, RED, GOLD][j], (i * 1.28, -7 + j * 2.4, 2.7), (2.24, 2.16, 1.6))
            else:
                for i in (-1, 1):
                    add(DARK, (i * w * 0.47, 0, 2.55), (0.09, d * 0.86, 0.1), detail="medium")
                    for j in (-1, 0, 1):
                        add(DARK, (i * w * 0.47, j * d * 0.42, 2.23), (0.08, 0.08, 0.63), detail="medium")
            add(SAND, (0, d * 0.39, 1.95), (w * 1.12, 0.11, 0.11), "box", "mooring")
    elif key in ("airfield", "coast"):
        category = "scenery"
        if key == "airfield":
            add("#8ca681", (0, 0, -0.63), (150, 100, 1.2))
            for x in range(-60, 66, 12):
                add("#738c6e", (x, 45, 1.5), (23, 8, 7), "ball")
                add("#557658", (x, -49, 1.3), (10, 6, 4), "cone", "wind")
        else:
            add(SEA, (0, 0, -0.61), (150, 100, 1.2), "box", "water")
            add(SAND, (0, -37, 0.38), (150, 26, 0.86))
            add("#6c837d", (0, -32, 0.84), (150, 6, 0.1))
            for x in range(-71, 72, 7):
                add(LIGHT, (x, -32, 0.91), (3, 0.13, 0.04))
            for x in (-59, -40, 54):
                add("#729372", (x, 44, -0.4), (24, 12, 6), "ball")
            for y in range(-23, 15, 3):
                add("#726f68", (-67, y, 0.06), (4, 4, 3.4), "ball")
    elif key in ("runway", "taxiways", "apron", "helipad", "drone-pad"):
        w, d = {
            "runway": (125, 10),
            "taxiways": (7, 20),
            "apron": (120, 25),
            "helipad": (14, 14),
            "drone-pad": (8, 8),
        }[key]
        add(
            "#59696b" if key == "runway" else "#9baca6",
            (0, 0, -0.06),
            (w, d, 0.16),
            "tube" if "pad" in key else "box",
        )
        if key == "runway":
            for x in range(-60, 61, 6):
                add(LIGHT, (x, 0, 0.039), (3, 0.21, 0.04))
                for side in (-1, 1):
                    add(GOLD, (x, side * 4.86, 0.12), (0.24, 0.24, 0.21), "ball", "beacon")
        elif "pad" in key:
            for x in (-2, 2):
                add(LIGHT, (x, 0, 0.064), (0.5, 5, 0.07))
            add(LIGHT, (0, 0, 0.064), (4, 0.5, 0.07))
        elif key == "taxiways":
            add(GOLD, (0, 0, 0.06), (0.28, d, 0.04))
    elif key in ("hangar", "control", "office", "warehouse", "base", "observation", "post"):
        category = "building"
        factory = key in ("hangar", "warehouse")
        w, d, h = (17, 12, 6) if factory else (5, 5, 9 if key == "control" else 4)
        anchors["door"] = [0, -d / 2, 0]
        add(TINT, (0, 0, h / 2), (w, d, h))
        add(NAVY, (0, 0, h + 0.22), (w + 0.8, d + 0.88, 0.48))
        add(GLASS, (0, -d / 2 - 0.09, h - 0.88), (w * 0.87, 0.21, 1.02))
        add(DARK, (0, -d / 2 - 0.13, 1.7), (w * 0.56, 0.14, 3.4))
        add(GOLD, (0, -d / 2 - 0.24, 1.7), (w * 0.52, 0.18, 3.3), "box", "shutter")
        if key in ("control", "observation", "post"):
            add(GLASS, (0, 0, h + 1.08), (w * 1.12, d * 1.12, 1.42))
            add(LIGHT, (0, 0, h + 1.92), (w * 1.2, d * 1.2, 0.32))
            add(RED, (0, 0, h + 2.31), (0.39, 0.39, 0.52), "ball", "beacon")
    elif key in ("pier", "dry-dock"):
        category = "building"
        add("#bfc8bd", (0, 0, 0.25), (8, 22, 1.1))
        for x in (-3.6, 3.6):
            for y in (-9, 0, 9):
                add(NAVY, (x, y, 0.86), (0.61, 0.61, 0.56), "tube")
        if key == "dry-dock":
            add(SEA, (0, 1, 0.82), (5.4, 20, 0.16))
            add(GOLD, (0, -10, 1.5), (0.56, 0.56, 1.2), "box", "beacon")
    elif key in ("weather", "communications", "lighthouse", "radar", "panel", "dish", "sensor"):
        h = {"lighthouse": 10, "communications": 13, "sensor": 1.28}.get(key, 6)
        add(LIGHT, (0, 0, h / 2), (2.9 if key == "lighthouse" else 0.45,) * 2 + (h,), "tube")
        add(GOLD, (0, 0, h + 0.21), (0.38, 0.38, 0.41), "ball", "beacon")
        if key in ("radar", "panel", "dish"):
            add(
                TINT,
                (0, 0, h),
                (4, 0.53, 2.21),
                "ball" if key == "dish" else "box",
                {"radar": "antenna", "panel": "fixed", "dish": "dish"}[key],
            )
        elif key == "weather":
            add(RED, (1, 0, h), (2, 0.51, 0.5), "ball", "flag")
        elif key == "lighthouse":
            for i in (2, 5, 8):
                add(RED, (0, 0, i), (2.96, 2.96, 1), "tube")
            add(GOLD, (0, 0, 10.66), (2.45, 2.45, 1.23), "tube", "beacon")
    elif key == "annotation":
        add(DARK, (0, 0, 0.72), (0.11, 0.11, 1.44), "tube")
        add(GOLD, (0, 0, 1.53), (1.1, 0.08, 0.82))
        add(GLASS, (0, -0.055, 1.53), (0.88, 0.04, 0.6), "box", "display")
    elif key == "console":
        anchors["operator"] = [0, -1, 0]
        add(TINT, (0, 0, 0.71), (1.8, 0.82, 1.42))
        add(GLASS, (0, -0.33, 1.41), (1.48, 0.21, 0.81), "box", "display")
        add(GOLD, (0.52, -0.5, 0.94), (0.22, 0.08, 0.13), "box", "beacon")
    elif key == "crane":
        add(GOLD, (0, 0, 5.6), (1, 1, 11.2))
        add(GOLD, (4.4, 0, 11.26), (13, 0.93, 0.79))
        for i in range(6):
            add(NAVY, (i * 2, 0, 10.88), (0.14, 0.95, 0.19))
        anchors["boom"] = [0, 0, 0]
    elif key == "buoy":
        add(RED, (0, 0, 0.49), (1.1, 1.1, 1.55), "cone", "float")
        add(GOLD, (0, 0, 1.3), (0.36, 0.36, 0.34), "ball", "beacon")
    elif key == "sling":
        anchors["hook"] = [0, 0, 0]
        add(DARK, (0, 0, 0), (2.27, 0.23, 0.18))
        add(DARK, (0, 0, 3.8), (0.1, 0.1, 7.6), "tube", "cable")
    elif key == "container":
        add(TINT, (0, 0, 0.84), (2.28, 2.14, 1.68))
        for x in (-0.91, 0.91):
            add(NAVY, (x, 0, 0.85), (0.15, 2.18, 1.72))
    else:
        raise ValueError(key)
    return dict(
        **ORIGIN,
        model_key=key,
        family=key,
        category=category,
        owner="Local training content team",
        revision="1.0.0",
        source="scene.json",
        usage_rights="original-local-trial",
        approval="pending",
        fallback_label=key.replace("-", " ").title(),
        axes="east,north,up",
        pivot=[0, 0, 0],
        anchors=anchors,
        parts=parts,
        clips={},
        levels=levels(parts),
        bounds=bounds(parts),
    )


def air(place):
    place(
        "POST-01",
        "post",
        "Reporting post",
        (49, 77),
        [
            (68, "operate", None, "Last reported status"),
            (90, "operate", None, "Reporting resumed · illustrative cue"),
        ],
    )
    place("FIELD", "airfield", "Cloud Field landscape", (75, 50))
    place("RUNWAY", "runway", "Runway", (75, 42))
    place("APRON", "apron", "Service apron", (72, 68))
    for n, x in enumerate((25, 118), 1):
        place(f"TAXI-{n}", "taxiways", f"Taxiway {n}", (x, 52))
        place(
            f"HANGAR-{n}",
            "hangar",
            f"Hangar {n}",
            (x, 85),
            [(10, "opening", None, "Opening hangar"), (90, "open", None, "Door raised")],
        )
    for n, x in enumerate((68, 91), 1):
        place(f"PAD-{n}", "helipad", f"Helipad {n}", (x, 25))
    place("DRONE-PAD", "drone-pad", "Drone launch pad", (24, 23))
    for key, m, label, xy in [
        ("TOWER", "control", "Control tower", (73, 84)),
        ("WEATHER", "weather", "Weather station", (97, 84)),
        ("RADAR", "radar", "Rotating antenna", (7, 72)),
        ("FIXED", "panel", "Fixed radar panel", (140, 74)),
        ("COMMS-1", "communications", "Communications tower 1", (138, 86)),
        ("COMMS-2", "communications", "Communications tower 2", (10, 12)),
        ("DISH", "dish", "Ground dish", (132, 18)),
        ("POST-02", "post", "Observation post", (114, 18)),
        ("SENSOR-1", "sensor", "Ground sensor 1", (83, 13)),
        ("SENSOR-2", "sensor", "Ground sensor 2", (88, 13)),
        ("SENSOR-3", "sensor", "Ground sensor 3", (93, 13)),
        ("CONSOLE-1", "console", "Operator console", (17, 17)),
    ]:
        place(key, m, label, xy, [(90, "operate", None, "Synthetic status · reporting")])
    place(
        "CONSOLE-2",
        "console",
        "Equipment status only",
        (19, 17),
        [
            (12, "operate", None, "Reporting"),
            (16, "interrupted", None, "Interrupted"),
            (90, "operate", None, "Restored"),
        ],
    )
    place(
        "JET-01",
        "jet",
        "Training jet 1",
        (25, 63, 0, 180),
        [
            (15, "parked", None, "Pilot boarding"),
            (22, "taxi", (25, 42, 0, 90), "Taxi to runway"),
            (28, "takeoff", (71, 42, 0, 90), "Take-off roll"),
            (35, "climb", (134, 42, 19, 90), "Climbing"),
            (42, "bank", (135, 12, 26, 270), "Prepared turn"),
            (51, "cruise", (34, 12, 26, 270), "Circuit"),
            (58, "bank", (14, 42, 15, 90), "Turn to approach"),
            (66, "land", (72, 42, 0, 90), "Touchdown"),
            (73, "taxi", (118, 42, 0, 0), "Roll out"),
            (83, "taxi", (118, 63, 0, 0), "Return to stand"),
            (90, "parked", None, "Parked"),
        ],
        tint="#bbd6dd",
    )
    place("JET-02", "jet", "Training jet 2 · inspection", (43, 71, 0, 180), tint="#7896b2")
    place(
        "LIFT",
        "transport",
        "Transport aircraft",
        (91, 67, 0, 180),
        [
            (15, "opening", None, "Lower ramp"),
            (50, "load", None, "Load from cart"),
            (59, "close", None, "Ramp secured"),
            (67, "taxi", (65, 60, 0, 270), "Taxi along apron"),
            (72, "taxi", (25, 59, 0, 180), "Turn to runway"),
            (77, "taxi", (25, 42, 0, 90), "Ready"),
            (83, "takeoff", (76, 42, 0, 90), "Take-off roll"),
            (90, "climb", (140, 42, 19, 90), "Separate flight segment"),
        ],
        tint="#d5bd87",
    )
    place(
        "CART",
        "cart",
        "Ground cart",
        (78, 78),
        [
            (15, "parked", None, "Await ramp"),
            (31, "moving", (91, 76), "Deliver crate"),
            (47, "load", None, "Hand over"),
            (60, "reverse", (78, 78), "Return"),
            (90, "idle", None, "Cart parked"),
        ],
    )
    for k, m, x, offset in [("UTILITY", "utility", 68, 0), ("RESCUE", "rescue", 91, 12)]:
        place(
            k,
            m,
            m.title() + " helicopter",
            (x, 25),
            [
                (15 + offset, "parked", None, "Ground checks"),
                (20 + offset, "spinup", None, "Rotor start"),
                (26 + offset, "lift", (x, 25, 12, 0), "Lifting from pad"),
                (31 + offset, "hover", None, "Hover"),
                (40 + offset, "cruise", (x + 15, 15, 14, 180), "Outbound"),
                (49 + offset, "cruise", (x, 25, 12, 0), "Return"),
                (54 + offset, "land", (x, 25, 0, 0), "Touchdown"),
                (60 + offset, "shutdown", None, "Rotor shutdown"),
                (90, "parked", None, "Parked"),
            ],
            tint=RED if offset else TEAL,
        )
    for k, m, x in [("SURVEY", "survey", 24), ("QUAD-01", "quad", 28)]:
        place(
            k,
            m,
            "Survey drone" if x == 24 else "Quadcopter 1",
            (x, 23),
            [
                (27, "parked", None, "Parked"),
                (35, "climb", (x, 39, 14, 0), "Launch"),
                (43, "survey", (x + 12, 55, 14, 90), "Survey flight"),
                (51, "survey", (x + 22, 45, 12, 180), "Prepared aerial annotation · see recorded source"),
                (60, "land", (x, 23, 0, 0), "Return"),
                (90, "parked", None, "At drone pad"),
            ],
            tint=GOLD,
        )
    place("QUAD-02", "quad", "Quadcopter 2 · parked", (15, 16))
    for i, (parent, x, y, h, z) in enumerate(
        [("JET-01", 25, 60.8, 180, 0.91), ("RESCUE", 91, 26.98, 0, 0.91), ("LIFT", 91, 63.48, 180, 1.46)], 1
    ):
        seat = (0, 0, 0, 0)
        place(
            f"PILOT-{i}",
            "person",
            f"Pilot {i}",
            (x - 7, y, 0, h),
            [
                (8, "walk", (x - 1.9, y, 0, h), "Approach aircraft"),
                (13, "board", (x, y, z, h), "Board while grounded"),
                (90, "seated", seat, "Cockpit occupied", parent, "cockpit", seat),
            ],
            tint=NAVY,
        )
    for i, x in enumerate((19, 112), 1):
        place(
            f"MARSHAL-{i}",
            "person",
            f"Ground marshal {i}",
            (x, 71),
            [
                (12, "walk", (x, 58), "Walk to stand"),
                (31, "signal", None, "Signal movement"),
                (45, "walk", (x, 71), "Return"),
                (90, "idle", None, "Stand by"),
            ],
            tint=GOLD,
        )
    place(
        "TECH-1",
        "person",
        "Inspection technician",
        (37, 72),
        [
            (14, "walk", (39, 73), "Approach jet 2"),
            (42, "inspect", None, "Inspect parked model"),
            (58, "walk", (37, 72), "Return"),
            (90, "idle", None, "Stand by"),
        ],
    )
    place(
        "TECH-2",
        "person",
        "Loading technician",
        (77, 77),
        [
            (30, "walk", (89, 76), "Approach cart"),
            (48, "load", (91, 74), "Load transport"),
            (58, "walk", (77, 77), "Clear ramp"),
            (90, "idle", None, "Stand by"),
        ],
        tint=RED,
    )
    place(
        "OPERATOR",
        "person",
        "Drone operator",
        (12, 16),
        [
            (12, "walk", (17, 16), "Approach console"),
            (60, "operate", None, "Review imagery"),
            (67, "walk", (12, 16), "Return"),
            (90, "idle", None, "Stand by"),
        ],
    )
    place(
        "IMAGERY",
        "annotation",
        "Synthetic imagery annotation",
        (35, 25),
        [
            (43, "idle", None, "No annotation received"),
            (90, "operate", None, "Illustrative survey image · fictional apron"),
        ],
    )


def port(place):
    place("BERTH-01", "pier", "Service berth", (62, 36))
    place("COAST", "coast", "Breakwater, islands and coastal road", (75, 50))
    place("PIER-02", "pier", "East pier", (100, 36))
    for key, m, label, xy in [
        ("BASE", "base", "Naval training base", (18, 10)),
        ("OFFICE", "office", "Harbour office", (41, 11)),
        ("STORE", "warehouse", "Warehouse", (78, 9)),
        ("DOCK", "dry-dock", "Dry dock", (126, 36)),
        ("BEACON", "lighthouse", "Lighthouse", (9, 32)),
        ("WATCH", "observation", "Coastal observation station", (112, 9)),
    ]:
        place(key, m, label, xy, [(90, "operate", None, "Local service indicator")], tint=SAND)
    for i in range(4):
        place(
            f"BUOY-{i + 1}",
            "buoy",
            f"Light buoy {i + 1}",
            (23 + i * 32, 63),
            [(90, "float", None, "Navigation light")],
            tint=RED,
        )
    place(
        "SUPPORT",
        "support",
        "Support ship",
        (34, 75, 0, 90),
        [
            (18, "sail", (61, 73, 0, 105), "Approach"),
            (27, "turn", (69.7, 63, 0, 180), "Tug alongside"),
            (38, "slow", (69.7, 40, 0, 180), "Slow to berth"),
            (43, "moored", None, "Secure lines"),
            (90, "moored", None, "Alongside"),
        ],
        tint="#4a858a",
    )
    place(
        "TUG",
        "tug",
        "Harbour tug",
        (89, 59, 0, 270),
        [
            (15, "sail", (82, 66, 0, 270), "Approach"),
            (27, "turn", (76, 63, 0, 180), "Meet support ship"),
            (38, "slow", (76, 40, 0, 180), "Escort to berth"),
            (90, "moored", None, "Hold alongside"),
        ],
        tint=GOLD,
    )
    place(
        "SHIP",
        "training-ship",
        "Naval training ship",
        (30, 42, 0, 0),
        [
            (8, "moored", None, "Cast off"),
            (35, "sail", (30, 70, 0, 0), "Leave harbour"),
            (56, "turn", (55, 72, 0, 90), "Offshore turn"),
            (90, "slow", (104, 72, 0, 90), "Pass distant islands"),
        ],
        tint="#8da4b3",
    )
    for i, x in enumerate((96, 104), 1):
        place(
            f"PATROL-{i}",
            "patrol",
            f"Patrol boat {i}",
            (x + (-2 if i == 1 else 2), 39),
            [
                (11 + i * 5, "moored", None, "Cast off"),
                (35, "sail", (x, 58, 0, 0), "Depart"),
                (49, "turn", (x + 11, 72, 0, 90), "Turn"),
                (63, "turn", (x + 16, 64, 0, 180), "Turn back"),
                (81, "slow", (x + (-2 if i == 1 else 2), 39, 0, 180), "Return to berth"),
                (90, "moored", None, "Secure lines"),
            ],
            tint="#a2b5c6",
        )
    place(
        "CARGO",
        "cargo",
        "Cargo vessel · service visit",
        (49, 37),
        [
            (60, "moored", None, "Alongside · check service evidence"),
            (90, "idle", None, "Await service confirmation"),
        ],
        tint=RED,
    )
    place(
        "CARRIER",
        "carrier-deck",
        "Fictional aircraft carrier",
        (119, 82, 0, 270),
        [(90, "sail", (70, 82, 0, 270), "Offshore passage")],
        tint=NAVY,
    )
    seat = (0, 0, 0, 0)
    place(
        "DECK-PLANE",
        "jet",
        "Parked deck aircraft",
        seat,
        [(90, "parked", seat, "Parked on carrier", "CARRIER", "stern", seat)],
        tint=LIGHT,
    )
    place(
        "SUB",
        "submarine",
        "Submarine",
        (129, 71, 0, 180),
        [
            (22, "sail", (134, 58, 0, 180), "Surfaced"),
            (34, "dive", (135, 46, -7, 180), "Descending"),
            (44, "submerged", (140, 42, -9, 0), "Submerged"),
            (56, "surface", (138, 60, 0, 0), "Resurfacing"),
            (90, "sail", (130, 84, 0, 0), "Surfaced"),
        ],
        tint="#455561",
    )
    place(
        "CRANE",
        "crane",
        "Quayside crane",
        (60, 45, 0.8, 0),
        [
            (45, "idle", None, "Await mooring"),
            (70, "lift", None, "Transfer to quay"),
            (90, "idle", None, "Sling clear"),
        ],
        tint=GOLD,
    )
    place(
        "SLING",
        "sling",
        "Cargo sling",
        (69.7, 45, 10, 0),
        [
            (42, "idle", None, "Stand by"),
            (50, "lower", (69.7, 45, 3.58, 0), "Attach"),
            (57, "lift", (69.7, 45, 8, 0), "Hoist"),
            (64, "carry", (64, 45, 8, 0), "Transfer"),
            (71, "lower", (64, 45, 2.48, 0), "Lower on pier"),
            (80, "lift", (64, 45, 10, 0), "Release"),
            (90, "idle", None, "Clear"),
        ],
    )
    rest = (0, 0, -1.68, 180)
    place(
        "LOAD",
        "container",
        "Service container",
        seat,
        [
            (50, "idle", (0, -5, 0, 0), "On support deck", "SUPPORT", "deck", (0, -5, 0, 0)),
            (71, "carry", rest, "Attached to sling", "SLING", "hook", rest),
            (90, "idle", None, "Set down on quay", None, None, (64, 45, 0.8, 180)),
        ],
        tint=RED,
    )
    for i, (parent, x, y) in enumerate([("SUPPORT", -2, 1), ("SUPPORT", 2, 2), ("SHIP", -2, -3)], 1):
        p = (x, y, 0, 0)
        place(
            f"CREW-{i}",
            "person",
            f"Deck crew {i}",
            p,
            [
                (38, "idle", p, "On deck", parent, "deck", p),
                (48, "service", p, "Handle lines", parent, "deck", p),
                (90, "idle", p, "Secure", parent, "deck", p),
            ],
            tint=GOLD,
        )
    deck = (2, -2, 0, 0)
    place(
        "CREW-4",
        "person",
        "Deck crew 4",
        (64, 29, 0.8, 0),
        [
            (40, "walk", (65, 42, 0.8, 0), "Walk along quay"),
            (47, "board", (67.7, 42, 1.9, 180), "Board moored ship"),
            (90, "idle", deck, "Aboard", "SUPPORT", "deck", deck),
        ],
        tint=GOLD,
    )
    place(
        "OFFICER",
        "person",
        "Vessel officer",
        (0, 0),
        [(90, "idle", seat, "On bridge deck", "SHIP", "bow", seat)],
        tint=NAVY,
    )
    for i, x in enumerate((61, 64), 1):
        place(
            f"DOCK-{i}",
            "person",
            f"Dock worker {i}",
            (x, 28, 0.8, 0),
            [
                (30, "walk", (x, 38, 0.8, 0), "Walk along quay"),
                (43, "signal", None, "Signal arrival"),
                (71, "operate", (x, 43, 0.8, 0), "Guide container"),
                (82, "carry", (x, 32, 0.8, 0), "Return supplies"),
                (90, "idle", None, "Idle"),
            ],
            tint=RED,
        )
    place(
        "DISPATCH",
        "person",
        "Harbour dispatcher",
        (40, 17, 0.81, 0),
        [
            (30, "walk", (54, 20, 0.81, 0), "Approach board"),
            (71, "operate", None, "Review harbour register"),
            (90, "complete", None, "Check confirmed report"),
        ],
        tint=TEAL,
    )
    place(
        "BOARD",
        "console",
        "Harbour service board",
        (54, 21, 0.81, 0),
        [(90, "operate", None, "See confirmed service receipt")],
    )


def package(is_air, *, version="1.1.0"):
    if version not in {"1.0.0", "1.1.0"}:
        raise ValueError("Unknown training revision")
    readiness = version == "1.1.0"
    name, code, area, scene_id, clock, ref, domain, task = (
        ("Cloud Field", "EX-AIR-01", "CLOUD", "cloud-field", 14, "POST-01", "air", "CHECK")
        if is_air
        else ("Blue Quay", "EX-PORT-01", "QUAY", "blue-quay", 11, "BERTH-01", "maritime", "SERVICE")
    )

    def stamp(t):
        return (
            (datetime(2026, 12, 25, clock, tzinfo=UTC) + timedelta(seconds=t * 30))
            .isoformat()
            .replace("+00:00", "Z")
        )

    actors = []
    families = {}

    def place(key, m, label, xy, steps=None, *, tint="#648b91"):
        if readiness:
            label = {
                "POST-01": "Reporting post · airbase duty desk",
                "APRON": "Airbase service apron",
                "HANGAR-1": "Hangar 1 · aircrew training",
                "HANGAR-2": "Hangar 2 · transport support",
                "TOWER": "Airbase control tower",
                "BERTH-01": "Service berth · naval support",
                "OFFICE": "Naval duty office",
                "STORE": "Fleet stores warehouse",
                "SUPPORT": "Fleet support ship",
                "DOCK": "Naval maintenance dock",
            }.get(key, label)
        if m not in families:
            families[m] = model(m)
        fam = families[m]
        states = []
        cursor = 0
        start = list(xy) + [0] * (4 - len(xy))
        for end, clip, target, caption, *link in steps or [(90, "idle", None, label)]:
            parent = attachment = None
            if link:
                parent, attachment, start = link
            finish = target or start
            if len(finish) == 2:
                finish = [*finish, start[2], start[3]]
            state = dict(
                at=cursor,
                duration=end - cursor,
                start=list(start),
                end=list(finish),
                clip=clip,
                parent=parent,
                attachment=attachment,
                visible=True,
                caption=caption,
                still=f"{label} · {caption}",
                source_ref=f"{key}-{cursor:02d}",
            )
            states.append(state)
            fam["clips"][clip] = min(5, end - cursor)
            start = finish
            cursor = end
        decorative = fam["category"] == "scenery"
        actors.append(
            dict(
                **ORIGIN,
                actor_key=key,
                model_key=m,
                model_revision="1.0.0",
                role=label,
                team=fam["fallback_label"],
                exercise_ref=None if decorative else key,
                basis="decorative" if decorative else "recorded",
                tint=tint,
                height=1,
                parent=states[0]["parent"],
                attachment=states[0]["attachment"],
                test_id="DR-16.T1" if is_air else "DR-17.T1",
                states=states,
            )
        )

    (air if is_air else port)(place)
    for f in families.values():
        f["sha256"] = digest(f)
    title = ("Cloud Field airbase readiness" if is_air else "Blue Quay naval support") if readiness else name
    scene = dict(
        **ORIGIN,
        id=scene_id,
        exercise=code,
        name=title,
        area=area,
        domain=domain,
        units="metres",
        version=version,
        start_xt=stamp(0),
        duration=90,
        scale=30,
        layers=sorted({f["category"] for f in families.values()}),
        modes=["live", "track", "scripted"],
        banners=BANNERS,
        controls=["orbit", "pan", "zoom", "follow", "fit", "reset", "environment"],
        families=list(families.values()),
        actors=actors,
    )
    if is_air:
        stop = 90
        entry = [140, 42, 19, 90]
        extra = []
        for end, clip, target, caption in [
            (98, "bank", [123, 16, 21, 270], "Transport return · circuit"),
            (105, "cruise", [38, 17, 18, 270], "Transport return · approach"),
            (112, "land", [26, 42, 0, 90], "Transport return · touchdown"),
            (121, "taxi", [91, 42, 0, 0], "Return along runway"),
            (128, "taxi", [91, 67, 0, 180], "Park at transport stand"),
            (130, "parked", [91, 67, 0, 180], "Transport parked"),
        ]:
            extra.append(
                dict(
                    at=stop,
                    duration=end - stop,
                    start=entry,
                    end=target,
                    clip=clip,
                    caption=caption,
                    still=caption,
                    visible=True,
                    parent=None,
                    attachment=None,
                    source_ref=f"LIFT-{stop}",
                )
            )
            entry = target
            stop = end
        scene["return_track"] = extra
        for state in extra:
            families["transport"]["clips"][state["clip"]] = min(5, state["duration"])
        transport = families["transport"]
        transport["sha256"] = digest({k: v for k, v in transport.items() if k != "sha256"})
    indexed, models = indexes(scene)
    scene["waypoints"] = {key: pose(indexed, models, key, 0)[:3] for key in indexed}

    records = []
    buckets = {}
    for a in actors:
        key = a["exercise_ref"]
        if not key:
            continue
        m = a["model_key"]
        source = {
            "RADAR": "ROT",
            "IMAGERY": "AERIAL",
            "CONSOLE-2": "COMM",
            "SURVEY": "DRONE",
            "POST-01": "POST",
            "BERTH-01": "STF-1",
        }.get(key, "LOCAL")
        records.append(
            dict(
                **ORIGIN,
                exercise_ref=key,
                name=a["role"],
                domain=domain,
                record_type=m,
                kind="site" if models[m]["category"] == "building" else "asset",
                reporting_interval_min=5 if is_air else 60,
                tracks_availability=True,
                in_scope=key == ref,
                area=area,
                source=source,
                position=dict(zip(("x_m", "y_m", "z_m"), pose(indexed, models, key, 0)[:3])),
            )
        )
        times = {0} | {s["at"] for s in a["states"]}
        if any(s["parent"] or s["start"] != s["end"] for s in a["states"]):
            times.update(range(5, 91, 5))
        if key == "POST-01":
            times = {0, 16}
        if key == "IMAGERY":
            times = {43}
        for t in sorted(times):
            x, y, z, h = pose(indexed, models, key, t)
            observed = 12 if key == "POST-01" and t == 16 else t
            note = at(a, t)["caption"]
            if key == "POST-01":
                note = "Available · delayed observation" if t else "Available · opening report"
                if readiness:
                    note += " · airbase duty desk"
            values = {
                "status_note": note,
                "availability": "known_unavailable"
                if at(a, t)["clip"] == "interrupted"
                else "known_available",
            }
            row = dict(
                **ORIGIN,
                source=source,
                shared_ref=key,
                external_ref=f"{key}-{t:02d}",
                observed_xt=stamp(observed),
                received_xt=stamp(t),
                values=values,
                position=dict(
                    area=area,
                    x_m=x,
                    y_m=y,
                    z_m=z,
                    orientation=dict(yaw=h, pitch=0, roll=0),
                    motion_state=motion_state(indexed, a, t),
                ),
            )
            buckets.setdefault(t, []).append(row)
    if is_air:
        buckets[43].append(
            dict(
                **ORIGIN,
                source="SAT",
                shared_ref="IMAGERY",
                external_ref="SAT-43",
                observed_xt=stamp(43),
                received_xt=stamp(43),
                summary="Illustrative satellite image · fictional apron",
                values={"status_note": "Illustrative survey image · fictional apron"},
            )
        )
    reports = buckets.pop(0)
    updates = [
        dict(**ORIGIN, mode="feed", effective_xt=stamp(t), name=f"{title} · {t} s", reports=rows)
        for t, rows in sorted(buckets.items())
    ]
    if not is_air:
        updates[0]["approved_service"] = dict(
            name="Service crew of four",
            activities=[
                dict(
                    activity_code="SERVICE",
                    staff=4,
                    completed_min=22,
                    receipt_min=22,
                    staff_min=88,
                    shared_ref="BERTH-01",
                )
            ],
        )
    sources = [("LOCAL", "Local observations", "ground_sensor"), ("STF-1", "Staff register", "staff")]
    if is_air:
        sources += [
            ("POST", "Reporting post status", "sensor_status"),
            ("ROT", "Synthetic rotating display", "radar"),
            ("AERIAL", "Prepared survey annotation", "aerial_annotation"),
            ("SAT", "Illustrative satellite imagery", "satellite"),
            ("DRONE", "Survey aircraft", "drone"),
            ("COMM", "Equipment status only", "communications_status"),
        ]
    if readiness:
        sources[0] = ("LOCAL", "Airbase training log" if is_air else "Fleet exercise log", "ground_sensor")
        sources[1] = ("STF-1", "Aircrew duty register" if is_air else "Naval service register", "staff")
    modes = ([(1, 2), (1, 1)] if readiness else [(1, 2)]) if is_air else [(3, 28), (4, 20)]
    objective = "Check a current report" if is_air else "Complete service by 11:25"
    instructions = {}
    if readiness:
        objective = (
            "Verify the airbase status report by 14:10"
            if is_air
            else "Complete naval support service by 11:25"
        )
        instructions = dict(
            instructions=(
                "Advance the airbase exercise through 14:07. Capture the stale reporting post, then capture a new baseline after the duty desk update at 14:08. Compare the standard and rapid checks against the same deadline. The flight scene is illustrative."
                if is_air
                else "Capture the service berth at 11:00. Compare three and four naval support staff against the 11:25 deadline and 90 staff-minute limit. An independent owner can approve a plan. Compare the four-person service receipt with the projection."
            )
        )
    return {
        "exercise": dict(
            **ORIGIN,
            code=code,
            name=title,
            version=version,
            **instructions,
            clock_xt=stamp(0),
            scenario_seed=16 if is_air else 17,
            context="air_defence" if is_air else "fleet_maritime",
            pause_points=[stamp(t) for t in ([10, 12, 14, 16, 90] if is_air else [90])],
            horizon_min=45,
        ),
        "areas": [
            dict(
                **ORIGIN,
                code=area,
                name=name,
                boundary=[[0, 0], [150, 0], [150, 100], [0, 100]],
                locations=[
                    dict(
                        code=ref,
                        name="Post stand" if is_air else "Service quay",
                        x_m=49 if is_air else 62,
                        y_m=77 if is_air else 36,
                        z_m=0,
                    )
                ],
            )
        ],
        "records": records,
        "reports": reports,
        "scene": scene,
        "updates": updates,
        "sources": [dict(**ORIGIN, code=c, name=n, source_type=s) for c, n, s in sources],
        "activities": [
            dict(
                code=task,
                name=("Airbase reporting check" if is_air else "Naval berth service")
                if readiness
                else ("Reporting check" if is_air else "Service visit"),
                modes=[dict(staff=s, duration_min=d) for s, d in modes],
                predecessors=[],
                required_refs=[ref],
                accepts_limited=False,
                binding=ref,
            )
        ],
        "objectives": [
            dict(
                name=objective,
                completion=[task],
                deadline_xt=stamp(20 if is_air else 50),
                max_staff_min=2 if is_air else 90,
                max_concurrent_staff=1 if is_air else 4,
            )
        ],
        "options": [
            dict(
                name=("Rapid duty check" if i else "Reporting check") if is_air else f"Service crew of {s}",
                is_reference=i == 0,
                plan=[dict(code=task, staff=s, duration_min=d, predecessors=[])],
            )
            for i, (s, d) in enumerate(modes)
        ],
        "cases": [],
        "events": [],
    }


def build():
    for is_air in (True, False):
        data = package(is_air)
        code = data["exercise"]["code"]
        dest = ROOT / "fixtures" / code
        dest.mkdir(exist_ok=True)
        for key, value in data.items():
            (dest / f"{key}.json").write_text(
                json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n",
                encoding="utf8",
                newline="\n",
            )
        print(code, digest(data), len(data["records"]))


if __name__ == "__main__":
    build()
