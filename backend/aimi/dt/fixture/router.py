from contextlib import closing
from typing import Annotated

from fastapi import APIRouter, Header, Path, Query, Request, Response

from aimi.core.db import connect
from aimi.core.http import Envelope, Page

from . import repository, service
from .schemas import Fixture, FixtureEdit, FixtureResult

router = APIRouter(prefix="/fixture", tags=["Contract probe"])
Code = Annotated[str, Path(pattern=r"^[0-9]{3}$")]


@router.get("", operation_id="listFixture")
def fixture(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: Annotated[str | None, Query(max_length=1024)] = None,
) -> Page[Fixture]:
    return service.read_page(request, limit, cursor)


@router.get("/{id}", operation_id="getFixture")
def item(request: Request, response: Response, id: Code) -> Envelope[Fixture]:
    with closing(connect(request.app.state.db_path)) as db:
        record = repository.get(db, id)
    response.headers["ETag"] = f'"{record.version}"'
    return Envelope[Fixture](value=record, basis=record.basis)


@router.patch("/{id}", operation_id="editFixture")
def edit_item(
    request: Request,
    response: Response,
    id: Code,
    body: FixtureEdit,
    idempotency_key: Annotated[str, Header(min_length=1, max_length=128)],
    if_match: Annotated[str | None, Header()] = None,
) -> FixtureResult:
    result = service.edit(request, id, body, if_match, idempotency_key)
    response.headers["ETag"] = f'"{result.value.version}"'
    response.headers["X-Correlation-ID"] = result.correlation_id
    return result
