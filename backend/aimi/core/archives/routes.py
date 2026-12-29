"""The archive administration surface. Only safe metadata crosses the API."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field, field_serializer

from aimi.core.http import (
    Page,
    Principal,
    Problem,
    Strict,
    Synthetic,
    check_page_query,
    principal,
    require_archive,
)
from aimi.core.http.operations import utc_iso
from aimi.core.recovery.activation import preview, restore

from .files import ArchiveError, InsufficientStorage
from .service import ArchiveStore

router = APIRouter(prefix="/admin/archives", tags=["archives"])


class CaptureRequest(Strict):
    scope_id: str | None = Field(default=None, min_length=1, max_length=128)


class RestoreRequest(Strict):
    confirm: bool = False
    operation_id: str | None = Field(default=None, max_length=36)
    expected_generations: dict[str, str] | None = None


class Snapshot(Synthetic):
    id: str
    scope_id: str | None
    created_at: int
    verified_at: int
    generations: dict[str, str]
    build: str
    schema_revision: str
    file_count: int

    @field_serializer("created_at", "verified_at")
    def timestamp(self, value: int) -> str:
        return utc_iso(value)


class Preview(Snapshot):
    confirmed: Literal[False]
    current_generations: dict[str, str]
    required_bytes: int
    verified: Literal[True]


class Activation(Synthetic):
    confirmed: Literal[True]
    operation_id: str
    id: str
    actor: str
    previous: dict[str, str]
    generations: dict[str, str]
    rollback_id: str
    reload: Literal[True]


def _store(request: Request, person: Annotated[Principal, Depends(require_archive)]):
    def check(db):
        if principal(db, request, "core.archive.manage") != person:
            raise Problem(403, "PERMISSION_DENIED", "Authorization changed.")

    try:
        yield ArchiveStore(
            request.app.state.db_path,
            person.user_id,
            reauthorize=check,
            correlation_id=getattr(request.state, "correlation_id", None),
        )
    except InsufficientStorage as exc:
        raise Problem(
            exc.status, exc.code, str(exc), errors=[{"field": "Storage", "message": str(exc)}]
        ) from exc
    except ArchiveError as exc:
        raise Problem(exc.status, exc.code, str(exc)) from exc
    except OSError as exc:
        if exc.errno == 28:
            raise Problem(507, "INSUFFICIENT_STORAGE", "Free space for staging and rollback.") from exc
        raise Problem(503, "ARCHIVE_UNAVAILABLE", "Check archive storage and retry.") from exc


Store = Annotated[ArchiveStore, Depends(_store)]


@router.get("", response_model=Page[Snapshot], operation_id="listArchives")
def list_archives(
    request: Request, store: Store, limit: Annotated[int, Query(ge=1, le=200)] = 50, cursor: str | None = None
):
    check_page_query(request)
    return store.list(limit, cursor)


@router.post("", response_model=Snapshot, status_code=201, operation_id="createArchive")
def create_archive(payload: CaptureRequest, store: Store):
    return store.create(payload.scope_id)


@router.post("/{id}/verify", response_model=Snapshot, operation_id="verifyArchive")
def verify_archive(id: str, store: Store):
    return store.verify(id)


@router.post("/{id}/restore", response_model=Preview | Activation, operation_id="restoreArchive")
def restore_archive(id: str, payload: RestoreRequest, store: Store):
    if not payload.confirm:
        return preview(store, id)
    try:
        op = str(UUID(payload.operation_id or ""))
    except ValueError as exc:
        raise Problem(422, "VALIDATION_FAILED", "Confirm the preview with a UUID operation ID.") from exc
    if not payload.expected_generations:
        raise Problem(422, "VALIDATION_FAILED", "Confirm each current exercise generation from the preview.")
    return restore(store, id, op, payload.expected_generations)
