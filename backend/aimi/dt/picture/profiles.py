"""Offline authored profiles for fictional examples, normalised into existing report receipts."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints, ValidationError

from aimi.core.http import Strict

from .common import encoded

Code = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_.:-]+$")]
Distance = Annotated[float, Field(ge=-1_000_000, le=1_000_000, allow_inf_nan=False)]
Pair = Annotated[list[Distance], Field(min_length=2, max_length=2)]
Family = Literal["radar", "drone", "satellite", "ground_sensor", "staff", "communications_status"]
Layer = Literal["land", "air", "sea", "imagery", "coverage", "communications"]
# Ordinary reports use <source>/<external>; checking both disjoint keys prevents
# legacy summaries from being interpreted as profile metadata.
PREFIX = "fictional-profile@1:"
TAG = "AIMI/FICTIONAL/1 "


class ProfileMetadata(Strict):
    profile: Literal["track", "image_annotation", "status"]
    profile_version: Literal[1]
    family: Family
    layer: Layer
    quality: int = Field(ge=1, le=100)
    area: Code
    unit: Literal["m", "code", "text"]
    coverage_m: list[Pair] | None = Field(default=None, min_length=3, max_length=16)
    point_m: list[Distance] | None = Field(default=None, min_length=3, max_length=3)


class AuthoredProfile(ProfileMetadata):
    data_origin: Literal["synthetic"]
    source: Code
    external_ref: Code
    shared_ref: Code
    observed_xt: str
    received_xt: str
    availability: Literal["known_available", "known_limited", "known_unavailable", "unknown"] | None = None
    annotation: str | None = Field(default=None, min_length=1, max_length=300)


def normalise(db, generation, row):
    if type(row.get("profile_version")) is not int or row.get("profile_version") != 1:
        raise ValueError("profile_version: expected integer 1 for a fictional profile.")
    try:
        p = AuthoredProfile.model_validate(row)
    except ValidationError as exc:
        failed = exc.errors()[0]
        key = ".".join(
            str(k) for k in failed["loc"] if k in AuthoredProfile.model_fields or isinstance(k, int)
        )
        raise ValueError(f"{key or 'profile'}: unsupported or missing synthetic profile field.") from None
    source = db.execute(
        "SELECT source_type_code FROM dt_source WHERE exercise_id=? AND code=?", (generation, p.source)
    ).fetchone()
    if not source or source[0] != p.family:
        raise ValueError("source: use a registered synthetic source of this family.")
    if not db.execute(
        "SELECT id FROM dt_area WHERE exercise_id=? AND code=?", (generation, p.area)
    ).fetchone():
        raise ValueError("area: use a registered fictional area.")
    if p.profile == "track" and (p.layer not in ("land", "sea", "air") or p.point_m is None):
        raise ValueError("point_m: a track needs a land, air or sea layer and three coordinates.")
    if p.profile == "image_annotation" and (p.layer != "imagery" or not p.annotation or not p.point_m):
        raise ValueError("annotation: imagery requires a label and a local point.")
    if p.profile == "status" and (p.point_m is not None or not (p.annotation or p.availability)):
        raise ValueError("status: supply a business field or note without a track point.")
    if p.layer == "coverage" and not p.coverage_m:
        raise ValueError("coverage_m: supply the authored polygon in local metres.")
    unit = "m" if p.point_m or p.coverage_m else "code" if p.availability else "text"
    if p.unit != unit:
        raise ValueError(f"unit: expected {unit}.")
    entity = db.execute(
        "SELECT domain FROM dt_entity WHERE exercise_id=? AND exercise_ref=?", (generation, p.shared_ref)
    ).fetchone()
    if entity and p.profile == "track" and p.layer != {"maritime": "sea"}.get(entity[0], entity[0]):
        raise ValueError("layer: track domain differs from the registered record.")
    values = {"area": p.area}
    if p.availability:
        values["availability"] = p.availability
    if p.annotation:
        values["status_note"] = p.annotation
    result = p.model_dump(
        include={"data_origin", "source", "external_ref", "shared_ref", "observed_xt", "received_xt"}
    )
    result["summary"] = TAG + encoded(
        p.model_dump(include=set(ProfileMetadata.model_fields), exclude_none=True)
    )
    result["values"] = values
    if p.point_m and entity:
        x, y, z = p.point_m
        result["position"] = {
            "area": p.area,
            "x_m": x,
            "y_m": y,
            "z_m": z,
            "unit": "m",
            "orientation": {"yaw": 0, "pitch": 0, "roll": 0},
            "motion_state": "illustrated",
        }
    return result


def unpack(item):
    if item["source_event_key"] != PREFIX + item["source"] + "/" + item["external_ref"]:
        return None
    text = item.get("summary") or ""
    if not text.startswith(TAG):
        return None
    return ProfileMetadata.model_validate_json(text[len(TAG) :]).model_dump()
