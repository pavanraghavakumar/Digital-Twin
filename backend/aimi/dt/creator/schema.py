"""Plain, editable exercise intent. Coordinates, package links and permissions are never model input."""

import re
from typing import Annotated, Literal
from unicodedata import category, normalize

from pydantic import BeforeValidator, Field, field_validator

from aimi.core.http import Strict

_UNSUPPORTED = re.compile(
    r"(?i)(?:[<>\\]|//|\b(?:file|data|javascript|https?|mailto|ftp):|www\.|"
    r"\b(?:asterix|stanag|ads-b|nmea|mqtt|mil-std|telemetry|live sensors?|hardware feed)\b)"
)


def _plain(value):
    if not isinstance(value, str):
        raise ValueError("Provide plain text.")
    value = normalize("NFC", value).strip()
    if (
        not value
        or _UNSUPPORTED.search(value)
        or any(category(ch) in {"Cc", "Cs", "Cf"} and ch not in "\n\r\t" for ch in value)
    ):
        raise ValueError("Use plain synthetic exercise text without links, markup or equipment feeds.")
    return " ".join(value.split())


def _text(limit):
    return Annotated[str, BeforeValidator(_plain), Field(min_length=1, max_length=limit)]


class Draft(Strict):
    title: _text(120)
    description: _text(1200)
    objective: _text(150)
    domain: Literal["land", "air", "maritime", "logistics", "emergency", "multi"]
    places: list[_text(60)] = Field(min_length=1, max_length=8)
    teams: int = Field(ge=1, le=15)
    vehicles: int = Field(ge=0, le=40)
    supplies: Literal["limited", "normal", "ample"]
    weather: _text(100)
    events: list[_text(140)] = Field(min_length=2, max_length=5)
    activities: list[_text(72)] = Field(min_length=3, max_length=3)
    deadline_minutes: int = Field(ge=20, le=180)
    staff_limit: int = Field(ge=2, le=20)
    delay_minutes: int = Field(ge=1, le=60)
    instructions: _text(1600)

    @field_validator("places", "activities", "events")
    @classmethod
    def distinct(cls, values):
        if len({v.casefold() for v in values}) != len(values):
            raise ValueError("Use distinct places, activities and events.")
        return values
