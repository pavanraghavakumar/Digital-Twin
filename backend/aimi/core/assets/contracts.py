"""Version one of the offline catalogue fragment. Imports never execute source code."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from .export import Key, Label, Level, Record, Vec

Digest = Annotated[str, StringConstraints(pattern="^[0-9a-f]{64}$")]
Seconds = Annotated[float, Field(ge=0, le=864000)]
Basis = Literal["scripted", "recorded", "projected", "decorative"]
Category = Literal[
    "people",
    "vehicles",
    "aircraft",
    "vessels",
    "equipment",
    "buildings",
    "facilities",
    "deck_aircraft",
    "terrain",
    "inset",
]


class Identity(Record):
    data_origin: Literal["synthetic"]
    package: Key
    revision: Key
    exercise: Key
    scene_id: Key
    area: Key
    domain: Literal["land", "air", "harbour"]


class File(Record):
    sha256: Digest
    bytes: Annotated[int, Field(gt=0, le=40 * 2**20)]


class Manifest(Identity):
    format_version: Literal["aimi-assets-1"]
    files: Annotated[dict[str, File], Field(min_length=1, max_length=2048)]
    catalogue: Annotated[list[str], Field(min_length=1, max_length=256)]
    scene: str


class LevelFile(File):
    path: str
    triangles: Annotated[int, Field(gt=0)]
    draw_calls: Annotated[int, Field(gt=0)]
    buffer_bytes: Annotated[int, Field(gt=0)]
    texture_edge: Annotated[int, Field(gt=0)]
    texture_bytes: Annotated[int, Field(gt=0)]
    materials: list[Key]
    bounds: tuple[Vec, Vec]


class Poster(Record):
    caption: Label
    camera: Vec
    target: Vec
    seconds: Seconds


class Family(Record):
    data_origin: Literal["synthetic"]
    model_key: Key
    revision: Key
    family: Key
    category: Category
    owner: Label
    source: str
    provenance: Label
    usage_rights: Literal["original-local-trial"]
    approval: Literal["pending"]
    variant: Key
    damage_variants: dict[Key, Key]
    units: Literal["metres"]
    axes: Literal["ENU metres -> glTF (east, up, -north)"]
    dimensions: Vec
    pivot: Vec
    bounds: tuple[Vec, Vec]
    anchors: dict[Key, Vec]
    rig: dict[Key, Vec]
    clips: dict[Key, Seconds]
    poster: Poster
    fallback_label: Label
    levels: dict[Level, LevelFile]
    proxy_only: bool


class Pose(Record):
    enu: Vec
    heading: Annotated[float, Field(ge=0, lt=360)]


class Binding(Record):
    kind: Literal["cue", "report", "activity", "none"]
    source_ref: Key | None


class Actor(Identity):
    actor_key: Key
    model_key: Key
    model_revision: Key
    exercise_ref: Key | None
    role: Label
    basis: Basis
    bindings: dict[Basis, Binding]
    pose: Pose
    parent: Key | None
    attachment: Key | None
    state: Key
    test_id: Key
    approval: Literal["pending"]

    @model_validator(mode="after")
    def sources(self):
        if self.basis not in self.bindings:
            raise ValueError("Initial basis has no binding")
        for basis, binding in self.bindings.items():
            expected = {
                "scripted": "cue",
                "recorded": "report",
                "projected": "activity",
                "decorative": "none",
            }[basis]
            if binding.kind != expected or (binding.source_ref is None) != (basis == "decorative"):
                raise ValueError(f"Invalid {basis} source binding")
        if "decorative" in self.bindings:
            if self.exercise_ref is not None or len(self.bindings) != 1:
                raise ValueError("Decorative items cannot bind to exercise records")
        elif self.exercise_ref is None:
            raise ValueError("Missing exercise reference")
        return self


class State(Record):
    at: Seconds
    duration: Annotated[float, Field(gt=0, le=864000)]
    clip: Key | None
    pose: Key
    visible: bool
    parent: Key | None
    attachment: Key | None
    caption: Label
    still: Label
    start: Pose
    end: Pose
    variant: Key


class Track(Record):
    data_origin: Literal["synthetic"]
    actor_key: Key
    revision: Key
    basis: Basis
    source_ref: Key | None
    states: Annotated[list[State], Field(min_length=1, max_length=1024)]


class Scene(Identity):
    banners: tuple[Label, Label]
    grid: Literal["local ENU metres"]
    environment: Label
    overview: Label
    actors: Annotated[list[Actor], Field(min_length=1, max_length=1024)]
    tracks: Annotated[list[Track], Field(min_length=1, max_length=4096)]


class Package(Record):
    manifest_bytes: int
    manifest: Manifest
    scene: Scene
    families: dict[Key, Family]
