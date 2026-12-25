"""Public exercise-picture services used by import, feed and the application router."""

from typing import TYPE_CHECKING

from .common import clock_now, decision_availability, freshness, next_transition
from .ingest import ingest, validate_report
from .projection import check_projections
from .records import freshness_summary, get_records

if TYPE_CHECKING:
    from ..picture_import import install, scenario
    from ..picture_routes import router


def __getattr__(name):
    """Load HTTP and package adapters only on demand, independent of import order."""
    if name == "router":
        from ..picture_routes import router

        return router
    if name in ("install", "scenario"):
        from .. import picture_import

        return getattr(picture_import, name)
    raise AttributeError(name)


__all__ = [
    "router",
    "clock_now",
    "decision_availability",
    "freshness",
    "next_transition",
    "ingest",
    "validate_report",
    "check_projections",
    "install",
    "scenario",
    "get_records",
    "freshness_summary",
]
