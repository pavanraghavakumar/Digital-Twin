from typing import Literal

from pydantic import Field

from aimi.core.http import Strict, Synthetic


class Fixture(Strict):
    id: str
    label: str
    basis: Literal["recorded", "projected", "assumed", "scripted"]
    staff_minutes: int | None
    version: int


class FixtureEdit(Strict):
    staff_minutes: int = Field(ge=0, le=1440)


class FixtureResult(Synthetic):
    value: Fixture
    correlation_id: str
