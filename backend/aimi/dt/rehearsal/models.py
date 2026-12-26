"""Projected rehearsal contracts are separate from service execution and recorded outcomes."""

from aimi.core.http import Strict

from ..simulation.models import Conditions, Meta, Name, Projection


class Template(Strict):
    id: str
    code: str
    name: str
    effect_kind: str
    effect: dict


class Library(Meta):
    items: list[Template]


class InjectionInput(Strict):
    event_template_id: Name
    baseline_id: Name
    at_xt: str
    horizon_xt: str


class Injection(Strict):
    id: str
    event_template_id: str
    baseline_id: str
    horizon_xt: str
    at_xt: str
    effect_sha256: str
    template: Template


class InjectionDetail(Injection, Meta):
    pass


class RequestRehearsal(Conditions):
    option_version_id: Name
    injection_id: Name


class Revision(Strict):
    option_version_id: Name


class Trace(Strict):
    activity_code: str
    path: list[str]
    cause: str
    start_xt: str | None
    end_xt: str | None
    planned_end_xt: str | None
    delay_min: float | None
    injection_id: str | None


class Difference(Strict):
    finish_delta_min: float | None
    staff_delta_min: int | None
    attainment_changed: bool


class Rehearsal(Meta):
    id: str
    version: int
    injection: Injection
    control: Projection
    affected: Projection
    revised: Projection | None
    comparable: bool
    status: str
    event_effect: str
    trace: list[Trace]
    revised_trace: list[Trace]
    affected_minus_control: Difference | None
    revised_minus_affected: Difference | None
    attempts: dict[str, list[str]]
