"""Immutable plan versions, serialised head changes and bounded suggestion publication."""

import json
from uuid import uuid4

from fastapi import APIRouter, Request

from aimi.core.db import Conflict
from aimi.core.http import Strict
from aimi.core.http.operations import match_version

from ..access import read
from ..picture.common import checksum, encoded, iso
from ..simulation import models as m
from ..simulation.http import Paging, page, view, write
from ..simulation.inputs import one, plan_steps, prepare, templates, wire_plan
from .advice import router as advice_router
from .automatic import router as automatic_router
from .search import search

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Options"])
router.include_router(advice_router)
router.include_router(automatic_router)


def _manual(reason):
    return dict(
        reason=reason,
        changes=[],
        assumptions=[],
        reference_version_id=None,
        delta_min=None,
        delta_staff_min=None,
        completion_xt=None,
        staff_min=None,
    )


def _version(db, g, r):
    saved = db.execute(
        """SELECT b.id AS baseline_id,b.content_sha256 AS baseline_sha256,
                  z.id AS generation_id,z.objective_id,
                  json_extract(z.inputs_json,'$.conditions') AS original,
                  json_extract(z.inputs_json,'$.reference_version_id') AS reference_version_id
        FROM dt_option o JOIN dt_generation z ON o.generation_id=z.id AND z.exercise_id=o.exercise_id
        JOIN dt_baseline b ON b.id=z.baseline_id AND b.exercise_id=z.exercise_id
        JOIN dt_objective j ON j.id=z.objective_id AND j.exercise_id=z.exercise_id
        WHERE o.id=? AND o.exercise_id=?""",
        (r["option_id"], g),
    ).fetchone()
    evidence = dict(saved) if saved else None
    original = json.loads(evidence.pop("original") or "{}") if evidence else {}
    inputs = None
    # Only expose validated run inputs. Frozen generation evidence also contains
    # library, scene and engine details that are not run submission parameters.
    if (
        evidence
        and original.get("baseline_id") == evidence["baseline_id"]
        and original.get("objective_id") == evidence["objective_id"]
        and original.get("horizon_xt")
    ):
        inputs = {field: original.get(field) for field in m.Conditions.model_fields}
        for field in ("deadline_xt", "horizon_xt"):
            if isinstance(inputs[field], int):
                inputs[field] = iso(inputs[field])
    return dict(
        evidence=evidence,
        generated_inputs=inputs,
        id=r["id"],
        option_id=r["option_id"],
        version_no=r["version_no"],
        plan=json.loads(r["plan_json"]) or [],
        content_sha256=r["content_sha256"],
        derived_from_id=r["derived_from_id"],
        created_at=iso(r["created_at"]),
        created_by=r["created_by"],
        rationale=json.loads(r["rationale_json"])
        if r["rationale_json"]
        else _manual("Original exercise plan."),
    )


def _head(db, key):
    return one(db, "SELECT * FROM dt_option_version WHERE option_id=? ORDER BY version_no DESC LIMIT 1", key)


def _option(db, g, key):
    r = one(db, "SELECT * FROM dt_option WHERE exercise_id=? AND id=?", g, key)
    return dict(
        id=key,
        name=r["name"],
        status=r["status"],
        version=r["version"],
        generation_id=r["generation_id"],
        is_reference=bool(r["is_reference"]),
        head=_version(db, g, _head(db, key)),
    )


def _append(db, s, now, key, plan, rationale, prior=None):
    vid = str(uuid4())
    db.execute(
        """INSERT INTO dt_option_version(id,option_id,version_no,plan_json,rationale_json,content_sha256,
        derived_from_id,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            vid,
            key,
            prior["version_no"] + 1 if prior else 1,
            encoded(plan),
            encoded(rationale),
            checksum(plan),
            prior["id"] if prior else None,
            s.actor,
            now,
        ),
    )
    return _option(db, s.generation, key)


def _new(db, s, now, name, plan, rationale, generated=None):
    key = str(uuid4())
    db.execute(
        "INSERT INTO dt_option(id,exercise_id,generation_id,name,created_by,created_at) VALUES(?,?,?,?,?,?)",
        (key, s.generation, generated, name, s.actor, now),
    )
    return _append(db, s, now, key, plan, rationale)


def _plan(db, g, raw):
    refs = {
        r[0]
        for r in db.execute("SELECT exercise_ref FROM dt_entity WHERE exercise_id=? AND in_scope=1", (g,))
    }
    return wire_plan(plan_steps(raw, templates(db, g), refs))


def _editable(db, s, oid, request):
    current = _option(db, s.generation, oid)
    match_version(request.headers.get("If-Match"), current["version"])
    if current["status"] == "dismissed":
        raise Conflict("OPTION_DISMISSED", s.correlation_id)
    return current


@router.get("/options", operation_id="listOptions")
def list_options(request: Request, xid: str, paging: Paging) -> m.Page[m.Option]:
    def lookup(db, g):
        return page(
            request,
            g,
            db.execute("SELECT id FROM dt_option WHERE exercise_id=? ORDER BY rowid", (g,)),
            paging,
            lambda row: _option(db, g, row[0]),
        )

    return view(request, xid, lookup)


@router.get("/options/{oid}", operation_id="getOption")
def get_option(request: Request, xid: str, oid: str) -> m.OptionDetail:
    return view(request, xid, lambda db, g: _option(db, g, oid))


@router.get("/options/{oid}/versions", operation_id="listOptionVersions")
def versions(request: Request, xid: str, oid: str, paging: Paging) -> m.Page[m.OptionVersion]:
    def lookup(db, g):
        _option(db, g, oid)
        rows = db.execute(
            "SELECT * FROM dt_option_version WHERE option_id=? ORDER BY version_no DESC", (oid,)
        )
        return page(request, g, rows, paging, lambda row: _version(db, g, row))

    return view(request, xid, lookup)


@router.get("/options/{oid}/versions/{vid}", operation_id="getOptionVersion")
def version(request: Request, xid: str, oid: str, vid: str) -> m.VersionDetail:
    return view(
        request,
        xid,
        lambda db, g: _version(
            db,
            g,
            one(
                db,
                """SELECT v.* FROM dt_option_version v
        JOIN dt_option o ON o.id=v.option_id WHERE o.exercise_id=? AND o.id=? AND v.id=?""",
                g,
                oid,
                vid,
            ),
        ),
    )


@router.post("/options", operation_id="createOption")
def create(request: Request, xid: str, body: m.NewPlan) -> m.OptionDetail:
    data = body.model_dump()
    return write(
        request,
        xid,
        "dt.option.created",
        data,
        lambda db, s, now: _new(
            db, s, now, body.name, _plan(db, s.generation, data["plan"]), _manual(body.reason)
        ),
    )


@router.post("/options/{oid}/versions", operation_id="createOptionVersion")
def amend(request: Request, xid: str, oid: str, body: m.Amendment) -> m.OptionDetail:
    data = body.model_dump()

    def save(db, s, now):
        current = _editable(db, s, oid, request)
        plan = _plan(db, s.generation, data["plan"])
        db.execute("UPDATE dt_option SET version=version+1 WHERE id=?", (oid,))
        return _append(db, s, now, oid, plan, _manual(body.reason), current["head"])

    return write(request, xid, "dt.option.amended", data, save)


@router.post("/options/{oid}/dismiss", operation_id="dismissOption")
def dismiss(request: Request, xid: str, oid: str, body: Strict | None = None) -> m.OptionDetail:
    def save(db, s, now):
        _editable(db, s, oid, request)
        db.execute(
            "UPDATE dt_option SET status='dismissed',is_reference=0,version=version+1 WHERE id=?", (oid,)
        )
        return _option(db, s.generation, oid)

    return write(request, xid, "dt.option.dismissed", {}, save)


@router.post("/options/{oid}/set-reference", operation_id="setReference")
def reference(request: Request, xid: str, oid: str, body: Strict | None = None) -> m.OptionDetail:
    def save(db, s, now):
        _editable(db, s, oid, request)
        db.execute(
            "UPDATE dt_option SET is_reference=0,version=version+1 WHERE exercise_id=? AND is_reference=1 AND id!=?",
            (s.generation, oid),
        )
        db.execute("UPDATE dt_option SET is_reference=1,version=version+1 WHERE id=?", (oid,))
        return _option(db, s.generation, oid)

    return write(request, xid, "dt.option.reference", {}, save)


def _reference(db, g):
    return db.execute(
        """SELECT v.*,o.name FROM dt_option o JOIN dt_option_version v ON v.option_id=o.id
        WHERE o.exercise_id=? AND o.is_reference=1 ORDER BY version_no DESC LIMIT 1""",
        (g,),
    ).fetchone()


@router.post("/option-generations", operation_id="generateOptions")
def generate(request: Request, xid: str, body: m.Conditions) -> m.Generation:
    parameters = body.model_dump()

    def load(db, s):
        g = s.generation
        data, library = prepare(db, g, parameters)
        ref = _reference(db, g)
        current = (
            None
            if ref is None
            else dict(
                id=ref["id"],
                name=ref["name"],
                plan=plan_steps(json.loads(ref["plan_json"]), library, data["availability"]),
            )
        )
        return dict(data=data, library=library, current=current)

    frozen = read(request, xid, load, "dt.option.edit")
    output = search(frozen["data"], frozen["library"], frozen["current"])

    def save(db, s, now):
        ref = _reference(db, s.generation)
        current = frozen["current"]
        if s.generation != frozen["generation"] or (ref["id"] if ref else None) != (
            current["id"] if current else None
        ):
            raise Conflict("REFERENCE_CHANGED", s.correlation_id)
        key = str(uuid4())
        inputs = dict(
            conditions=frozen["data"]["conditions"],
            activity_templates=frozen["library"],
            reference_version_id=current["id"] if current else None,
            tested_count=output["tested_count"],
        )
        db.execute(
            """INSERT INTO dt_generation(id,exercise_id,baseline_id,objective_id,inputs_json,result,
            search_exhaustive,shortfall_json,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)""",
            (
                key,
                s.generation,
                body.baseline_id,
                body.objective_id,
                encoded(inputs),
                output["result"],
                output["search_exhaustive"],
                encoded(output["shortfall"]) if output["shortfall"] else None,
                s.actor,
                now,
            ),
        )
        options = []
        for i, item in enumerate(output["options"]):
            name = ("Fast", "Lean")[i] if len(output["options"]) == 2 else f"Alternative {i + 1}"
            options.append(_new(db, s, now, name, item["plan"], item["rationale"], key))
        return dict(output, id=key, options=options)

    return write(request, xid, "dt.option.generated", parameters, save)
