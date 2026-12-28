"""Plain, editable exercise intent. Coordinates, package links and permissions are never model input."""

import re
from typing import Annotated, Literal
from unicodedata import category, normalize

from pydantic import BeforeValidator, Field, field_validator, model_validator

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


_DEFENCE = re.compile(
    r"\b(?:defen[cs]e|military|armed forces|army|navy|naval|air force|airbase|garrison|"
    r"battalion|squadron|regiment|barracks|quartermaster|joint services?|service personnel)\b",
    re.I,
)
_OUT_OF_SCOPE = re.compile(
    r"\b(?:civilian\w*|non[- ]?(?:military|defen[cs]e)|commercial|municipal|public[- ](?:health|transit|transport|hospitals?|schools?)|"
    r"supermarkets?|shopping (?:centres?|centers?|malls?)|residential (?:areas?|blocks?|districts?)|"
    r"hotels?|theme parks?|airlines?|cruise ships?|bus stations?|school bus(?:es)?|"
    r"private (?:clinics?|hospitals?)|city (?:clinics?|hospitals?)|refugees?|concerts?|"
    r"touris\w*|commuters?|villag\w*|community|retail|passenger\w*|festival\w*|"
    r"real[- ]world operations?|live fire|target selection|strike plans?|weapon targeting)\b",
    re.I,
)


def defence_text(value, *, context=False):
    text = _plain(value)
    if _OUT_OF_SCOPE.search(text) or (context and not _DEFENCE.search(text)):
        raise ValueError(
            "Describe a fictional defence readiness exercise. Include the military service or training base "
            "and its support, maintenance or coordination task."
        )
    return text


class StoredBrief(Strict):
    """Read older signed packages without rewriting their content or copying them into new drafts."""

    title: _text(120)
    description: _text(1200)
    objective: _text(150)
    domain: Literal["land", "air", "maritime", "logistics", "equipment", "multi", "emergency"]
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

    @field_validator("places", "activities")
    @classmethod
    def distinct(cls, values):
        if len({v.casefold() for v in values}) != len(values):
            raise ValueError("Use distinct places, activities and events.")
        return values


class Draft(StoredBrief):
    domain: Literal["land", "air", "maritime", "logistics", "equipment", "multi"]

    @field_validator("events")
    @classmethod
    def distinct_events(cls, values):
        return cls.distinct(values)

    @model_validator(mode="after")
    def defence_training(self):
        defence_text(self.description, context=True)
        for text in (
            self.title,
            self.objective,
            self.weather,
            self.instructions,
            *self.places,
            *self.activities,
            *self.events,
        ):
            defence_text(text)
        return self
