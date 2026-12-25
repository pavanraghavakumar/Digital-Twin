"""Restricted, reproducible glTF 2.0 exporter for the offline artwork handover.

Only declarative source shapes and joint rotations are accepted. Import validates
the actual GLB byte-for-byte against this export, including the embedded PNG,
buffers, hierarchy, attachment nodes, material assignments and animation data.
"""

import json
import math
import struct
import zlib
from collections import defaultdict
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


Key = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
Coordinate = Annotated[float, Field(ge=-10000, le=10000)]
Vec = tuple[Coordinate, Coordinate, Coordinate]
Level = Literal["near", "medium", "far", "proxy"]
LEVELS = ("near", "medium", "far", "proxy")
AXES = "ENU metres -> glTF (east, up, -north)"
BANNERS = ("SYNTHETIC DATA · DEMONSTRATION", "SYNTHETIC DATA · FICTIONAL SCENARIO")


def viewer(point):
    east, north, up = point
    return east, up, -north


class Shape(Record):
    form: Literal["box", "cylinder", "ellipsoid", "hull"]
    center: Vec
    size: Vec
    colour: Key
    joint: Key = "root"
    axis: Literal["east", "north", "up"] = "up"
    detail: Literal["near", "medium", "far"] = "far"

    @model_validator(mode="after")
    def positive(self):
        if min(self.size) <= 0:
            raise ValueError("Every dimension must be positive")
        return self


class Motion(Record):
    joint: Key
    axis: Literal["east", "north", "up"]
    degrees: Annotated[list[Annotated[float, Field(ge=-1440, le=1440)]], Field(min_length=3, max_length=65)]

    @model_validator(mode="after")
    def loop(self):
        if self.degrees[0] != 0 or self.degrees[-1] % 360:
            raise ValueError("Clips must start and finish at the rest pose")
        if any(abs(a - b) >= 180 for a, b in zip(self.degrees, self.degrees[1:])):
            raise ValueError("Supply intermediate keys for rotations of 180 degrees or more")
        return self


class Clip(Record):
    seconds: Annotated[float, Field(gt=0, le=600)]
    motions: Annotated[list[Motion], Field(min_length=1, max_length=16)]


class Source(Record):
    data_origin: Literal["synthetic"]
    model_key: Key
    revision: Key
    axes: Literal["ENU metres -> glTF (east, up, -north)"]
    palette: dict[Key, Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{6}$")]]
    shapes: Annotated[list[Shape], Field(min_length=1, max_length=160)]
    anchors: dict[Key, Vec]
    joints: dict[Key, Vec]
    clips: dict[Key, Clip]

    @model_validator(mode="after")
    def rig(self):
        names = [*self.anchors, *self.joints, "root"]
        if len(set(names)) != len(names) or len(names) > 64 or len(self.clips) > 32:
            raise ValueError("Anchor and rig names must be distinct and bounded")
        if {s.colour for s in self.shapes} != self.palette.keys():
            raise ValueError("Material palette does not match geometry")
        if {s.joint for s in self.shapes if s.detail == "far"} != {"root", *self.joints}:
            raise ValueError("Every rigid joint needs geometry at every detail level")
        for shape in self.shapes:
            if shape.joint != "root" and shape.joint not in self.joints:
                raise ValueError("Unknown shape joint")
        for clip in self.clips.values():
            targets = {m.joint for m in clip.motions}
            if not targets <= self.joints.keys() or len(targets) != len(clip.motions):
                raise ValueError("Duplicate or unbound clip joint")
        return self


def png():
    # A shared, very subtle 4×4 woven surface. Store the deflate block verbatim.
    def chunk(tag, payload):
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload))

    raw = b"".join(b"\0" + b"".join(bytes([248 + 7 * ((x + y) % 2)]) * 3 for x in range(4)) for y in range(4))
    stream = (
        b"\x78\x01\x01"
        + struct.pack("<HH", len(raw), 65535 - len(raw))
        + raw
        + struct.pack(">I", zlib.adler32(raw))
    )
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 4, 4, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", stream)
        + chunk(b"IEND", b"")
    )


def faces(shape, resolution):
    """Return flat-shaded polygons in local east/north/up. Sizes span the full shape."""
    if shape.form == "box":
        base = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
        rings = [[(x, y, z) for x, y in base] for z in (-1, 1)]
    elif shape.form == "hull":
        base = [
            (-0.8, -1),
            (0.8, -1),
            (1, -0.7),
            (1, 0.4),
            (0.7, 0.8),
            (0, 1),
            (-0.7, 0.8),
            (-1, 0.4),
            (-1, -0.7),
        ]
        rings = [[(x * s, y * s, z) for x, y in base] for z, s in ((-1, 0.69), (0.72, 1), (1, 0.98))]
    else:
        circle = [
            (math.cos(i * math.tau / resolution), math.sin(i * math.tau / resolution))
            for i in range(resolution)
        ]
        if shape.form == "ellipsoid":
            steps = resolution // 2
            profile = [
                (math.sin(t), math.cos(t)) for t in (math.pi * (k / steps - 0.5) for k in range(steps + 1))
            ]
        else:
            profile = [(-1, 1), (1, 1)]
        rings = [[(x * s, y * s, z) for x, y in circle] for z, s in profile]

    def local(p):
        x, y, z = p
        q = {"east": (z, x, y), "north": (y, z, x), "up": (x, y, z)}[shape.axis]
        return tuple(round(c + d * v * 0.5, 7) for c, d, v in zip(shape.center, shape.size, q))

    rings = [[local(p) for p in ring] for ring in rings]
    if shape.form != "ellipsoid":
        yield rings[0][::-1]
        yield rings[-1]
    for lower, upper in zip(rings, rings[1:]):
        for i in range(len(lower)):
            yield list(dict.fromkeys((lower[i - 1], lower[i], upper[i], upper[i - 1])))


def emit(source: Source, level: Level):
    blob = bytearray()
    doc = {
        "asset": {"version": "2.0", "generator": "AIMI local articulated solids 1"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [],
        "meshes": [],
        "accessors": [],
        "bufferViews": [],
        "materials": [],
        "extras": {
            "model_key": source.model_key,
            "revision": source.revision,
            "level": level,
            "data_origin": "synthetic",
        },
    }

    def view(raw):
        blob.extend(b"\0" * (-len(blob) % 4))
        doc["bufferViews"].append({"buffer": 0, "byteLength": len(raw), "byteOffset": len(blob)})
        blob.extend(raw)
        return len(doc["bufferViews"]) - 1

    def floats(values):
        fmt = "f" * len(values[0])
        array = b"".join(struct.pack("<" + fmt, *row) for row in values)
        # Derive bounds from the rounded, encoded float32 values.
        cols = list(zip(*struct.iter_unpack("<" + fmt, array)))
        doc["accessors"].append(
            {
                "bufferView": view(array),
                "componentType": 5126,
                "count": len(values),
                "type": "SCALAR" if len(fmt) == 1 else f"VEC{len(fmt)}",
                "min": list(map(min, cols)),
                "max": list(map(max, cols)),
            }
        )
        return len(doc["accessors"]) - 1

    parts = defaultdict(lambda: ([], [], []))
    all_points = []
    pivots = {"root": (0, 0, 0), **source.joints}
    shapes = source.shapes
    if level == "proxy":
        box = bounds(source)
        shapes = [
            Shape(
                form="box",
                center=tuple((a + b) / 2 for a, b in zip(*box)),
                size=dimensions(box),
                colour=next(iter(source.palette)),
            )
        ]
        pivots = {"root": (0, 0, 0)}
    for s in shapes:
        if LEVELS.index(s.detail) < min(LEVELS.index(level), 2):
            continue
        positions, normals, uv = parts[(s.joint, s.colour)]
        for f in faces(s, {"near": 16, "medium": 12, "far": 8, "proxy": 4}[level]):
            for k in range(2, len(f)):
                tri = (f[0], f[k - 1], f[k])
                a, b, c = tri
                x, y, z = (v - u for u, v in zip(a, b))
                i, j, h = (v - u for u, v in zip(a, c))
                n = (y * h - z * j, z * i - x * h, x * j - y * i)
                length = math.hypot(*n)
                if length <= 1e-12:
                    raise ValueError("Degenerate source polygon")
                all_points.extend(tri)
                for p in tri:
                    positions.append(viewer(tuple(v - o for v, o in zip(p, pivots[s.joint]))))
                    normals.append(viewer(tuple(round(v / length, 7) for v in n)))
                uv.extend([(0.0, 0.0), (1.0, 0.0), (1.0, 1.0)])
    doc["images"] = [{"bufferView": view(png()), "mimeType": "image/png"}]
    doc["textures"] = [{"source": 0}]
    colours = list(dict.fromkeys(colour for _, colour in parts))
    for name in colours:
        rgb = bytes.fromhex(source.palette[name])
        doc["materials"].append(
            {
                "name": name,
                "pbrMetallicRoughness": {
                    "baseColorFactor": [*[round((c / 255) ** 2.2, 7) for c in rgb], 1],
                    "baseColorTexture": {"index": 0},
                    "metallicFactor": 0.1,
                    "roughnessFactor": 0.7,
                },
            }
        )
    for key, pivot in pivots.items():
        prim = []
        for (joint, colour), (pos, norm, uv) in parts.items():
            if joint == key:
                prim.append(
                    {
                        "attributes": {
                            "POSITION": floats(pos),
                            "NORMAL": floats(norm),
                            "TEXCOORD_0": floats(uv),
                        },
                        "material": colours.index(colour),
                    }
                )
        doc["nodes"].append({"name": key, "translation": viewer(pivot), "mesh": len(doc["meshes"])})
        doc["meshes"].append({"name": key, "primitives": prim})
    for key, position in source.anchors.items():
        doc["nodes"].append({"name": key, "translation": viewer(position)})
    if len(doc["nodes"]) > 1:
        doc["nodes"][0]["children"] = list(range(1, len(doc["nodes"])))
    if level != "proxy" and source.clips:
        doc["animations"] = []
        for name, clip in source.clips.items():
            animation = {"name": name, "channels": [], "samplers": []}
            for motion in clip.motions:
                axis = {"east": (1, 0, 0), "up": (0, 1, 0), "north": (0, 0, -1)}[motion.axis]
                times = [(i * clip.seconds / (len(motion.degrees) - 1),) for i in range(len(motion.degrees))]
                quats = [
                    tuple(round(v * math.sin(t), 7) for v in axis) + (round(math.cos(t), 7),)
                    for t in map(lambda d: math.radians(d) * 0.5, motion.degrees)
                ]
                animation["channels"].append(
                    {
                        "sampler": len(animation["samplers"]),
                        "target": {"node": list(pivots).index(motion.joint), "path": "rotation"},
                    }
                )
                animation["samplers"].append(
                    {"input": floats(times), "output": floats(quats), "interpolation": "LINEAR"}
                )
            doc["animations"].append(animation)
    doc["buffers"] = [{"byteLength": len(blob)}]
    raw = json.dumps(doc, separators=(",", ":"), allow_nan=False).encode()
    raw += b" " * (-len(raw) % 4)
    blob += b"\0" * (-len(blob) % 4)
    data = (
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(raw) + len(blob), len(raw), b"JSON")
        + raw
        + struct.pack("<I4s", len(blob), b"BIN\0")
        + blob
    )
    stats = {
        "triangles": len(all_points) // 3,
        "draw_calls": len(parts),
        "buffer_bytes": len(blob),
        "texture_edge": 4,
        "texture_bytes": (16 + 4 + 1) * 4,
        "materials": colours,
        "bounds": [list(map(min, zip(*all_points))), list(map(max, zip(*all_points)))],
    }
    return data, stats


def bounds(source):
    return tuple(
        tuple(round(op(s.center[i] + sign * s.size[i] / 2 for s in source.shapes), 7) for i in range(3))
        for op, sign in ((min, -1), (max, 1))
    )


def dimensions(box):
    return tuple(round(b - a, 7) for a, b in zip(*box))
