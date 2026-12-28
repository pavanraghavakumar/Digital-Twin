"""All routes below return operational metadata. No synthetic payloads enter the journal."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse

from . import fusion, mappings, queries
from . import models as m
from .storage import MANAGE, RESOLVE, WRITE, read, write
from .stream import stream

router = APIRouter(prefix="/dt/exercises/{xid}/information", tags=["Operational information"])


def _page(limit: int = Query(50, ge=1, le=200), cursor: str | None = Query(None, max_length=2048)):
    return limit, cursor


def _filters(
    prefix: m.Code | None = None,
    business_key: m.Code | None = None,
    area: str | None = Query(None, max_length=128),
    status: m.Status | None = None,
    freshness: Literal["current", "stale", "unreported"] | None = None,
    has_conflict: bool | None = None,
):
    return dict(
        prefix=prefix,
        business_key=business_key,
        area=area,
        status=status,
        freshness=freshness,
        has_conflict=has_conflict,
    )


Page = Annotated[tuple, Depends(_page)]
Filters = Annotated[dict, Depends(_filters)]
AsOf = Annotated[int | None, Query(ge=0, le=2**63 - 1)]


@router.get("/mappings", operation_id="getPlanningMappings")
def planning_mappings(request: Request, xid: str, baseline_id: m.Code | None = None) -> m.PlanningMappings:
    return read(request, xid, lambda j: mappings.dashboard(j, baseline_id))


@router.post("/mappings", operation_id="mapAvailability")
def map_availability(request: Request, xid: str, body: m.AvailabilityMapping) -> m.MappingReceipt:
    return write(request, xid, MANAGE, mappings.TOPIC, body, lambda j: mappings.configure(j, body))


@router.get("/actors", operation_id="listInformationActors")
def list_actors(request: Request, xid: str, page: Page) -> m.ListPage[m.Actor]:
    return read(request, xid, lambda j: queries.small_page(j, fusion.actors(j), page), MANAGE)


@router.get("/sources", operation_id="listInformationSources")
def list_sources(request: Request, xid: str, page: Page) -> m.ListPage[m.Source]:
    return read(request, xid, lambda j: queries.sources(j, page))


@router.post("/sources", operation_id="registerInformationSource")
def create_source(request: Request, xid: str, body: m.SourceInput) -> m.Registered:
    return write(
        request, xid, MANAGE, "information.source.registered", body, lambda j: fusion.register(j, body)
    )


@router.patch("/sources/{sid}", operation_id="editInformationSource")
def edit_source(request: Request, xid: str, sid: str, body: m.SourceEdit) -> m.Registered:
    return write(
        request, xid, MANAGE, "information.source.updated", body, lambda j: fusion.edit(j, sid, body)
    )


@router.post("/reports", operation_id="submitInformationReports")
def report(request: Request, xid: str, body: m.BusinessBatch) -> m.Accepted:
    return write(
        request,
        xid,
        WRITE,
        "information.reports.received",
        body,
        lambda j: fusion.submit(j, body),
        guard=lambda j: fusion.writer(j, body.reports[0].source_id),
    )


@router.get("/records", operation_id="listInformationRecords")
@router.get("/snapshot", operation_id="getInformationSnapshot")
def records(request: Request, xid: str, filters: Filters, page: Page, as_of_seq: AsOf = None) -> m.Snapshot:
    return read(request, xid, lambda j: queries.snapshot(j, page, filters, as_of_seq))


@router.get("/records/{rid}/evidence", operation_id="getInformationEvidence")
def evidence(
    request: Request, xid: str, rid: str, page: Page, as_of_seq: AsOf = None
) -> m.InformationEvidence:
    return read(request, xid, lambda j: queries.history(j, page, record_id=rid, as_of_seq=as_of_seq))


@router.get("/sources/{sid}/history", operation_id="getInformationHistory")
def history(request: Request, xid: str, sid: str, page: Page, as_of_seq: AsOf = None) -> m.ListPage[m.Report]:
    return read(request, xid, lambda j: queries.history(j, page, source_id=sid, as_of_seq=as_of_seq))


@router.get("/quarantine", operation_id="listInformationQuarantine")
def quarantine(request: Request, xid: str, page: Page, as_of_seq: AsOf = None) -> m.ListPage[m.Report]:
    return read(request, xid, lambda j: queries.history(j, page, as_of_seq=as_of_seq))


@router.post("/records/{rid}/resolutions", operation_id="resolveInformationField")
def resolve(request: Request, xid: str, rid: str, body: m.Resolve) -> m.Resolved:
    return write(
        request, xid, RESOLVE, "information.field.resolved", body, lambda j: fusion.resolve(j, rid, body)
    )


router.add_api_route(
    "/stream",
    stream,
    methods=["GET"],
    operation_id="streamInformation",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}}},
)
