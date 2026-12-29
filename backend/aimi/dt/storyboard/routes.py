from fastapi import APIRouter, Request

from ..access import read
from .models import LanternPair, LanternRuns, LanternStoryboard

router = APIRouter(prefix="/dt/exercises/{xid}/scenes/{id}", tags=["fictional demonstration"])


@router.get("/stories", operation_id="listLanternStories")
def stories(request: Request, xid: str, id: str) -> LanternRuns:
    from .service import catalogue

    # The open player polls this endpoint every five seconds. A successful
    # foreground storyboard or comparison read still refreshes the session.
    return read(request, xid, lambda db, s: catalogue(db, s.generation, id), renew_session=False)


@router.get("/storyboard", operation_id="getLanternStoryboard")
def storyboard(request: Request, xid: str, id: str, run_id: str) -> LanternStoryboard:
    from .service import board

    return read(request, xid, lambda db, s: board(db, s.generation, id, run_id))


@router.get("/endings", operation_id="getLanternEndings")
def endings(request: Request, xid: str, id: str, left: str, right: str) -> LanternPair:
    from .service import pair

    return read(request, xid, lambda db, s: pair(db, s.generation, id, left, right))
