"""Exercise-relative access, authoritative time and paging come from the picture API."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request

from ..picture.common import instant, invalid
from ..picture.models import PictureMeta, PicturePage
from ..picture_routes import Paging, _manual, _page, _read, _write
from . import models as m
from .comparison import approve, comparison, decision, decisions, save_comparison
from .executions import attempts, pin
from .review import add_note, notes, owners, review
from .timeline import snapshot, timeline, timeline_page

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Decision evidence"])


class FullComparison(m.Comparison, PictureMeta):
    pass


class FullDecision(m.Decision, PictureMeta):
    pass


class FullExecution(m.Execution, PictureMeta):
    pass


class TrainingObservationReceipt(PictureMeta):
    execution_id: str
    imported_count: int


class ReviewNote(m.Note, PictureMeta):
    pass


class DecisionReview(m.Review, PictureMeta):
    pass


class HistoricalPicture(m.Snapshot, PictureMeta):
    pass


def _at(value, now):
    if value is None:
        return now
    try:
        when = instant(value)
    except ValueError as error:
        raise invalid("at", str(error)) from None
    if when > now:
        raise invalid("at", "Choose an instant no later than the exercise clock.")
    return when


@router.get("/comparisons", operation_id="listComparisons")
def comparisons(request: Request, xid: str, paging: Paging) -> PicturePage[m.Comparison]:
    def items(db, g, _at):
        ids = [
            dict(id=r[0])
            for r in db.execute("SELECT id FROM dt_comparison WHERE exercise_id=? ORDER BY rowid DESC", (g,))
        ]
        page = _page(request, db, g, ids, paging)
        page["items"] = [comparison(db, g, i["id"]) for i in page["items"]]
        return page

    return _read(request, xid, items)


@router.get("/comparisons/{id}", operation_id="getComparison")
def get_comparison(request: Request, xid: str, id: str) -> FullComparison:
    return _read(request, xid, lambda db, g, _: comparison(db, g, id))


@router.post("/comparisons", operation_id="createComparison")
def create_comparison(request: Request, xid: str, body: m.Compare) -> FullComparison:
    return _write(
        request,
        xid,
        "dt.run.execute",
        "dt.comparison.created",
        body.model_dump(),
        lambda db, s, t, n: save_comparison(db, s, body, t, n),
    )


@router.post("/decisions", operation_id="recordDecision")
def record(request: Request, xid: str, body: m.Approval) -> FullDecision:
    return _write(
        request,
        xid,
        "dt.decision.record",
        "dt.decision.recorded",
        body.model_dump(),
        lambda db, s, t, n: approve(db, s, body, t, n),
    )


@router.get("/decisions", operation_id="listDecisions")
def list_decisions(request: Request, xid: str, paging: Paging) -> PicturePage[m.Decision]:
    return _read(request, xid, lambda db, g, t: _page(request, db, g, decisions(db, g, t), paging))


@router.get("/decisions/{id}", operation_id="getDecision")
def get_decision(request: Request, xid: str, id: str) -> FullDecision:
    return _read(request, xid, lambda db, g, t: decision(db, g, id, t))


@router.get("/decisions/{id}/executions", operation_id="listExecutions")
def executions(request: Request, xid: str, id: str, paging: Paging) -> PicturePage[m.Execution]:
    return _read(request, xid, lambda db, g, t: _page(request, db, g, attempts(db, g, id, t), paging))


@router.post("/executions", operation_id="startExecution")
def start_execution(request: Request, xid: str, body: m.Start) -> FullExecution:
    def start(db, s, t, _now):
        _manual(db, s.generation)
        pin(db, s, t, explicit=body)
        return attempts(db, s.generation, body.decision_id, t)[0]

    return _write(request, xid, "dt.feed.control", "dt.execution.started", body.model_dump(), start)


@router.post("/executions/{execution_id}/observations", operation_id="recordTrainingObservations")
def record_training_observations(
    request: Request, xid: str, execution_id: str, body: m.TrainingObservations
) -> TrainingObservationReceipt:
    """Record all fictional exercise-control receipts together for a paused, approved attempt."""
    from .observations import record

    def apply(db, scope, at, now):
        _manual(db, scope.generation)
        return record(db, scope, at, now, execution_id, body)

    return _write(request, xid, "dt.update.apply", "dt.execution.observed", body.model_dump(), apply)


@router.get("/timeline", operation_id="getTimeline")
def history(
    request: Request,
    xid: str,
    paging: Paging,
    start: Annotated[str | None, Query(alias="from")] = None,
    to: str | None = None,
    kind: Literal["report", "event", "decision", "execution", "assumption", "note", "outcome"] | None = None,
    consistency: Annotated[
        Literal["snapshot"] | None,
        Query(
            description="Keep the first page's exercise clock and receipt boundary for this session's signed cursors."
        ),
    ] = None,
) -> PicturePage[m.Entry]:
    def items(db, g, t):
        end = _at(to, t)
        first = _at(start, end) if start else None
        if consistency == "snapshot":
            return timeline_page(request, db, g, t, first, end, kind, paging)
        return _page(request, db, g, timeline(db, g, first, end, kind), paging)

    return _read(request, xid, items)


@router.get("/replay", operation_id="replayPicture")
def replay(request: Request, xid: str, at: str) -> HistoricalPicture:
    return _read(request, xid, lambda db, g, t: snapshot(db, g, _at(at, t)))


@router.get("/decisions/{id}/review", operation_id="reviewDecision")
def review_decision(
    request: Request, xid: str, id: str, execution_id: str | None = None, at: str | None = None
) -> DecisionReview:
    return _read(request, xid, lambda db, g, t: review(db, g, id, execution_id, _at(at, t)))


@router.get("/review-owners", operation_id="listReviewOwners")
def list_owners(request: Request, xid: str, paging: Paging) -> PicturePage[m.Owner]:
    return _read(request, xid, lambda db, g, t: _page(request, db, g, owners(db, g), paging))


@router.get("/review-notes", operation_id="listReviewNotes")
def list_notes(
    request: Request, xid: str, paging: Paging, decision_id: str | None = None, at: str | None = None
) -> PicturePage[m.Note]:
    return _read(
        request, xid, lambda db, g, t: _page(request, db, g, notes(db, g, _at(at, t), decision_id), paging)
    )


@router.post("/review-notes", operation_id="createReviewNote")
def create_note(request: Request, xid: str, body: m.NoteInput) -> ReviewNote:
    return _write(
        request,
        xid,
        "dt.review.write",
        "dt.review.created",
        body.model_dump(),
        lambda db, s, t, n: add_note(db, s, body, t, n),
    )
