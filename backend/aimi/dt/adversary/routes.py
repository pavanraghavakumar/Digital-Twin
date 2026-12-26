"""Independent scoped AI-01 endpoint group, sharing the standard lease and write contracts."""

from fastapi import APIRouter, Request

from aimi.core.http import Strict

from ..access import change
from ..simulation.http import Paging, page, view, write
from . import models as m

router = APIRouter(prefix="/dt/exercises/{xid}/adversary", tags=["offline exercise model"])


@router.get("/model", operation_id="getAdversaryModel")
def model(request: Request, xid: str) -> m.AdversaryCatalogue:
    from .service import catalogue

    return view(request, xid, catalogue)


@router.get("/runs", operation_id="listAdversaryRuns")
def runs(request: Request, xid: str, paging: Paging) -> m.AdversaryPage:
    from .service import history, summary

    return view(request, xid, lambda db, g: page(request, g, history(db, g), paging, summary))


@router.post("/runs", operation_id="submitAdversaryRun", status_code=202)
def submit(request: Request, xid: str, body: m.AdversaryInput) -> m.AdversaryRun:
    from .service import create

    data = body.model_dump()
    return write(
        request, xid, "dt.adversary.submitted", data, lambda db, s, now: create(db, s, now, data), queue=True
    )


@router.get("/runs/{rid}", operation_id="getAdversaryRun")
def status(request: Request, xid: str, rid: str) -> m.AdversaryRun:
    from .service import get, summary

    return view(request, xid, lambda db, g: summary(get(db, g, rid)))


@router.get("/runs/{rid}/result", operation_id="getAdversaryResult")
def result(request: Request, xid: str, rid: str) -> m.AdversaryResult:
    from .service import result as saved

    return view(request, xid, lambda db, g: saved(db, g, rid))


@router.get("/runs/{rid}/replay", operation_id="replayAdversaryRun")
def replay(request: Request, xid: str, rid: str) -> m.AdversaryResult:
    from .service import result as saved

    return view(request, xid, lambda db, g: saved(db, g, rid))


@router.post("/runs/{rid}/repeat", operation_id="repeatAdversaryRun", status_code=202)
def repeat(request: Request, xid: str, rid: str, body: Strict | None = None) -> m.AdversaryRun:
    from .service import repeat as again

    return write(
        request, xid, "dt.adversary.repeated", {}, lambda db, s, now: again(db, s, now, rid), queue=True
    )


@router.post("/runs/{rid}/cancel", operation_id="cancelAdversaryRun")
def cancel(request: Request, xid: str, rid: str, body: m.AdversaryCancel) -> m.AdversaryRun:
    from .service import cancel as stop

    return change(
        request,
        xid,
        "dt.run.execute",
        "dt.adversary.cancelled",
        body.model_dump(),
        lambda db, s: stop(db, s, request.app.state.now(), rid, body.version),
    )
