"""Materialize validated ED-20 package rows on the importer's connection."""

import json
import math
import sqlite3
from uuid import uuid4

from aimi.core.http import Problem

from .picture.common import AVAILABILITY, FIELDS, SOURCES, checksum, encoded, instant, invalid
from .picture.ingest import Orientation, ingest, validate_report
from .picture.projection import project


def _check(valid):
    if not valid:
        raise ValueError("Invalid package binding or value.")


def _name(row, field):
    value = row[field]
    _check(isinstance(value, str) and value.strip() and len(value) <= 160 and value == value.strip())
    return value


def _validate_outcomes(update):
    """Validate file-local links on import, then recheck the live evidence on publication."""
    items = update.get("outcomes", [])
    _check(isinstance(items, list))
    _check(not items or update.get("mode", "prepared") == "prepared")
    reports = {(r["source"], r["external_ref"]): r for r in update["reports"]}
    used = set()
    for item in items:
        _check(isinstance(item, dict) and item.get("data_origin", "synthetic") == "synthetic")
        _check(
            set(item)
            <= {
                "data_origin",
                "source",
                "external_ref",
                "execution_id",
                "run_id",
                "activity_code",
                "completed_xt",
                "received_xt",
                "staff_min",
                "supersedes_id",
                "binding",
            }
        )
        ref = item["source"], item["external_ref"]
        _check(ref in reports and ref not in used)
        used.add(ref)
        r = reports[ref]
        if item.get("binding") == "active":
            _check("execution_id" not in item and "run_id" not in item and not item.get("supersedes_id"))
        else:
            _check("binding" not in item)
            for key in ("execution_id", "run_id"):
                _name(item, key)
        _name(item, "activity_code")
        if item.get("supersedes_id") is not None:
            _name(item, "supersedes_id")
        _check(type(item["staff_min"]) is int and 0 <= item["staff_min"] < 2**63)
        _check(instant(item["completed_xt"]) <= instant(r["observed_xt"]))
        if "received_xt" in item:
            _check(instant(item["received_xt"]) == instant(r["received_xt"]))


def _point(row):
    xyz = tuple(row[k] for k in ("x_m", "y_m", "z_m"))
    _check(all(type(v) in (float, int) and math.isfinite(v) and abs(v) <= 10_000_000 for v in xyz))
    return xyz


def _north(content):
    """Protect authored gaps and the distinct reference ordering at the fixture boundary."""
    rows = content["records"]
    _check(
        len(rows) == 10
        and len(content["areas"]) == 3
        and all(
            r["reporting_interval_min"] == 60 and r["tracks_availability"] and r["in_scope"] for r in rows
        )
    )
    _check({s["code"] for s in content["sources"]} == {"SEN-1", "AER-1", "STF-1"})
    initial = {r["shared_ref"]: r for r in content["reports"]}
    _check(
        len(initial) == len(content["reports"]) == 9
        and set(initial) == {r["exercise_ref"] for r in rows} - {"OP-03"}
    )
    _check(sum(r["values"]["availability"] == "known_available" for r in initial.values()) == 7)
    _check(sum(r["values"]["availability"] == "known_unavailable" for r in initial.values()) == 2)
    start = instant(content["exercise"]["clock_xt"])
    _check(start % 86_400_000 == 9 * 3_600_000 and content["exercise"]["context"] == "corps_division")
    _check(initial["TF-02"]["values"]["availability"] == "known_available")
    _check(instant(initial["SV-07"]["observed_xt"]) == start - 40 * 60000)
    from .decisions.executions import validate_script

    scripts = [u for u in content["updates"] if u.get("mode") == "execution"]
    _check(len(scripts) <= 1)
    if scripts:
        validate_script(scripts[0], start)
    scripted = [r for u in content["updates"] if u.get("mode") == "feed" for r in u["reports"]]
    _check(not any(r.get("shared_ref") in ("OP-03", "SV-07") for r in scripted))
    routine = [
        r
        for r in scripted
        if r.get("shared_ref") != "TF-02" and instant(r["received_xt"]) <= start + 1_800_000
    ]
    _check([instant(r["received_xt"]) - start for r in routine] == list(range(90_000, 1_800_001, 90_000)))
    _check(
        all(
            r["values"] == initial[r["shared_ref"]]["values"]
            and r["source"] == initial[r["shared_ref"]]["source"]
            for r in routine
        )
    )
    hall = [
        (
            r["source"],
            instant(r["observed_xt"]) - start,
            instant(r["received_xt"]) - start,
            r["values"]["availability"],
        )
        for r in scripted
        if r.get("shared_ref") == "TF-02" and instant(r["received_xt"]) <= start + 30 * 60000
    ]
    _check(
        hall == [("SEN-1", 1200000, 1200000, "known_available"), ("AER-1", 1320000, 1440000, "known_limited")]
    )
    acts = {r["code"]: r for r in content["activities"]}
    _check(
        set(acts) == {"INSPECT", "EQUIP", "REPORT"}
        and not acts["INSPECT"]["predecessors"]
        and not acts["EQUIP"]["predecessors"]
        and set(acts["REPORT"]["predecessors"]) == {"INSPECT", "EQUIP"}
        and acts["INSPECT"]["required_refs"] == ["TF-02"]
        and not acts["INSPECT"]["accepts_limited"]
    )
    bindings = {"INSPECT": "HALL", "EQUIP": "EQUIPMENT", "REPORT": "COORDINATION"}
    _check({a: r["binding"] for a, r in acts.items()} == bindings)
    _check(set(bindings.values()) <= {p["code"] for a in content["areas"] for p in a["locations"]})
    _check(next(r for r in rows if r["exercise_ref"] == "TF-02")["location"] == "HALL")
    objective = content["objectives"][0]
    _check(
        instant(objective["deadline_xt"]) == start + 3600000
        and set(objective["completion"]) == set(acts)
        and objective["max_staff_min"] == 150
        and objective["max_concurrent_staff"] == 9
        and content["exercise"]["horizon_min"] == 60
    )
    reference = [o for o in content["options"] if o["is_reference"]]
    _check(
        len(reference) == 1
        and {a["code"]: a["staff"] for a in reference[0]["plan"]} == {"INSPECT": 2, "EQUIP": 1, "REPORT": 3}
        and {a["code"]: set(a["predecessors"]) for a in reference[0]["plan"]}
        == {"INSPECT": set(), "EQUIP": {"INSPECT"}, "REPORT": {"INSPECT", "EQUIP"}}
        and {
            key: sorted((mode["staff"], mode["duration_min"]) for mode in item["modes"])
            for key, item in acts.items()
        }
        == {"INSPECT": [(2, 20), (4, 15)], "EQUIP": [(1, 20), (5, 9)], "REPORT": [(3, 5)]}
    )


def _register(db, generation, content):
    for code in FIELDS:
        allowed = encoded(AVAILABILITY) if code == "availability" else None
        db.execute(
            "INSERT OR IGNORE INTO dt_field_def VALUES(?,?,?,1)",
            (code, code.replace("_", " ").title(), allowed),
        )
    db.executemany(
        "INSERT OR IGNORE INTO dt_source_type VALUES(?,?)",
        [(s, s.replace("_", " ").title()) for s in SOURCES],
    )
    sources, areas, locations, types = {}, {}, {}, {}
    for source in content["sources"]:
        _check(source["source_type"] in SOURCES)
        code = _name(source, "code")
        sources[code] = str(uuid4())
        db.execute(
            "INSERT INTO dt_source VALUES(?,?,?,?,?)",
            (sources[code], generation, source["source_type"], code, _name(source, "name")),
        )
    for area in content["areas"]:
        code = _name(area, "code")
        key = areas[code] = str(uuid4())
        boundary = area["boundary"]
        _check(
            isinstance(boundary, list)
            and len(boundary) >= 3
            and all(
                isinstance(pair, list)
                and len(pair) == 2
                and all(type(n) in (int, float) and math.isfinite(n) for n in pair)
                for pair in boundary
            )
        )
        db.execute(
            "INSERT INTO dt_area VALUES(?,?,?,?,?,?)",
            (key, generation, code, _name(area, "name"), encoded(boundary), area.get("terrain_file")),
        )
        for point in area.get("locations", []):
            pcode = _name(point, "code")
            point_id = locations[code, pcode] = str(uuid4())
            db.execute(
                "INSERT INTO dt_location VALUES(?,?,?,?,?,?,?)",
                (point_id, key, pcode, _name(point, "name"), *_point(point)),
            )
    for row in [*content["records"], *content["events"]]:
        code = _name(row, "record_type")
        metadata = (row["kind"], row["tracks_availability"], row["reporting_interval_min"])
        _check(
            type(metadata[1]) is bool
            and type(metadata[2]) is int
            and 0 < metadata[2] <= 525600
            and type(row.get("in_scope", True)) is bool
            and row["domain"] in {"land", "maritime", "air"}
        )
        if code in types:
            _check(types[code][1] == metadata)
        else:
            identity = str(uuid4())
            types[code] = (identity, metadata)
            db.execute(
                "INSERT INTO dt_record_type VALUES(?,?,?,?,?,?,?)",
                (identity, generation, code, code.replace("_", " ").title(), *metadata),
            )
        area = areas[row["area"]] if row.get("area") else None
        location = locations[row["area"], row["location"]] if row.get("location") else None
        source = sources[row["source"]] if row.get("source") else None
        pos = row.get("position")
        if pos is not None:
            _point(pos)
            _check(area is not None)
            _check(row["domain"] != "air" or pos["z_m"] >= 0)
            if "orientation" in pos:
                Orientation.model_validate(pos["orientation"])
        db.execute(
            """INSERT INTO dt_entity(id,exercise_id,record_type_id,exercise_ref,name,domain,in_scope,event_xt,
          registered_area_id,registered_location_id,registered_source_id,original_position_json)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                str(uuid4()),
                generation,
                types[code][0],
                _name(row, "exercise_ref"),
                _name(row, "name"),
                row["domain"],
                row.get("in_scope", True),
                instant(row["event_xt"]) if row.get("event_xt") else None,
                area,
                location,
                source,
                encoded(pos) if pos else None,
            ),
        )


def _validate_order(rows):
    dependencies = {r["code"]: set(r["predecessors"]) for r in rows}
    _check(len(dependencies) == len(rows))
    for r in rows:
        _check(isinstance(r["predecessors"], list) and len(r["predecessors"]) == len(dependencies[r["code"]]))
    while dependencies:
        ready = {code for code, prior in dependencies.items() if not prior}
        _check(ready)
        dependencies = {code: prior - ready for code, prior in dependencies.items() if code not in ready}


def _option_plan(option, templates, refs):
    """Resolve abbreviated package entries once, before sealing a version."""
    rows = option["plan"]
    _check(type(option["is_reference"]) is bool and isinstance(rows, list))
    _check({r["code"] for r in rows} == set(templates))
    _validate_order(rows)
    resolved = []
    for row in rows:
        template = templates[row["code"]]
        _check(set(template["predecessors"]) <= set(row["predecessors"]))
        needs = row.get("required_refs", template["required_refs"])
        _check(
            isinstance(needs, list)
            and len(needs) == len(set(needs))
            and set(template["required_refs"]) <= set(needs) <= refs
        )
        _check(type(row["staff"]) is int)
        durations = {m["duration_min"] for m in template["modes"] if m["staff"] == row["staff"]}
        if "duration_min" in row:
            _check(type(row["duration_min"]) is int and row["duration_min"] in durations)
            duration = row["duration_min"]
        else:
            _check(len(durations) == 1)
            duration = durations.pop()
        resolved.append({**row, "required_refs": needs, "duration_min": duration})
    return resolved


def _plans(db, generation, content, actor, now):
    templates = {r["code"]: r for r in content["activities"]}
    activities = set(templates)
    refs = {r["exercise_ref"] for r in content["records"]}
    _validate_order(content["activities"])
    for a in content["activities"]:
        _check(
            set(a["predecessors"]) <= activities
            and set(a["required_refs"]) <= refs
            and a["code"] not in a["predecessors"]
        )
        _check(
            type(a["accepts_limited"]) is bool
            and isinstance(a["modes"], list)
            and a["modes"]
            and all(
                type(mode[k]) is int and mode[k] > 0 for mode in a["modes"] for k in ("staff", "duration_min")
            )
        )
        db.execute(
            "INSERT INTO dt_activity_template VALUES(?,?,?,?,?,?,?,?)",
            (
                str(uuid4()),
                generation,
                _name(a, "code"),
                _name(a, "name"),
                encoded(a["modes"]),
                encoded(a["predecessors"]),
                encoded(a["required_refs"]),
                a["accepts_limited"],
            ),
        )
    for item in content["objectives"]:
        _check(set(item["completion"]) <= activities)
        db.execute(
            """INSERT INTO dt_objective(id,exercise_id,name,completion_json,deadline_xt,max_staff_min,
            max_concurrent_staff,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)""",
            (
                str(uuid4()),
                generation,
                _name(item, "name"),
                encoded(item["completion"]),
                instant(item["deadline_xt"]),
                item.get("max_staff_min"),
                item.get("max_concurrent_staff"),
                actor,
                now,
            ),
        )
    for option in content["options"]:
        key = str(uuid4())
        plan = _option_plan(option, templates, refs)
        db.execute(
            """INSERT INTO dt_option(id,exercise_id,name,is_reference,created_by,created_at) VALUES(?,?,?,?,?,?)""",
            (key, generation, _name(option, "name"), option["is_reference"], actor, now),
        )
        db.execute(
            "INSERT INTO dt_option_version VALUES(?,?,1,?,NULL,?,NULL,?,?)",
            (str(uuid4()), key, encoded(plan), checksum(plan), actor, now),
        )
    from .batches.cases import install_analysis

    install_analysis(db, generation, content, actor, now)


def install(db, generation, content, *, actor, now):
    if not db.in_transaction:
        raise ValueError("Package installation requires a write transaction.")
    db.execute("SAVEPOINT picture_install")
    try:
        for rows in content.values():
            if isinstance(rows, list):
                _check(all(r.get("data_origin", "synthetic") == "synthetic" for r in rows))
        _check(content["exercise"]["data_origin"] == "synthetic")
        if content["exercise"]["code"] == "EX-NORTH-01":
            _north(content)
        _register(db, generation, content)
        _plans(db, generation, content, actor, now)
        if content["exercise"]["code"].startswith("EX-AI-") and "creator" in content["exercise"]:
            from .creator.package import install_uncertainty

            install_uncertainty(db, generation, content["exercise"], actor, now)
        project(db, generation)
        start = instant(content["exercise"]["clock_xt"])
        for i in range(0, len(content["reports"]), 1000):
            ingest(db, generation, content["reports"][i : i + 1000], actor=actor, now=now, receipt_xt=start)
        used = set()
        for ordinal, update in enumerate(content.get("updates", []), 1):
            effective = instant(update["effective_xt"])
            _check(update.get("mode", "prepared") in {"feed", "prepared", "execution"} and update["reports"])
            _check(
                isinstance(update["reports"], list) and update.get("data_origin", "synthetic") == "synthetic"
            )
            _validate_outcomes(update)
            if update.get("mode") == "execution":
                _check(content["exercise"]["code"] == "EX-NORTH-01")
            for row in update["reports"]:
                validated = validate_report(db, generation, row)
                # Feed intervals are (start, end]. Earlier receipts belong in the
                # initial reports file or they would be silently unreachable.
                if update.get("mode") == "feed":
                    _check(validated["received"] > start)
                ref = row["source"], row["external_ref"]
                _check(ref not in used and not validated["existing"])
                used.add(ref)
            db.execute(
                """INSERT INTO dt_package_update(id,exercise_id,sequence_no,name,effective_xt,payload_json)
                 VALUES(?,?,?,?,?,?)""",
                (str(uuid4()), generation, ordinal, _name(update, "name"), effective, encoded(update)),
            )
        db.execute("RELEASE picture_install")
    except (
        KeyError,
        IndexError,
        TypeError,
        ValueError,
        AttributeError,
        OverflowError,
        sqlite3.IntegrityError,
        Problem,
    ) as exc:
        db.execute("ROLLBACK TO picture_install")
        db.execute("RELEASE picture_install")
        raise invalid(
            "package", "Check the exercise register, source reports and activity bindings.", "INVALID_PACKAGE"
        ) from exc


def scenario(db, generation, start_xt, end_xt):
    stream = db.execute(
        """SELECT payload_json FROM dt_package_update WHERE exercise_id=?
        AND json_extract(payload_json,'$.mode')='feed' ORDER BY sequence_no""",
        (generation,),
    )
    rows = [
        r
        for item in stream
        for r in json.loads(item[0])["reports"]
        if start_xt < instant(r["received_xt"]) <= end_xt
    ]
    return sorted(rows, key=lambda r: (instant(r["received_xt"]), r["source"], r["external_ref"]))
