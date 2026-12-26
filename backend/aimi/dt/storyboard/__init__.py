"""Read-only Lantern Basin chapter. Its fixtures are installed alongside the independent exercise."""

from .routes import router
from .validation import validate_lantern

__all__ = ["router", "validate_lantern", "prepare_lantern"]


def prepare_lantern(db, generation, actor, now):
    from .service import prepare

    return prepare(db, generation, actor, now)
