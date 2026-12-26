"""Pair a control and a prepared event without creating operational observations."""

import json
import time
from uuid import uuid4

from fastapi import APIRouter, Request

from aimi.core.db import Conflict
from aimi.core.http import Problem
from aimi.core.http.operations import match_version

from ..batches.studies import StudySummary, studies
from ..picture.baseline import baseline
from ..picture.common import checksum, instant, iso
from ..simulation.engine import MINUTE
from ..simulation.http import Paging, view, write
from ..simulation.inputs import changes_for, freeze, one, require, templates, time_value
from ..simulation.jobs import submit
from ..simulation.models import Page
from ..simulation.routes import _run, projection
from . import models as m

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Rehearsal"])


def template(row):
    return dict(
        id=row["id"],
        code=row["code"],
        name=row["name"],
        effect_kind=row["effect_kind"],
        effect=json.loads(row["effect_json"]),
    )


@router.get("/event-templates", operation_id="listEventTemplates")
def library(request: Request, xid: str) -> m.Library:
    return view(
        request,
        xid,
        lambda db, g: dict(
            items=[
                template(row)
                for row in db.execute(
                    "SELECT * FROM dt_event_template WHERE exercise_id=? ORDER BY code", (g,)
                )
            ]
        ),
    )


def _digest(t, at, horizon, baseline_sha):
    return checksum(
        dict(
            effect=t["effect"],
            kind=t["effect_kind"],
            code=t["code"],
            at_xt=at,
            horizon_xt=horizon,
            baseline_sha256=baseline_sha,
        )
    )


def injection(db, g, key):
    row = one(
        db,
        """SELECT t.*,i.at_xt,c.baseline_id,c.horizon_xt,c.effect_sha256,b.content_sha256
        FROM dt_injection i JOIN dt_event_template t ON t.id=i.event_template_id
        LEFT JOIN dt_injection_context c ON c.injection_id=i.id AND c.exercise_id=t.exercise_id
        LEFT JOIN dt_baseline b ON b.id=c.baseline_id AND b.exercise_id=t.exercise_id
        WHERE i.id=? AND t.exercise_id=?""",
        key,
        g,
    )
    if not row["baseline_id"]:
        raise Problem(
            409, "INJECTION_UNBOUND", "Select a prepared event with a verified baseline and horizon."
        )
    t = template(row)
    if _digest(t, row["at_xt"], row["horizon_xt"], row["content_sha256"]) != row["effect_sha256"]:
        raise Problem(409, "INJECTION_INTEGRITY", "The stored effect does not match the sealed event.")
    return dict(
        id=key,
        event_template_id=t["id"],
        baseline_id=row["baseline_id"],
        horizon_xt=iso(row["horizon_xt"]),
        at_xt=iso(row["at_xt"]),
        effect_sha256=row["effect_sha256"],
        template=t,
    )


@router.post("/injections", operation_id="createInjection")
def inject(request: Request, xid: str, body: m.InjectionInput) -> m.InjectionDetail:
    def save(db, s, now):
        g = s.generation
        t = template(
            one(db, "SELECT * FROM dt_event_template WHERE exercise_id=? AND id=?", g, body.event_template_id)
        )
        b = baseline(db, g, body.baseline_id)
        start = instant(b["baseline_xt"])
        horizon = time_value(body.horizon_xt, "horizon_xt")
        at = time_value(body.at_xt, "at_xt")
        require(
            horizon > start and (horizon - start) % MINUTE == 0,
            "horizon_xt",
            "Choose a whole-minute horizon after baseline.",
        )
        effect = t["effect"]
        require(
            isinstance(effect, dict) and (t["effect_kind"] == "delay_activity" or "duration_min" in effect),
            "event_template_id",
            "Select a defined delay or temporary shortage.",
        )
        changes_for(
            db,
            g,
            None,
            None,
            [dict(effect, kind=t["effect_kind"], at_xt=at)],
            templates(db, g),
            {v["exercise_ref"] for v in b["records"]},
            start,
            horizon,
        )
        key = str(uuid4())
        db.execute("INSERT INTO dt_injection VALUES(?,?,?,?,?)", (key, t["id"], at, s.actor, now))
        db.execute(
            "INSERT INTO dt_injection_context VALUES(?,?,?,?,?)",
            (key, g, body.baseline_id, horizon, _digest(t, at, horizon, b["content_sha256"])),
        )
        return injection(db, g, key)

    return write(request, xid, "dt.injection.created", body.model_dump(), save)


def _staff_blockers(run, item, milestones):
    if item["start_xt"] is not None:
        return [v for v, a in milestones.items() if a["end_xt"] == item["start_xt"]]
    # No release was observed before the horizon. Follow a delayed holder
    # only if its release would have made enough people available. A task
    # larger than the whole team is blocked independently of the handover.
    capacity = run["resources"]["max_concurrent_staff"]
    if not capacity or item["staff"] > capacity:
        return []
    held = {key: a for key, a in milestones.items() if a["status"] == "incomplete"}
    free = capacity - sum(a["staff"] for a in held.values())
    return [
        key
        for key, a in held.items()
        if free < item["staff"] <= free + a["staff"]
        and a["planned_end_xt"] is not None
        and a["planned_end_xt"] < run["horizon_xt"]
    ]


def trace(run, plan, event):
    if run["status"] != "succeeded":
        return []
    milestones = {a["activity_code"]: a for a in run["activities"]}
    predecessors = {a["code"]: a["predecessors"] for a in plan}
    result = []
    for code, row in milestones.items():
        if not row["delay_cause"]:
            continue
        path = []
        current = code
        linked = False
        while current and current not in path:
            path.append(current)
            item = milestones[current]
            cause = item["delay_cause"] or ""
            direct = item["delay_event_id"] == event["id"]
            if direct:
                linked = True
                path.append(event["id"])
                break
            if cause == "staff":
                path.append("staff")
                candidates = _staff_blockers(run, item, milestones)
            else:
                candidates = predecessors.get(current, [])
            delayed = [p for p in candidates if p not in path and milestones[p]["delay_cause"]]
            current = max(delayed, key=lambda k: (milestones[k]["end_xt"] or "", k), default=None)
        end = row["end_xt"]
        result.append(
            dict(
                activity_code=code,
                path=path,
                cause=row["delay_cause"],
                start_xt=row["start_xt"],
                end_xt=end,
                planned_end_xt=row["planned_end_xt"],
                delay_min=(instant(end) - instant(row["planned_end_xt"])) / MINUTE if end else None,
                injection_id=event["id"] if linked else None,
            )
        )
    return result


def delta(left, right):
    if left is None or any(r["status"] != "succeeded" for r in (left, right)):
        return None
    complete = left["completion_xt"] and right["completion_xt"]
    return dict(
        finish_delta_min=(instant(left["completion_xt"]) - instant(right["completion_xt"])) / MINUTE
        if complete
        else None,
        staff_delta_min=left["staff_min"] - right["staff_min"],
        attainment_changed=left["objective_met"] != right["objective_met"],
    )


def _history(db, g, key):
    chain = []
    while key:
        chain.append(key)
        key = one(db, "SELECT retry_of_run_id FROM dt_run WHERE id=? AND exercise_id=?", key, g)[0]
    return chain[::-1]


def outcome(db, g, key):
    item = one(db, "SELECT * FROM dt_rehearsal WHERE id=? AND exercise_id=?", key, g)
    event = injection(db, g, item["injection_id"])
    records = {
        label: _run(db, g, item[field])
        for label, field in (
            ("control", "original_run_id"),
            ("affected", "event_run_id"),
            ("revised", "revised_run_id"),
        )
        if item[field]
    }
    projections = {k: projection(db, g, r) for k, r in records.items()}
    control, affected = projections["control"], projections["affected"]
    revised = projections.get("revised")
    excluded = {"changes", "injection_id", "injection_xt"}

    def common(r):
        return {k: v for k, v in r["conditions"].items() if k not in excluded}

    comparable = (
        all(common(v) == common(control) for v in projections.values())
        and all(records[k]["injection_id"] == (None if k == "control" else event["id"]) for k in records)
        and control["option_version_id"] == affected["option_version_id"]
        and (revised is None or revised["conditions"] == affected["conditions"])
    )
    statuses = {r["status"] for r in records.values()}
    status = (
        "mismatched"
        if not comparable
        else "failed"
        if "failed" in statuses
        else ("pending" if statuses != {"succeeded"} else "complete")
    )
    contrast = delta(affected, control) if comparable else None

    def times(r):
        return [(a["activity_code"], a["start_xt"], a["end_xt"], a["status"]) for a in r["activities"]]

    impact = (
        "unavailable" if not contrast else "no_effect" if times(affected) == times(control) else "changed"
    )

    def path(label):
        if label not in records or not comparable:
            return []
        return trace(projections[label], json.loads(records[label]["inputs_json"])["plan"], event)

    return dict(
        id=key,
        version=item["version"],
        injection=event,
        control=control,
        affected=affected,
        revised=revised,
        comparable=comparable,
        status=status,
        event_effect=impact,
        trace=path("affected"),
        revised_trace=path("revised"),
        affected_minus_control=contrast,
        revised_minus_affected=delta(revised, affected) if comparable else None,
        attempts={k: _history(db, g, r["id"]) for k, r in records.items()},
    )


@router.get("/rehearsals/{id}", operation_id="getRehearsal")
def get_rehearsal(request: Request, xid: str, id: str) -> m.Rehearsal:
    return view(request, xid, lambda db, g: outcome(db, g, id))


@router.post("/rehearsals", operation_id="createRehearsal", status_code=202)
def rehearse(request: Request, xid: str, body: m.RequestRehearsal) -> m.Rehearsal:
    payload = body.model_dump()
    started = time.monotonic_ns()

    def save(db, s, now):
        g = s.generation
        event = injection(db, g, body.injection_id)
        require(
            event["baseline_id"] == body.baseline_id
            and instant(event["horizon_xt"]) == time_value(body.horizon_xt, "horizon_xt"),
            "injection_id",
            "Use the same baseline and horizon as the prepared event.",
        )
        # The control has no injection. Preserve its origin in the sealed
        # input so that retries and arbitrarily deep repeats remain studies.
        # Keep this outside conditions: both arms share a common scenario.
        keys = []
        for event_id in (None, event["id"]):
            data = freeze(db, g, dict(payload, injection_id=event_id))
            data["study_only"] = True
            keys.append(submit(db, g, s.actor, now, data, started))
        key = str(uuid4())
        db.execute(
            """INSERT INTO dt_rehearsal(id,exercise_id,injection_id,original_run_id,event_run_id,
                created_by,created_at) VALUES(?,?,?,?,?,?,?)""",
            (key, g, event["id"], *keys, s.actor, now),
        )
        return outcome(db, g, key)

    return write(request, xid, "dt.rehearsal.created", payload, save, queue=True)


@router.post("/rehearsals/{id}/revision", operation_id="reviseRehearsal", status_code=202)
def revise(request: Request, xid: str, id: str, body: m.Revision) -> m.Rehearsal:
    started = time.monotonic_ns()

    def save(db, s, now):
        g = s.generation
        current = outcome(db, g, id)
        match_version(request.headers.get("If-Match"), current["version"])
        if current["revised"] or not current["comparable"] or current["status"] != "complete":
            raise Conflict("REHEARSAL_CHANGED", s.correlation_id)
        source = current["affected"]
        require(
            source["option_version_id"] != body.option_version_id,
            "option_version_id",
            "Select a different saved version.",
        )
        data = freeze(
            db,
            g,
            dict(
                option_version_id=body.option_version_id,
                baseline_id=source["baseline_id"],
                objective_id=source["objective_id"],
                horizon_xt=source["horizon_xt"],
                deadline_xt=source["deadline_xt"],
                injection_id=current["injection"]["id"],
                **source["resources"],
            ),
        )
        data["study_only"] = True
        key = submit(db, g, s.actor, now, data, started)
        db.execute(
            "UPDATE dt_rehearsal SET version=version+1,revised_run_id=? WHERE id=? AND exercise_id=?",
            (key, id, g),
        )
        saved = outcome(db, g, id)
        if not saved["comparable"]:
            raise Conflict("REHEARSAL_CHANGED", s.correlation_id)
        return saved

    return write(request, xid, "dt.rehearsal.revised", body.model_dump(), save, queue=True)


@router.get("/rehearsals", operation_id="listRehearsals")
def list_rehearsals(request: Request, xid: str, paging: Paging) -> Page[StudySummary]:
    return studies(request, xid, paging, "rehearsals")
