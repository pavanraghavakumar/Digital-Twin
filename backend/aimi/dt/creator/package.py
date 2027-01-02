"""Compile synthetic defence readiness training into a reproducible, offline 2.4 package.

Only the compiler emits filenames, coordinates, references, timestamps, numeric
rules and update bindings. A language model cannot supply SQL, code or assets.
"""

import io
import json
import math
import random
import re
import zipfile
from datetime import UTC, datetime, timedelta
from hashlib import sha256

from .schema import Draft, StoredBrief

VERSION = "1.2.0"
GENERATED = re.compile(r"EX-AI-[A-Z0-9]{8}")
LANDSCAPE = dict(
    land="TRAIL", air="LIFT", maritime="REEF", logistics="DEPOT", equipment="FLOOD", multi="ISLAND"
)
# Terrain-safe station footprints in local metres, including the dispatch desk and supply depot.
# The corresponding procedural renderer uses east=x/10-50, south=35-y/10.
COASTS = {
    "REEF": [(140, 135), (350, 520), (630, 310), (890, 580), (70, 315), (590, 610)],
    "ISLAND": [(125, 550), (285, 415), (740, 370), (880, 560), (135, 215), (420, 520)],
    "FLOOD": [(135, 495), (245, 165), (655, 420), (885, 555), (75, 350), (790, 130)],
}
CHANNELS = {
    "REEF": [(200, 340), (340, 310), (470, 230), (625, 125), (805, 215), (865, 405)],
    "ISLAND": [(260, 210), (375, 260), (480, 315), (570, 340), (630, 265), (776, 195)],
    "FLOOD": [(200, 345), (345, 245), (505, 230), (630, 235), (725, 290), (875, 375)],
}


def _json(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode()


def _seed(draft):
    # Game edits must not change readiness geography or the paired delay draws.
    return int.from_bytes(sha256(_json(draft.model_dump(exclude={"combat"}))).digest()[:6], "big")


def _stamp(minute):
    # This is a fictional exercise clock, independent of the host clock.
    return (
        (datetime(2026, 12, 25, 8, tzinfo=UTC) + timedelta(minutes=minute)).isoformat().replace("+00:00", "Z")
    )


def _point(x, y, z=0):
    return dict(x_m=x, y_m=y, z_m=z)


def _notice(record, key, when, text, *, observed=None, **values):
    return dict(
        data_origin="synthetic",
        source=record["source"],
        external_ref=key,
        shared_ref=record["exercise_ref"],
        received_xt=_stamp(when),
        observed_xt=_stamp(when if observed is None else observed),
        summary=text,
        values=values,
    )


def _layout(area, rng):
    # Vary placement within the supported footprint. Keep island stations on land.
    anchors = COASTS.get(area, [(135, 175), (305, 510), (630, 445), (865, 185), (70, 325), (875, 550)])
    radius = 7 if area in COASTS else 38
    points = [(x + rng.randint(-radius, radius), y + rng.randint(-radius, radius)) for x, y in anchors]
    route = CHANNELS.get(area, [(180, 330), (320, 270), (450, 340), (585, 250), (715, 320), (880, 345)])
    return points, [(x + rng.randint(-radius, radius), y + rng.randint(-radius, radius)) for x, y in route]


def _roster_positions(area, points, route):
    """Lay out parked vehicles and teams clear of sites, paths and coastlines.

    These are the local-metre island centres and radii used by the procedural
    terrain renderer, with clearance for its maximum shoreline variation.
    """
    islands = {
        "REEF": [
            (140, 130, 120),
            (630, 310, 90),
            (890, 580, 120),
            (350, 520, 70),
            (340, 800, 140),
            (920, -50, 130),
            (430, -90, 90),
            (590, 610, 60),
        ],
        "ISLAND": [
            (120, 540, 190),
            (270, 440, 130),
            (860, 530, 190),
            (760, 400, 100),
            (420, 520, 70),
            (390, -110, 160),
            (820, -120, 120),
        ],
    }
    ground, water = [], []
    for x in range(40, 970, 21):
        for y in range(70 if area in islands else 140, 630 if area in islands else 567, 21):
            if area == "FLOOD" and (375 < x < 620 or (y > 420 and x < 360) or (x > 650 and y < 215)):
                continue
            if area == "ISLAND" and x < 335 and y > 555:
                continue
            if area == "LIFT" and x < 280 and 290 < y < 410:
                continue
            if any(math.hypot(x - u, y - v) < 78 for u, v in points):
                continue
            if any(math.hypot(x - u, y - v) < 62 for u, v in route):
                continue
            shore = max((r - math.hypot(x - u, y - v) for u, v, r in islands.get(area, ())), default=100)
            if shore >= 21:
                ground.append((x, y))
            elif shore <= -21:
                water.append((x, y))

    def allocate(anchor, floating=False):
        slots = water if floating else ground
        xy = min(slots, key=lambda point: math.dist(point, anchor))
        slots.remove(xy)
        return xy

    return allocate


def _register(draft, area, points, route):
    records, reports, locations, events = [], [], [], []
    station_domains = (
        ["air", "land", "maritime"]
        if draft.domain == "multi"
        else [draft.domain if draft.domain in ("air", "maritime") else "land"] * 3
    )
    transport_domain = station_domains[2]

    def add(number, name, domain, xy, kind="facility", availability="known_available", note=None):
        place = f"{area}-L{number}"
        locations.append(dict(code=place, name=name, **_point(*xy)))
        asset = kind in ("transport", "team")
        row = dict(
            exercise_ref=f"{area}-{number:02}",
            name=name,
            domain=domain,
            record_type=kind,
            kind="asset" if asset else "site",
            tracks_availability=True,
            reporting_interval_min=draft.deadline_minutes + draft.delay_minutes + 90,
            in_scope=True,
            area=area,
            location=place,
            position=_point(*xy),
            source="FIELD" if asset else "DESK",
        )
        records.append(row)
        reports.append(
            _notice(
                row,
                f"START-{number}",
                -1,
                note or f"{name} checked in.",
                observed=-2,
                availability=availability,
                area=area,
                location=place,
                **({"status_note": note} if note else {}),
            )
        )
        return row

    stations = []
    for i, action in enumerate(draft.activities):
        place = draft.places[i % len(draft.places)]
        stations.append(add(i + 1, f"{place} · {action}", station_domains[i], points[i]))
    supply = add(
        4,
        f"{draft.places[-1]} · Supply depot",
        station_domains[1],
        points[3],
        "supply",
        "known_limited" if draft.supplies == "limited" else "known_available",
        f"Supply level · {draft.supplies}",
    )
    weather = add(6, "Weather and coordination", station_domains[0], points[5], "desk", note=draft.weather)
    # Separate parking and muster coordinates keep all real roster members selectable on the map.
    teams, vehicles = [], []
    allocate = _roster_positions(area, points, route)
    for i in range(draft.teams):
        site = i % 3
        teams.append(
            add(
                7 + i,
                f"Team {i + 1} · {draft.places[i % len(draft.places)]}",
                station_domains[site],
                allocate(points[site]),
                "team",
            )
        )
    for i in range(draft.vehicles):
        xy = points[4] if not i else allocate(points[4], transport_domain == "maritime")
        vehicles.append(
            add(
                5 if not i else 21 + i,
                f"Transport {i + 1} · {draft.places[i % len(draft.places)]}",
                transport_domain,
                xy,
                "transport",
            )
        )
    for i, name in enumerate(draft.places[3:], 1):
        add(61 + i, name, station_domains[(i - 1) % 3], allocate(points[(i - 1) % 3]), "waypoint")
    for i, text in enumerate(draft.events):
        station = stations[i % 3]
        events.append(
            dict(
                exercise_ref=f"EVENT-{i + 1}",
                name=text,
                record_type="incident",
                kind="event",
                domain=station["domain"],
                tracks_availability=False,
                reporting_interval_min=120,
                in_scope=False,
                area=area,
                location=station["location"],
                source="DESK",
                event_xt=_stamp(2 + round(7 * i / (len(draft.events) - 1))),
            )
        )
    geography = dict(
        code=area,
        name=draft.places[0],
        locations=locations,
        boundary=[[0, 0], [1000, 0], [1000, 700], [0, 700], [0, 0]],
    )
    return geography, records, reports, events, stations, supply, weather, teams, vehicles


def _planning(draft, stations, supply, teams, vehicles):
    # Explicit synthetic workload model. Extra places add handling, vehicles share
    # carriage and supply scarcity adds preparation. More staff has diminishing returns.
    places = len(draft.places)
    multiplier = {"limited": 1.25, "normal": 1.0, "ample": 0.85}[draft.supplies]
    work = [8 + 2 * places, 10 + 2 * places + math.ceil(20 / (1 + len(vehicles))), 7 + 2 * len(draft.events)]
    normal = min(max(1, len(teams)), draft.staff_limit // 2)
    surge = min(draft.staff_limit, normal + max(1, math.ceil(len(teams) / 2)))
    templates, standard, extra = [], [], []
    for i, (name, station) in enumerate(zip(draft.activities, stations, strict=True)):
        code = f"ACTION-{i + 1}"
        prior = [templates[-1]["code"]] if templates else []
        subjects = [station, supply, *(teams[i::3] or [teams[i % len(teams)]])]
        if i == 1:
            subjects.extend(vehicles)
        duration = math.ceil(work[i] * multiplier * (normal + 2) / (3 * normal))
        quick = max(1, min(duration - 1, math.ceil(work[i] * multiplier * (surge + 2) / (3 * surge))))
        modes = [dict(staff=normal, duration_min=duration), dict(staff=surge, duration_min=quick)]
        templates.append(
            dict(
                code=code,
                name=name,
                modes=modes,
                predecessors=prior,
                required_refs=sorted(r["exercise_ref"] for r in subjects),
                accepts_limited=draft.supplies == "limited",
                binding=station["location"],
            )
        )
        standard.append(dict(code=code, staff=normal, predecessors=prior))
        extra.append(dict(code=code, staff=surge, predecessors=prior))
    objective = dict(
        name=draft.objective,
        completion=[t["code"] for t in templates],
        deadline_xt=_stamp(draft.deadline_minutes),
        max_concurrent_staff=draft.staff_limit,
        # The three activities run in sequence. Even at full utilisation only
        # the largest crew can work at once. Reserve staff are a concurrency
        # ceiling, not hours of work assigned to the plan.
        max_staff_min=draft.deadline_minutes * surge,
    )
    options = [
        dict(name="Current plan", is_reference=True, plan=standard),
        dict(name="Additional staff", is_reference=False, plan=extra),
    ]
    return templates, [objective], options


def _updates(draft, area, route, stations, weather, events, vehicles, rng):
    field = [_notice(weather, "WEATHER", 1, draft.weather, status_note=draft.weather)]
    for i, event in enumerate(events):
        text = event["name"]
        minute = 2 + round(7 * i / (len(events) - 1))
        field.append(_notice(stations[i % 3], event["exercise_ref"], minute, text, status_note=text))
    # Independent fictional field receipts for explicit prepared-update use only.
    # Never derive an actual outcome from the approved option or a Monte Carlo draw.
    receipts, outcomes = [], []
    when = 10
    for i, station in enumerate(stations):
        interval = rng.randint(5, 11) + len(draft.places)
        if i == 1:
            interval += rng.randint(0, draft.delay_minutes)
        when += interval
        effort = interval * rng.randint(1, min(draft.staff_limit, len(draft.activities) + len(draft.places)))
        note = f"Synthetic field exercise · {draft.activities[i]} · {effort} staff-minutes"
        r = _notice(station, f"FIELD-{i + 1}", when + 1, note, observed=when, status_note=note)
        receipts.append(r)
        outcomes.append(
            dict(
                binding="active",
                source=r["source"],
                external_ref=r["external_ref"],
                activity_code=f"ACTION-{i + 1}",
                completed_xt=r["observed_xt"],
                staff_min=effort,
            )
        )
    if vehicles:
        lead = vehicles[0]
        px, py = lead["position"]["x_m"], lead["position"]["y_m"]
        for i, ((x, y), minute) in enumerate(zip(route, [1, 3, 5, 7, 10, when + 1], strict=True)):
            z = [35, 70, 100, 80, 30, 0][i] if draft.domain == "air" else 0
            r = _notice(lead, f"ROUTE-{i + 1}", minute, f"Transport 1 · Checkpoint {i + 1}")
            r["position"] = dict(
                area=area,
                **_point(x, y, z),
                unit="m",
                motion_state="moving" if i < 5 else "stationary",
                orientation=dict(yaw=round(math.degrees(math.atan2(x - px, y - py))) % 360, pitch=0, roll=0),
            )
            (field if i < 5 else receipts).append(r)
            px, py = x, y
    field.append(
        _notice(
            weather, "BRIEF", 10, "Briefing closed.", status_note=f"{len(events)} updates · {draft.weather}"
        )
    )
    field.sort(key=lambda row: row["received_xt"])
    return [
        dict(
            data_origin="synthetic",
            mode="feed",
            name=f"{draft.places[0]} · Exercise feed",
            effective_xt=_stamp(1),
            reports=field,
        ),
        dict(
            data_origin="synthetic",
            mode="prepared",
            name="Synthetic field completions",
            effective_xt=_stamp(when + 1),
            reports=receipts,
            outcomes=outcomes,
        ),
    ]


def _documents(draft, code):
    area = LANDSCAPE[draft.domain]
    seed = _seed(draft)
    rng = random.Random(seed)
    points, route = _layout(area, rng)
    geography, records, reports, events, stations, supply, weather, teams, vehicles = _register(
        draft, area, points, route
    )
    activities, objectives, options = _planning(draft, stations, supply, teams, vehicles)
    updates = _updates(draft, area, route, stations, weather, events, vehicles, rng)
    exercise = dict(
        code=code,
        name=draft.title,
        version=VERSION,
        data_origin="synthetic",
        creator=draft.model_dump(),
        context={"air": "air_defence", "maritime": "fleet_maritime"}.get(draft.domain, "corps_division"),
        clock_xt=_stamp(0),
        scenario_seed=seed,
        horizon_min=max(60, draft.deadline_minutes + draft.delay_minutes),
        pause_points=[_stamp(5), _stamp(10)],
    )
    sources = [
        dict(code="DESK", name=f"{draft.places[0]} coordination", source_type="staff"),
        dict(code="FIELD", name=f"{draft.places[0]} field staff", source_type="staff"),
    ]
    alternatives = [dict(name="No extra delay", changes=[dict(kind="duration", code="ACTION-2", minutes=0)])]
    for i, event in enumerate(draft.events):
        delay = math.ceil(draft.delay_minutes * (i + 1) / len(draft.events))
        alternatives.append(
            dict(
                name=f"{i + 1} · {event}",
                changes=[dict(kind="duration", code=f"ACTION-{i % 3 + 1}", minutes=delay)],
            )
        )
    alternatives.append(
        dict(name="Reduced staffing", changes=[dict(kind="headcount", people=max(1, draft.staff_limit // 2))])
    )
    return dict(
        exercise=exercise,
        areas=[geography],
        records=records,
        reports=reports,
        events=events,
        activities=activities,
        objectives=objectives,
        options=options,
        sources=sources,
        updates=updates,
        cases=[dict(name=f"Exercise conditions · {draft.weather}", cases=alternatives)],
    )


def install_uncertainty(db, generation, exercise, actor, now):
    """Use the same validated paired sampling and persistence as manual Monte Carlo studies."""
    from ..batches.cases import materialize, persist
    from ..batches.models import SampleInput
    from ..simulation.inputs import templates

    model = StoredBrief if exercise["version"] == "1.0.0" else Draft
    draft = model.model_validate(exercise["creator"])
    sample = SampleInput(
        name="Generated uncertainty",
        count=128,
        seed=_seed(draft),
        ranges=[
            dict(
                kind="duration",
                code="ACTION-2",
                unit="min",
                distribution="uniform",
                low=0,
                high=draft.delay_minutes,
            ),
            dict(
                kind="headcount",
                unit="people",
                distribution="uniform",
                low=max(1, draft.staff_limit // 2),
                high=draft.staff_limit,
            ),
        ],
    )
    dataset = materialize(sample.model_dump(exclude_none=True), templates(db, generation))
    persist(db, generation, actor, now, dataset)


def _date_schedule(documents, origin_ms):
    """Instantiate the relative training schedule once, including receipts and both story pauses."""
    ex = documents["exercise"]
    offset = datetime.fromtimestamp(origin_ms // 1000, UTC) - datetime.fromisoformat(ex["clock_xt"])

    def shift(value):
        return (datetime.fromisoformat(value) + offset).isoformat().replace("+00:00", "Z")

    def reports(rows):
        for row in rows:
            for field in ("observed_xt", "received_xt"):
                row[field] = shift(row[field])

    ex["clock_xt"] = shift(ex["clock_xt"])
    ex["pause_points"] = [shift(value) for value in ex["pause_points"]]
    for objective in documents["objectives"]:
        objective["deadline_xt"] = shift(objective["deadline_xt"])
    for event in documents["events"]:
        event["event_xt"] = shift(event["event_xt"])
    reports(documents["reports"])
    for update in documents["updates"]:
        update["effective_xt"] = shift(update["effective_xt"])
        reports(update["reports"])
        for outcome in update.get("outcomes", []):
            outcome["completed_xt"] = shift(outcome["completed_xt"])


def compile_package(draft: Draft, code: str, *, origin_ms: int | None = None) -> bytes:
    if not GENERATED.fullmatch(code):
        raise ValueError("Use an EX-AI exercise code followed by eight uppercase letters or digits.")
    # Revalidate even if an internal caller used model_copy(update=...) to edit a draft.
    draft = Draft.model_validate(draft.model_dump())
    documents = _documents(draft, code)
    if origin_ms is not None:
        _date_schedule(documents, origin_ms)
    files = {name + ".json": _json(value) for name, value in documents.items()}
    inventory = {name: dict(bytes=len(body), sha256=sha256(body).hexdigest()) for name, body in files.items()}
    files["manifest.json"] = _json(
        dict(code=code, version=VERSION, format_version="2.4", data_origin="synthetic", files=inventory)
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, body in sorted(files.items()):
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100600 << 16
            archive.writestr(info, body, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return buffer.getvalue()
