"""One ordered case set per exercise. Draws are independent of plan selection."""

import json
import math
from itertools import accumulate
from random import Random
from uuid import uuid4

from pydantic import ValidationError

from aimi.core.db import Conflict

from ..picture.common import checksum, encoded, invalid, iso
from ..simulation.inputs import one, require, templates
from .models import FixedSet

ROUNDING = "Nearest integer, halves rounded up"
VERSION = "paired-1"


def _field(row, library):
    code = row.get("code")
    if row["kind"] == "duration":
        require(code in library, "code", "Choose a registered activity for a duration change.")
        return "duration:" + code, "minutes", "min"
    require(code is None, "code", "Headcount is a common capacity, not an activity.")
    return "headcount", "people", "people"


def _valid(value, field):
    low, high = (0, 1440) if field == "minutes" else (1, 10000)
    require(
        type(value) in (int, float) and low <= value <= high,
        field,
        f"Choose {field} between {low} and {high} inclusive.",
    )


def validate(rows, library):
    """Stored fixed and sampled values pass through the same unit checks."""
    require(bool(rows), "cases", "Provide at least one case.")
    names = set()
    for row in rows:
        require(row["name"] not in names, "cases", "Case names must be unique.")
        names.add(row["name"])
        seen = set()
        for change in row["changes"]:
            name, field, _ = _field(change, library)
            require(name not in seen, "changes", "Change each input only once per case.")
            seen.add(name)
            require(
                type(change.get(field)) is int and set(change) <= {"kind", "code", field},
                "changes",
                "Use integer duration increments or an integer total headcount.",
            )
            _valid(change[field], field)


def sample(body, library):
    rules = []
    for param in body["ranges"]:
        name, field, unit = _field(param, library)
        require(
            unit == param["unit"], "unit", "Use min for duration increments and people for concurrent staff."
        )
        kind = param["distribution"]
        given = set(param) - {"kind", "unit", "distribution", "code"}
        params = {"fixed": {"value"}, "discrete": {"weights", "values"}, "uniform": {"low", "high"}}
        require(given == params[kind], "ranges", "Supply only the parameters for the selected distribution.")
        if kind == "fixed":
            _valid(param["value"], field)
            draw = param["value"]
        elif kind == "discrete":
            values = param["values"]
            weights = param["weights"]
            require(
                len(set(values)) == len(values) == len(weights) > 0
                and all(math.isfinite(w) and 0 < w <= 1 for w in weights)
                and abs(math.fsum(weights) - 1) < 1e-10,
                "weights",
                "Supply distinct values with positive masses summing to one.",
            )
            for value in values:
                _valid(value, field)
            draw = list(accumulate(weights))
            draw[-1] = 1.0
        else:
            _valid(param["low"], field)
            _valid(param["high"], field)
            require(param["low"] < param["high"], "ranges", "Uniform bounds must be increasing.")
            draw = None
        rules.append((name, param, field, draw))
    rules.sort(key=lambda r: r[0])
    require(len({r[0] for r in rules}) == len(rules), "ranges", "Use a single distribution per input.")
    random = Random(body["seed"])
    result = []
    for i in range(body["count"]):
        changes = []
        for _, param, field, draw in rules:
            if isinstance(draw, list):
                u = random.random()
                value = next(v for mass, v in zip(draw, param["values"], strict=True) if u < mass)
            elif draw is None:
                value = math.floor(param["low"] + (param["high"] - param["low"]) * random.random() + 0.5)
            else:
                value = draw
            changes.append({k: param[k] for k in ("kind", "code") if k in param} | {field: value})
        result.append({"name": f"Sample {i + 1}", "changes": changes})
    validate(result, library)
    return result, [r[1] for r in rules], [r[0] for r in rules]


def materialize(body, library):
    seeded = "seed" in body
    if seeded:
        rows, ranges, order = sample(body, library)
    else:
        rows = body["cases"]
        validate(rows, library)
        ranges, order = [], []
    inputs = dict(
        method="seeded" if seeded else "fixed",
        ranges=ranges,
        seed=body.get("seed"),
        generator_version=body.get("generator_version"),
        draw_order=order,
        rounding=ROUNDING,
        count=len(rows),
    )
    digest = checksum(dict(inputs, cases=rows))
    return dict(inputs, input_sha256=digest, name=body["name"], cases=rows)


def persist(db, g, actor, now, data, *, automatic_study=None):
    existing = db.execute(
        "SELECT id FROM dt_case_set WHERE exercise_id=? AND name=?", (g, data["name"])
    ).fetchone()
    if existing:
        previous = case_set(db, g, existing["id"])
        if previous["input_sha256"] == data["input_sha256"]:
            return previous
        raise Conflict("CASE_SET_NAME_IN_USE", existing["id"])
    key = str(uuid4())
    db.execute(
        """INSERT INTO dt_case_set(id,exercise_id,name,method,seed,generator_version,sample_count,
                    ranges_json,created_by) VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            key,
            g,
            data["name"],
            data["method"],
            data["seed"],
            data["generator_version"],
            data["count"],
            encoded(
                {
                    **{k: data[k] for k in ("ranges", "draw_order", "rounding", "input_sha256")},
                    **({"automatic_study": automatic_study} if automatic_study else {}),
                }
            ),
            actor,
        ),
    )
    cases = [
        dict(r, id=str(uuid4()), case_no=n, sample_id=checksum([data["input_sha256"], n]))
        for n, r in enumerate(data["cases"], 1)
    ]
    db.executemany(
        "INSERT INTO dt_case VALUES(?,?,?,?,?)",
        [(r["id"], key, r["case_no"], r["name"], encoded(r["changes"])) for r in cases],
    )
    frozen = now if data["method"] == "seeded" else None
    if frozen is not None:
        db.execute("UPDATE dt_case_set SET frozen_at=? WHERE id=?", (now, key))
    return dict(data, id=key, version=1, cases=cases, frozen_at=iso(frozen))


def case_set(db, g, key):
    row = one(db, "SELECT * FROM dt_case_set WHERE id=? AND exercise_id=?", key, g)
    meta = json.loads(row["ranges_json"] or "{}")
    rows = [dict(r) for r in db.execute("SELECT * FROM dt_case WHERE case_set_id=? ORDER BY case_no", (key,))]
    require(
        isinstance(meta, dict)
        and rows
        and len(rows) == row["sample_count"]
        and [r["case_no"] for r in rows] == list(range(1, len(rows) + 1)),
        "case_set_id",
        "The selected case set is incomplete or unsupported.",
    )
    cases = [dict(name=r["name"], changes=json.loads(r["changes_json"])) for r in rows]
    inputs = dict(
        method=row["method"],
        ranges=meta.get("ranges"),
        seed=row["seed"],
        generator_version=row["generator_version"],
        draw_order=meta.get("draw_order"),
        rounding=meta.get("rounding"),
        count=len(rows),
    )
    digest = checksum(dict(inputs, cases=cases))
    require(
        digest == meta.get("input_sha256"),
        "case_set_id",
        "The saved realisations differ from the original inputs.",
    )
    return dict(
        inputs,
        id=key,
        version=row["version"],
        name=row["name"],
        input_sha256=digest,
        frozen_at=iso(row["frozen_at"]),
        cases=[
            dict(value, id=r["id"], case_no=r["case_no"], sample_id=checksum([digest, r["case_no"]]))
            for value, r in zip(cases, rows, strict=True)
        ],
    )


def freeze_set(db, g, case, now):
    stored = case_set(db, g, case["id"])
    if stored["input_sha256"] != case["input_sha256"] or [v["id"] for v in stored["cases"]] != [
        v["id"] for v in case["cases"]
    ]:
        raise Conflict("CASE_SET_CHANGED", case["id"])
    if stored["frozen_at"] is None:
        db.execute(
            "UPDATE dt_case_set SET frozen_at=?,version=version+1 WHERE id=? AND frozen_at IS NULL",
            (now, case["id"]),
        )


def install_analysis(db, g, content, actor, now):
    library = templates(db, g)
    sets = list(content["cases"])
    if library and not sets:
        target = "INSPECT" if "INSPECT" in library else next(iter(library))
        sets = [
            dict(
                name="Prepared five",
                cases=[
                    dict(name=f"C{i}", changes=[dict(kind="duration", code=target, minutes=d)])
                    for i, d in enumerate([0, 2, 5, 6, 7], 1)
                ],
            )
        ]
    try:
        for item in sets:
            body = FixedSet.model_validate(item).model_dump(exclude_none=True)
            persist(db, g, actor, now, materialize(body, library))
    except ValidationError as exc:
        raise invalid("cases", "Use ordered, named cases with typed readiness changes.") from exc
    if not library:
        return
    target = "INSPECT" if "INSPECT" in library else next(iter(library))
    items = [
        ("HANDOVER", "Seven-minute handover", "delay_activity", dict(code=target, minutes=7)),
        ("REDUCED", "Temporary staffing reduction", "reduce_staff", dict(amount=2, duration_min=10)),
    ]
    refs = library[target]["required_refs"]
    if refs:
        items.append(
            (
                "UNAVAILABLE",
                "Temporary record unavailability",
                "record_unavailable",
                dict(ref=refs[0], duration_min=10),
            )
        )
    db.executemany(
        "INSERT INTO dt_event_template VALUES(?,?,?,?,?,?)",
        [(str(uuid4()), g, key, name, kind, encoded(effect)) for key, name, kind, effect in items],
    )
