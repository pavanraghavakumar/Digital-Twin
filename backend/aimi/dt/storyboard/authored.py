"""The complete first-party Lantern art and cue source. No downloaded material or live inputs."""

import hashlib
import json
from functools import lru_cache
from pathlib import Path

CODE = "EX-LANTERN-01"
LEGACY = "1.0.0"
VERSION = "1.1.0"
VERSIONS = (LEGACY, VERSION)
TITLE = "Lantern Basin joint muster"
SCENE = "lantern-basin"
ORIGIN = {"data_origin": "synthetic"}
START = "2026-01-01T09:00:00Z"
DEADLINE = "2026-01-01T09:40:00Z"
TEAM_CODES = {"Luma": "LUMA", "Vale": "VALE"}
OPTIONS = {"Story A": ("A", 9), "Story B": ("B", 18), "Changed A": ("A", 11)}
LABEL = "Fictional demonstration · 100% synthetic data"
FORECAST = "Both Dusk vehicles will still be in the square at 22 seconds."
PALETTE = {"Luma": "#1c8d87", "Vale": "#e18432", "Sunbird": "#db9d32", "Dusk": "#8957bf", "Crew": "#b99afb"}
INK = "#233949"
IVORY = "#f5e9cb"


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value):
    return hashlib.sha256(encoded(value).encode()).hexdigest()


def family(name):
    parts = []

    def add(at, size, color, joint="fixed", shape="box", lod="far"):
        parts.append(dict(at=at, size=size, color=color, joint=joint, shape=shape, level=lod))

    anchors = {"ground": [0, 0, 0]}
    clips = ["idle"]
    if name == "Set":
        add([44, 32, -0.26], [92, 66, 0.5], "#9aae86")
        add([41, 26, -0.05], [88, 11, 0.12], "#c3af8f")
        add([42, 44, -0.04], [15, 40, 0.13], "#b8a582")
        add([43, 29, 0.01], [28, 29, 0.07], "#d6c9ac")
        add([13, 18, 0.01], [26, 28, 0.06], "#c6b997")
        for i in range(10):
            add([4 + i * 8.1, 26, 0.062], [3.6, 0.16, 0.035], IVORY, lod="medium")
        # A painted arch, lanterns and a continuous teal stripe identify the north side.
        for x in (34, 50):
            add([x, 52, 4.5], [2.8, 3.8, 9], "#bd5543")
            for z in (1, 5, 8):
                add([x, 52, z], [3.05, 4, 0.48], IVORY, lod="medium")
        add([42, 52, 9.6], [20, 4, 2], "#bc543f")
        add([42, 52, 10.73], [21, 4.4, 0.44], "#256463")
        for x in (37, 42, 47):
            add([x, 50.2, 8.1], [1.03, 1.03, 1.7], "#ffbd49", "lantern", "ball", "medium")
        # Glass Yard shelters, bright striped barriers and the stepped hall on the east.
        for x, y, w, c in [(9, 41, 13, "#5a9089"), (8, 51, 11, "#669b9e"), (77, 26, 15, "#db784d")]:
            add([x, y, 3], [w, 12, 6], c)
            add([x, y, 6.32], [w + 1.5, 13.5, 0.74], INK)
            add([x, y - 6.1, 2.2], [w * 0.44, 0.25, 4.4], "#355a68")
            for side in (-1, 1):
                for z in (2, 4):
                    add([x + side * w * 0.36, y - 6.2, z], [w * 0.15, 0.27, 1.28], "#8ccad2", lod="medium")
        for i in range(3):
            add([77, 26, 7.1 + i], [13 - i * 3, 10 - i * 2, 1.09], "#c16447" if i % 2 else IVORY)
        for x in (70, 84):
            add([x, 19, 3.2], [0.46, 0.46, 6.4], INK)
            add([x, 19, 6.3], [2, 2, 2.5], "#ffc056", "lantern", "ball")
        for y in (13, 21):
            add([24, y, 0.66], [0.9, 6, 1.32], IVORY)
            for i in range(4):
                add([23.5, y - 2.4 + i * 1.55, 0.7], [0.16, 0.57, 1.26], "#c35234", lod="medium")
        for x in range(4, 88, 7):
            for y in (2, 60):
                if y > 5 and 29 < x < 55:
                    continue
                add([x, y, 1.1], [0.44, 0.44, 2.2], "#795b43", lod="medium")
                add([x, y, 3], [3, 3, 4], "#467758", "fixed", "cone")
                add([x + 1, y, 1.5], [1.5, 1.4, 2.4], "#699057", "fixed", "cone", "near")
        anchors.update(hall=[70, 23, 0], yard=[16, 16, 0], square=[42, 29, 0], arch=[42, 52, 0])
    elif name in ("Sunbird", "Dusk"):
        color = PALETTE[name]
        clips += ["drive", "brake", "recoil", "impact", "damaged", "stopped"]
        anchors.update(crew=[0.58, 0.2, 1.19], panel=[1.45, -1, 1.1], beacon=[0, 2.4, 2.05])
        add([0, 0, 0.67], [2.7, 5.5, 0.5], INK)
        add([0, 0, 1.16], [2.93, 5.35, 0.93], color)
        add([0, 1.5, 1.93], [2.72, 1.75, 0.89], color)
        add([0, 2.4, 2.1], [2.47, 0.13, 0.52], "#488496")
        add([0, -1.61, 2.09], [2.68, 1.64, 1.5 if name == "Sunbird" else 0.91], color)
        if name == "Sunbird":
            add([0, -1.56, 2.87], [2.81, 1.88, 0.17], IVORY)
            add([0, -1.55, 3.23], [0.98, 0.98, 0.64], "#ffc746", "fixed", "ball", "near")
        else:
            add([0, -1.53, 2.72], [2.4, 1.7, 0.45], INK)
            add([-0.63, -1.6, 3], [1.25, 0.54, 0.53], "#b88de5")
            add([-0.52, 2.46, 2.51], [0.34, 1.63, 0.34], INK, "prop")
            add([-0.52, 3.22, 2.51], [0.4, 0.2, 0.4], "#eabe79", "prop")
        for side in (-1, 1):
            for y in (-1.77, 0, 1.77):
                add([side * 1.35, y, 0.53], [0.51, 1.06, 1.06], "#1f2836", "wheel", "wheel")
                add([side * 1.63, y, 0.53], [0.07, 0.61, 0.61], "#8595a2", "wheel", "wheel", "medium")
                add([side * 1.68, y, 0.53], [0.07, 0.1, 0.52], IVORY, "wheel", "box", "near")
            add([0.92 * side, 2.7, 1.27], [0.55, 0.1, 0.27], "#fcda85", "fixed", "box", "medium")
            add([1.48 * side, -1.3, 1.47], [0.16, 2.32, 0.58], IVORY, "whole")
            add([1.45 * side, -1.3, 1.31], [0.25, 2.2, 0.91], "#4e4040", "dent")
            add([1.57 * side, -1.41, 1.53], [0.16, 0.76, 0.38], "#291f30", "dent", "box", "medium")
    else:
        color = PALETTE[name]
        clips += ["walk", "shelter", "respond", "ride", "stand"]
        anchors.update(foot=[0, 0, 0], hand=[0.28, 0.4, 1.14], seat=[0, 0, 0.9])
        add([0, 0, 1.22], [0.62, 0.44, 0.73], color, "torso")
        add([0, 0, 1.82], [0.43, 0.43, 0.48], "#a06445", "head", "ball")
        add([0, 0, 2.02], [0.51, 0.51, 0.29], color, "head", "ball")
        add([0, 0.2, 1.84], [0.36, 0.1, 0.12], INK, "head", "box", "near")
        add([0, 0, 1.13], [0.67, 0.48, 0.09], IVORY, "torso", "box", "medium")
        if name in ("Luma", "Vale"):
            add([0.37, 0.17, 0.95], [0.16, 0.19, 0.85], INK, "prop")
        for side in (-1, 1):
            add([side * 0.17, 0, 0.51], [0.22, 0.28, 0.87], INK, "leg")
            add([side * 0.17, 0.07, 0.11], [0.24, 0.46, 0.22], "#243040", "boot")
            add([side * 0.37, 0, 1.3], [0.19, 0.28, 0.56], color, "arm")
            add([side * 0.37, 0.09, 0.97], [0.19, 0.23, 0.26], "#b87754", "hand", "ball", "medium")
    bounds = [
        [round(fn(p["at"][i] + sign * p["size"][i] / 2 for p in parts), 4) for i in range(3)]
        for fn, sign in ((min, -1), (max, 1))
    ]
    levels = {}
    for i, key in enumerate(("near", "medium", "far", "proxy")):
        subset = [part for part in parts if ("near", "medium", "far").index(part["level"]) >= i]
        levels[key] = dict(
            sha256=digest(subset or [name, "proxy"]),
            parts=len(subset) or 1,
            triangles=sum({"box": 12, "ball": 48, "wheel": 32, "cone": 16}[p["shape"]] for p in subset) or 12,
        )
    result = dict(
        **ORIGIN,
        model_key=name,
        family=name,
        source="scene.json",
        owner="Lantern Basin production",
        revision=LEGACY,
        usage_rights="original-local-trial",
        approval="internal-provenance-only",
        fallback_label=name + " silhouette",
        axes="east,north,up",
        units="metres",
        pivot=[0, 0, 0],
        anchors=anchors,
        clips=clips,
        parts=parts,
        levels=levels,
        bounds=bounds,
        texture_bytes=0,
    )
    return dict(**result, sha256=digest(result))


def actor(key, model, label, frames, parent=None):
    states = [
        dict(at=t, start=[x, y, z, yaw], clip=clip, still=f"{label} · {clip}")
        for t, x, y, z, yaw, clip in frames
    ]
    return dict(
        **ORIGIN,
        actor_key=key,
        model_key=model,
        label=label,
        parent=parent,
        states=states,
        basis="decorative" if key == "basin" else "scripted",
        attachment="crew" if parent else None,
        symbol={"Sunbird": "diamond", "Dusk": "square", "Set": "terrain"}.get(model, "circle"),
    )


def cue(at, caption, camera="wide", action="hold", target=None):
    return dict(at=at, caption=caption, camera=camera, action=action, target=target)


def branch(key, version=VERSION):
    first = key == "A"
    recorded = dict(
        key=key,
        opening="dawn",
        handoff=18,
        reveal=22,
        deadline=40,
        end=45,
        bindings=TEAM_CODES,
        verdict="Both stayed. Forecast correct." if first else "One left. Forecast wrong.",
        cues=[
            cue(
                18,
                "Both Dusk vehicles ease to a stop in the square."
                if first
                else "Dusk 2 turns and moves back under the arch.",
            ),
            cue(
                22,
                "Dusk 1 opens fire. A brief amber pulse marks the first shot.",
                "dusk-1",
                "flash",
                "dusk-1",
            ),
            cue(
                23,
                "Luma and Vale duck behind the yard barriers."
                if first
                else "Vale ducks behind the barrier. Luma turns to respond.",
                "shelter",
                "shelter",
            ),
            cue(
                24,
                "Luma and Vale rise and return fire."
                if first
                else "Luma returns fire while Vale stays sheltered.",
                "shelter",
                "response",
            ),
            cue(
                25.5,
                "Sunbird 1 shudders and stops in the square. Its side panel is dented."
                if first
                else "Sunbird 1 shudders at the yard exit. Its wheels stop.",
                "sunbird-1",
                "impact",
                "sunbird-1",
            ),
            cue(
                28,
                "Dusk 1 takes a hit. Its damaged side stays visible."
                if first
                else "Sunbird 2 is hit and stops in Glass Yard. Both carriers now show damage.",
                "dusk-1" if first else "sunbird-2",
                "impact",
                "dusk-1" if first else "sunbird-2",
            ),
            cue(
                30,
                "The exchange ends. Follow the saved team milestones toward Lantern Hall.",
                "wide",
                "depart",
            ),
            cue(40, "Hold the deadline view. Later completions appear only on the timeline."),
            cue(45, "Presentation complete. Replay the story or switch stories."),
        ],
        tracks={
            "dusk-1": [[18, 45, 34, 180], [45, 45, 34, 180]],
            "dusk-2": [
                [18, 39, 37, 180],
                [22, 39, 37 if first else 52, 180],
                [45, 39, 37 if first else 52, 180],
            ],
            "sunbird-1": [
                [18, 21, 27, 90],
                [25.5, 35 if first else 25, 27, 90],
                [45, 35 if first else 25, 27, 90],
            ],
            "sunbird-2": [
                [18, 18, 8, 90],
                [28, 22, 8, 90],
                [30, 22, 8, 90],
                [39, 76 if first else 22, 14 if first else 8, 90],
                [45, 76 if first else 22, 14 if first else 8, 90],
            ],
        },
    )

    if version == VERSION:
        captions = {
            22: "Dusk 1 signals a vehicle fault. The amber beacon starts a safety drill.",
            23: "Both sections move clear of the inspection lane."
            if first
            else "Vale waits by the safety barrier. Luma acknowledges the fault.",
            24: "Both sections acknowledge the safety check."
            if first
            else "Luma confirms the report while Vale waits for clearance.",
            25.5: "Sunbird 1 stops for a panel check in the square."
            if first
            else "Sunbird 1 stops for inspection at the yard exit.",
            28: "Dusk 1 is marked for maintenance. Check the condition flag."
            if first
            else "Sunbird 2 stops in Glass Yard. Both carriers now need maintenance.",
            30: "The scripted drill ends. The saved schedule now shows when each support section reaches Lantern Hall.",
            40: "Check which sections arrived by 09:40. Later arrivals appear on the timeline.",
            45: "Compare both muster plans. Vehicle faults belong to the scripted drill only.",
        }
        for event in recorded["cues"]:
            if event["at"] in captions:
                event["caption"] = captions[event["at"]]
    return recorded


def build_scene(version=VERSION):
    actors = [actor("basin", "Set", "Lantern Basin", [(0, 0, 0, 0, 0, "idle")])]
    for i in (1, 2):
        key = "sunbird-" + str(i)
        y = 27 if i == 1 else 8
        actors.append(
            actor(
                key,
                "Sunbird",
                "Sunbird " + str(i),
                [
                    (0, 5, y, 0, 90, "drive"),
                    (8, 18 if i == 1 else 16, y, 0, 90, "drive"),
                    (18, 21 if i == 1 else 18, y, 0, 90, "brake"),
                ],
            )
        )
        x = 45 if i == 1 else 39
        y = 34 if i == 1 else 37
        key = "dusk-" + str(i)
        actors.append(
            actor(
                key,
                "Dusk",
                "Dusk " + str(i),
                [
                    (0, x, 60, 0, 180, "idle"),
                    (8, x, 60, 0, 180, "drive"),
                    (12, x, y + 3, 0, 180, "drive"),
                    (18, x, y, 0, 180, "brake"),
                ],
            )
        )
        actors.append(actor("crew-" + str(i), "Crew", "Dusk crew " + str(i), [(0, 0, 0, 0, 0, "ride")], key))
    for team, y in (("Luma", 21), ("Vale", 13)):
        for i in range(3):
            line = y + (i - 1) * 1.55
            actors.append(
                actor(
                    team.lower() + "-" + str(i + 1),
                    team,
                    team + " " + str(i + 1),
                    [
                        (0, 8, line, 0, 90, "walk"),
                        (8, 20, line, 0, 90, "walk"),
                        (18, 21, line, 0, 90, "stand"),
                    ],
                )
            )
    return dict(
        **ORIGIN,
        id=SCENE,
        exercise=CODE,
        name=TITLE if version == VERSION else "Lantern Basin",
        version=version,
        domain="land",
        area="BASIN",
        duration=45,
        scale=60,
        start_xt=START,
        layers=["cast", "environment", "effects"],
        controls=["director", "fixed", "pause", "seek", "step", "reset"],
        labels=[LABEL, "SYNTHETIC DATA · DEMONSTRATION", "FICTIONAL SCENARIO"],
        actors=actors,
        families=[family(n) for n in ("Set", "Sunbird", "Dusk", "Luma", "Vale", "Crew")],
        camera={
            "wide": [44, 28, 97],
            "shelter": [22, 17, 33],
            "sunbird-1": [28, 27, 36],
            "sunbird-2": [22, 9, 30],
            "dusk-1": [45, 34, 32],
        },
        places={
            "Glass Yard": [12, 16],
            "Painted arch": [42, 52],
            "Square": [42, 29],
            "Lantern Hall": [77, 26],
        },
        targets={"Luma": [68, 24], "Vale": [68, 19]},
        opening=dict(
            key="dawn",
            forecast_at=12,
            forecast=FORECAST,
            cues=[
                cue(
                    0,
                    "Luma and Vale are defence support sections leaving Glass Yard for a joint muster. The amber Sunbirds are training carriers."
                    if version == VERSION
                    else "Glass Yard lies west of the square. Luma and Vale walk beside the amber Sunbirds.",
                ),
                cue(
                    8,
                    "Two violet Dusk vehicles enter the square through the painted arch.",
                    "wide",
                    "approach",
                ),
                cue(12, "The camera holds the square. Review the scripted forecast."),
            ],
        ),
        branches=[branch("A", version), branch("B", version)],
    )


@lru_cache(maxsize=2)
def reference(version=VERSION):
    if version not in VERSIONS:
        raise ValueError("Unknown Lantern Basin revision")
    activities = []
    for code, name, durations in (
        ("INTRO", "Common opening", [30]),
        ("LUMA", "Luma arrival", [7]),
        ("VALE", "Vale arrival", [9, 10, 11, 18]),
    ):
        activities.append(
            dict(
                **ORIGIN,
                code=code,
                name=name,
                modes=[dict(staff=1, duration_min=d) for d in durations],
                predecessors=[] if code == "INTRO" else ["INTRO"],
                required_refs=[],
                accepts_limited=False,
            )
        )
    options = []
    for name, (_, duration) in OPTIONS.items():
        plan = [
            dict(code=a["code"], staff=1, duration_min=d, predecessors=a["predecessors"], required_refs=[])
            for a, d in zip(activities, [30, 7, duration], strict=True)
        ]
        options.append(dict(**ORIGIN, name=name, is_reference=False, plan=plan))
    data = dict(
        exercise=dict(
            **ORIGIN,
            code=CODE,
            name="Lantern Basin",
            version=version,
            clock_xt=START,
            scenario_seed=14,
            context="corps_division",
        ),
        areas=[
            dict(
                **ORIGIN,
                name="Lantern Basin",
                code="BASIN",
                boundary=[[0, 0], [90, 0], [90, 64], [0, 64]],
                locations=[],
            )
        ],
        records=[
            dict(
                **ORIGIN,
                exercise_ref="LANTERN-STAGE",
                name="Fictional demonstration area",
                record_type="stage",
                domain="land",
                kind="site",
                in_scope=True,
                tracks_availability=False,
                reporting_interval_min=60,
                area="BASIN",
                position=dict(x_m=42, y_m=29, z_m=0),
            )
        ],
        activities=activities,
        options=options,
        objectives=[
            dict(
                **ORIGIN,
                name="Both teams arrive at Lantern Hall",
                completion=["LUMA", "VALE"],
                deadline_xt=DEADLINE,
                max_concurrent_staff=2,
                max_staff_min=90,
            )
        ],
        reports=[],
        cases=[],
        sources=[],
        events=[],
        scene=build_scene(version),
    )
    if version == VERSION:
        data["exercise"].update(
            name=TITLE,
            instructions="Review the scripted safety drill, then compare the saved Luma and Vale arrival times against the 09:40 muster. The exercise clock advances one minute per playback second. A missing arrival remains incomplete.",
            horizon_min=45,
        )
        data["records"][0]["name"] = "Joint support muster square"
        data["objectives"][0]["name"] = "Both support teams reach Lantern Hall by 09:40"
        for activity, name in zip(
            activities,
            ("Joint readiness briefing", "Luma support muster", "Vale support muster"),
            strict=True,
        ):
            activity["name"] = name
    return data


def file_bytes(version=VERSION):
    return {k + ".json": (encoded(v) + "\n").encode() for k, v in reference(version).items()}


if __name__ == "__main__":
    out = Path(__file__).resolve().parents[4] / "fixtures" / CODE
    out.mkdir(parents=True, exist_ok=True)
    for name, raw in file_bytes().items():
        (out / name).write_bytes(raw)
