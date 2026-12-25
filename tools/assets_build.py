"""Regenerate the fictional local trial artwork. No network, Blender or external files."""

import json
import sys
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from aimi.core.assets.export import AXES, BANNERS, LEVELS, Source, bounds, dimensions, emit
from aimi.core.assets.validation import validate_package

ROOT = Path(__file__).resolve().parents[1]

LIBRARY = ROOT / "fixtures/assets"
REV = "1.0.0"
ORIGIN = {"data_origin": "synthetic"}
GREY = {"steel": "394657", "black": "192432", "white": "ebe9db", "signal": "ffc445", "glass": "458da6"}


class Artwork:
    def __init__(self, key, colour):
        self.key = key
        self.shapes = []
        self.joints = {}
        self.clips = {}
        self.anchors = {}
        self.palette = {**GREY, "paint": colour}

    def add(self, form, colour, center, size, *, axis="up", joint="root", detail="far"):
        self.shapes.append(
            dict(form=form, center=center, size=size, colour=colour, axis=axis, joint=joint, detail=detail)
        )

    def clip(self, name, seconds, motions):
        self.clips[name] = dict(
            seconds=seconds, motions=[dict(joint=j, axis=a, degrees=angles) for j, a, angles in motions]
        )

    def source(self):
        palette = {k: v for k, v in self.palette.items() if any(s["colour"] == k for s in self.shapes)}
        data = dict(
            **ORIGIN,
            model_key=self.key,
            revision=REV,
            axes=AXES,
            palette=palette,
            shapes=self.shapes,
            anchors=self.anchors,
            joints=self.joints,
            clips=self.clips,
        )
        return Source.model_validate_json(json.dumps(data))


def generator():
    a = Artwork("yard-generator", "e78b34")
    add = a.add
    add("box", "steel", (0, 0, 0.16), (1.68, 0.94, 0.19))
    add("box", "paint", (0, 0, 0.66), (1.54, 0.82, 0.84))
    add("box", "steel", (0, 0, 1.105), (1.62, 0.88, 0.06))
    for x in (-0.63, 0.63):
        for y in (-0.32, 0.32):
            add("cylinder", "black", (x, y, 0.05), (0.18, 0.18, 0.10))
    # Separate, physically supported fold-out maintenance seat and a grab rail.
    add("box", "steel", (0, -0.82, 0.24), (0.08, 0.88, 0.08))
    add("cylinder", "steel", (0, -1.17, 0.24), (0.09, 0.09, 0.46))
    add("box", "black", (0, -1.17, 0.45), (0.41, 0.34, 0.06))
    add("box", "black", (0.41, -0.423, 0.76), (0.53, 0.044, 0.4))
    add("box", "glass", (0.41, -0.455, 0.83), (0.37, 0.03, 0.13))
    for x in (0.245, 0.34, 0.435, 0.53):
        add("cylinder", "signal", (x, -0.465, 0.66), (0.047, 0.04, 0.047), axis="north", detail="medium")
    for x in (-0.22, 0.22):
        add("box", "steel", (x, -0.56, 0.79), (0.03, 0.3, 0.035), detail="medium")
    add("cylinder", "steel", (0, -0.70, 0.79), (0.55, 0.04, 0.04), axis="east")
    add("cylinder", "black", (-0.38, -0.43, 0.70), (0.60, 0.05, 0.60), axis="north")
    a.joints = {"fan": (-0.38, -0.47, 0.70)}
    add("cylinder", "white", (-0.38, -0.495, 0.70), (0.122, 0.046, 0.122), axis="north", joint="fan")
    for size in ((0.48, 0.024, 0.065), (0.065, 0.024, 0.48)):
        add("box", "steel", (-0.38, -0.47, 0.70), size, joint="fan")
    for z in (0.50, 0.57, 0.64, 0.71, 0.78, 0.85, 0.92):
        add("box", "black", (-0.38, -0.531, z), (0.49, 0.009, 0.009), detail="near")
    for side in (-1, 1):
        for z in (0.49, 0.57, 0.65, 0.73, 0.81, 0.89):
            add("box", "black", (side * 0.775, 0.04, z), (0.02, 0.47, 0.025), detail="medium")
    a.anchors = {"seat": (0, -1.17, 0.48), "handle": (0, -0.70, 0.79), "base": (0, 0, 0)}
    a.clip("cooling", 2, [("fan", "north", [0, 90, 180, 270, 360])])
    return a


def person(key, colour):
    a = Artwork(key, colour)
    a.palette["skin"] = "a46b50"
    add = a.add
    # Origin on seat top. Boot soles lie 0.48 m below it. Hands enclose the rail.
    add("ellipsoid", "steel", (0, 0.01, 0.095), (0.355, 0.29, 0.19))
    add("ellipsoid", "paint", (0, 0, 0.37), (0.425, 0.30, 0.54))
    add("cylinder", "skin", (0, 0, 0.655), (0.122, 0.122, 0.14))
    add("ellipsoid", "skin", (0, 0.012, 0.785), (0.227, 0.215, 0.278))
    add("ellipsoid", "signal", (0, 0.008, 0.898), (0.26, 0.26, 0.144))
    add("cylinder", "signal", (0, 0.042, 0.866), (0.27, 0.31, 0.025), detail="medium")
    add("box", "glass", (0, 0.115, 0.805), (0.182, 0.035, 0.044), detail="near")
    add("box", "white", (0, 0.15, 0.39), (0.31, 0.016, 0.034), detail="medium")
    for side in (-1, 1):
        x = 0.116 * side
        add("ellipsoid", "steel", (x, 0.179, 0.078), (0.154, 0.492, 0.156))
        add("cylinder", "steel", (x, 0.377, -0.16), (0.144, 0.144, 0.46))
        add("ellipsoid", "black", (x, 0.442, -0.41), (0.168, 0.288, 0.14))
        add("box", "black", (x, 0.442, -0.464), (0.165, 0.275, 0.032))
        add("box", "white", (x, 0.449, -0.245), (0.108, 0.014, 0.034), detail="medium")
        x = 0.192 * side
        add("ellipsoid", "paint", (x, 0.085, 0.43), (0.135, 0.21, 0.265))
        add("ellipsoid", "paint", (x, 0.282, 0.335), (0.123, 0.3, 0.13))
        add("ellipsoid", "black", (x, 0.47, 0.31), (0.103, 0.14, 0.11))
        add("box", "white", (x, 0.376, 0.336), (0.1, 0.048, 0.106), detail="medium")
    a.joints = {"neck": (0, 0, 0.655)}
    for shape in a.shapes:
        if shape["center"][2] > 0.66:
            shape["joint"] = "neck"
    a.anchors = {
        "seat": (0, 0, 0),
        "hand-left": (-0.192, 0.47, 0.31),
        "hand-right": (0.192, 0.47, 0.31),
        "sole-left": (-0.116, 0.442, -0.48),
        "sole-right": (0.116, 0.442, -0.48),
    }
    a.clip("look", 4, [("neck", "up", [0, 20, 0, -20, 0])])
    return a


def drone():
    a = Artwork("field-quadcopter", "22a9ac")
    add = a.add
    add("ellipsoid", "paint", (0, 0, 0.205), (0.42, 0.47, 0.184))
    add("ellipsoid", "black", (0, 0.13, 0.116), (0.14, 0.155, 0.128))
    add("cylinder", "glass", (0, 0.204, 0.12), (0.088, 0.036, 0.088), axis="north", detail="medium")
    add("box", "white", (0, 0.015, 0.294), (0.139, 0.176, 0.017), detail="medium")
    motions = []
    for x in (-0.29, 0.29):
        for y in (-0.28, 0.28):
            name = f"rotor{len(motions) + 1}"
            add("box", "steel", (x * 0.5, y, 0.205), (0.3, 0.042, 0.04))
            add("cylinder", "black", (x, y, 0.228), (0.087, 0.087, 0.097))
            add(
                "cylinder",
                "signal" if y > 0 else "white",
                (x, y, 0.279),
                (0.085, 0.085, 0.013),
                detail="near",
            )
            a.joints[name] = (x, y, 0.305)
            add("ellipsoid", "black", (x, y, 0.305), (0.422, 0.046, 0.014), joint=name)
            add("cylinder", "paint", (x, y, 0.315), (0.04, 0.04, 0.026), joint=name)
            sign = 1 if x * y > 0 else -1
            motions.append((name, "up", [sign * d for d in (0, 90, 180, 270, 360)]))
        add("box", "steel", (x * 0.54, 0, 0.205), (0.05, 0.57, 0.04))
        add("box", "steel", (x * 0.50, 0, 0.081), (0.03, 0.035, 0.162))
        add("cylinder", "black", (x * 0.5, 0, 0.012), (0.024, 0.36, 0.024), axis="north")
    a.anchors = {"camera": (0, 0.209, 0.12), "pad": (0, 0, 0)}
    a.clip("survey", 1, motions)
    return a


def tug():
    a = Artwork("quay-tug", "b33732")
    add = a.add
    add("hull", "paint", (0, 0, -0.18), (4.5, 10.4, 2.16))
    add("hull", "steel", (0, 0, 0.875), (4.66, 10.54, 0.26))
    add("hull", "white", (0, 0.1, 1.005), (4.3, 10.05, 0.08))
    add("box", "white", (0, 1, 1.76), (2.7, 3.3, 1.44))
    add("box", "paint", (0, 1.21, 2.56), (2.94, 2.8, 0.46))
    add("box", "glass", (0, 1.23, 2.96), (2.74, 2.66, 0.56))
    add("box", "white", (0, 1.21, 3.295), (3.01, 2.83, 0.15))
    add("cylinder", "steel", (0, 1.2, 3.97), (0.09, 0.09, 1.24))
    add("box", "steel", (0, 1.2, 4.15), (1.15, 0.053, 0.06), detail="medium")
    add("cylinder", "signal", (0, 1.2, 4.65), (0.14, 0.14, 0.18))
    add("cylinder", "steel", (0, -1.95, 1.275), (0.10, 0.10, 0.46))
    add("box", "black", (0, -1.95, 1.495), (0.48, 0.39, 0.06))
    add("box", "steel", (0, -1.48, 1.835), (0.65, 0.04, 0.04))
    for x in (-0.27, 0.27):
        add("box", "steel", (x, -1.48, 1.44), (0.04, 0.04, 0.79))
    for side in (-1, 1):
        add("cylinder", "steel", (side * 0.86, -0.985, 2.04), (0.52, 0.52, 2.03))
        add("cylinder", "signal", (side * 0.86, -0.985, 2.855), (0.53, 0.53, 0.19), detail="medium")
        for y in (-3, -1.8, -0.6, 0.6, 1.8, 3):
            add(
                "cylinder", "black", (side * 2.21, y, 0.698), (0.35, 0.81, 0.81), axis="east", detail="medium"
            )
            add(
                "cylinder", "steel", (side * 2.39, y, 0.698), (0.04, 0.358, 0.358), axis="east", detail="near"
            )
        for y in (0.2, 1.2, 2.2):
            add("box", "white", (side * 1.379, y, 2.96), (0.037, 0.065, 0.56), detail="near")
    a.joints = {"screw": (0, -4.69, -0.57)}
    add("cylinder", "steel", (0, -4.32, -0.57), (0.2, 1, 0.2), axis="north", joint="screw")
    for size in ((0.16, 0.1, 1.12), (1.12, 0.1, 0.16)):
        add("box", "signal", (0, -4.69, -0.57), size, joint="screw")
    a.anchors = {
        "waterline": (0, 0, 0),
        "deck": (0, -2.6, 1.045),
        "seat": (0, -1.95, 1.525),
        "handle": (0, -1.48, 1.835),
    }
    a.clip("underway", 2, [("screw", "north", [0, 90, 180, 270, 360])])
    return a


class Fragment:
    def __init__(self, domain, exercise, area):
        self.path = LIBRARY / domain
        self.identity = dict(
            **ORIGIN,
            package=f"{exercise}-ART",
            revision=REV,
            exercise=exercise,
            scene_id=f"{area}-01",
            area=area,
            domain=domain,
        )
        self.files = {}
        self.catalogue = []
        self.actors = []
        self.tracks = []
        self.families = {}
        self.owner = "3D artist" if domain == "land" else "Animation lead"

    def write(self, path, data):
        if not isinstance(data, bytes):
            data = (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode()
        dst = self.path / path
        dst.parent.mkdir(exist_ok=True, parents=True)
        dst.write_bytes(data)
        self.files[path] = dict(sha256=sha256(data).hexdigest(), bytes=len(data))
        return path

    def model(self, art, family, category, variant, caption):
        src = art.source()
        key = src.model_key
        source = self.write(f"source/{key}.json", src.model_dump(mode="json"))
        levels = {}
        for level in LEVELS:
            raw, stats = emit(src, level)
            path = self.write(f"models/{key}-{level}.glb", raw)
            levels[level] = dict(path=path, **self.files[path], **stats)
        box = bounds(src)
        size = dimensions(box)
        target = tuple(round((a + b) / 2, 5) for a, b in zip(*box))
        offset = (1.0, 1.60, 0.57) if category == "people" else (1.03, -1.48, 0.73)
        camera = tuple(round(d + max(size) * r, 5) for d, r in zip(target, offset))
        model = dict(
            **ORIGIN,
            model_key=key,
            revision=REV,
            family=family,
            category=category,
            owner=self.owner,
            source=source,
            provenance="Original procedural geometry and woven surface from tools/assets_build.py",
            usage_rights="original-local-trial",
            approval="pending",
            variant=variant,
            damage_variants={},
            units="metres",
            axes=AXES,
            dimensions=size,
            pivot=[0, 0, 0],
            bounds=box,
            anchors=src.anchors,
            rig=src.joints,
            clips={k: c.seconds for k, c in src.clips.items()},
            poster=dict(caption=caption, camera=camera, target=target, seconds=0),
            fallback_label=caption,
            levels=levels,
            proxy_only=False,
        )
        self.catalogue.append(self.write(f"catalogue/{key}.json", model))
        self.families[key] = model

    def actor(
        self, key, model, role, basis, source, at, clip, caption, *, parent=None, end=None, projected=None
    ):
        pose = dict(enu=at, heading=0)
        attachment = "seat" if parent else None
        refs = {basis: source}
        if projected:
            refs["projected"] = projected
        kinds = {"recorded": "report", "projected": "activity", "scripted": "cue"}
        bindings = {mode: dict(kind=kinds[mode], source_ref=ref) for mode, ref in refs.items()}
        actor = dict(
            **self.identity,
            actor_key=key,
            model_key=model,
            model_revision=REV,
            exercise_ref=key,
            role=role,
            basis=basis,
            bindings=bindings,
            pose=pose,
            parent=parent,
            attachment=attachment,
            state="ready",
            test_id={"land": "DR-15.T1", "air": "DR-16.T1", "harbour": "DR-17.T1"}[self.identity["domain"]],
            approval="pending",
        )
        self.actors.append(actor)
        for mode, ref in refs.items():
            finish = dict(enu=end or at, heading=0)

            def state(t, seconds, name, animation, text, start, last):
                return dict(
                    at=t,
                    duration=seconds,
                    clip=animation,
                    pose=name,
                    visible=True,
                    parent=parent,
                    attachment=attachment,
                    caption=text,
                    still=f"{key} · {text}",
                    start=start,
                    end=last,
                    variant=self.families[model]["variant"],
                )

            if mode == "projected":
                text = "Generator service during the saved activity"
            else:
                text = caption
            states = [
                state(0, 8, "ready", clip, text, pose, finish),
                state(8, 4, "held", None, "Hold at the last position", finish, finish),
            ]
            self.tracks.append(
                dict(**ORIGIN, actor_key=key, revision=REV, basis=mode, source_ref=ref, states=states)
            )

    def save(self):
        scene = self.write(
            "scene.json",
            dict(
                **self.identity,
                banners=BANNERS,
                grid="local ENU metres",
                environment="Local daylight calibration with fixed shadows",
                overview=f"{self.identity['area']} · labelled trial markers",
                actors=self.actors,
                tracks=self.tracks,
            ),
        )
        self.write(
            "manifest.json",
            dict(
                **self.identity,
                format_version="aimi-assets-1",
                files=self.files,
                catalogue=self.catalogue,
                scene=scene,
            ),
        )
        validate_package(self.path)


def build():
    yard = Fragment("land", "EX-YARD-01", "glass-yard")
    yard.model(
        generator(), "portable-generator", "equipment", "amber", "Amber generator with a folding service seat"
    )
    yard.model(
        person("yard-mechanic", "197877"),
        "mechanic",
        "people",
        "teal",
        "Mechanic seated with both hands on the rail",
    )
    yard.actor(
        "GY-GEN-01",
        "yard-generator",
        "Portable generator 1",
        "recorded",
        "GY-OBS-01",
        (3, 2, 0),
        "cooling",
        "Cooling fan at the reported position",
        projected="SERVICE-GEN-01",
    )
    yard.actor(
        "GY-GEN-02",
        "yard-generator",
        "Portable generator 2",
        "scripted",
        "GY-CUE-02",
        (6, 2, 0),
        "cooling",
        "Second generator at the service station",
    )
    yard.actor(
        "GY-MEC-01",
        "yard-mechanic",
        "Mechanic",
        "scripted",
        "GY-CUE-03",
        (0, 0, 0),
        "look",
        "The mechanic checks the panel",
        parent="GY-GEN-02",
    )
    yard.save()
    air = Fragment("air", "EX-AIR-01", "cloud-field")
    air.model(drone(), "quadcopter", "aircraft", "teal", "Four-rotor training model with a camera pod")
    air.actor(
        "CF-QUAD-01",
        "field-quadcopter",
        "Survey model",
        "scripted",
        "CF-CUE-01",
        (1, 3, 0),
        "survey",
        "Prepared ascent over the pad",
        end=(1, 3, 4),
    )
    air.save()
    port = Fragment("harbour", "EX-PORT-01", "blue-quay")
    port.model(tug(), "tug", "vessels", "red", "Tug at its marked waterline")
    port.model(
        person("quay-deckhand", "ec641e"),
        "deck-crew",
        "people",
        "orange",
        "Deck crew seated aft in an orange jacket",
    )
    port.actor(
        "BQ-TUG-01",
        "quay-tug",
        "Tug",
        "scripted",
        "BQ-CUE-01",
        (5, 7, 0),
        "underway",
        "Tug moving along the quay",
        end=(5, 17, 0),
    )
    port.actor(
        "BQ-DECK-01",
        "quay-deckhand",
        "Deck crew",
        "scripted",
        "BQ-CUE-02",
        (0, 0, 0),
        "look",
        "Crew member follows the moving deck",
        parent="BQ-TUG-01",
    )
    port.save()


if __name__ == "__main__":
    build()
