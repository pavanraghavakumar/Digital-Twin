"""Build the ten offline, civilian exercise packages from their scenario definitions.

Run with --write to regenerate. The default command compares deterministic bytes
to the checked-in fixtures without modifying them.
"""

import argparse
import json
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "fixtures"
VERSION = "1.0.0"
Point = tuple[int, int, int]


@dataclass(frozen=True)
class Station:
    code: str
    name: str
    work: str
    xy: tuple[int, int]
    # Each pair specifies people and minutes. The second mode trades extra effort for time.
    normal: tuple[int, int]
    surge: tuple[int, int]
    requires: tuple[int, ...]
    domain: str = "land"


@dataclass(frozen=True)
class Exercise:
    slug: str
    title: str
    area: str
    objective: str
    alternative: str
    hour: int
    seed: int
    deadline: int
    staff: int
    budget: int
    stations: tuple[Station, Station, Station, Station]
    vehicle: str
    domain: str
    # Measured in local metres. Initial, +1, +3, +5, +7, +10 and handover.
    route: tuple[Point, ...]
    reserve: str
    reserve_xy: tuple[int, int]
    disruption: str
    recovery: str
    stress: str
    delay: int
    # Arrival time in exercise minutes and observed staff-minutes for each station.
    # These fictional independent staff receipts never derive from a projection.
    observations: tuple[tuple[int, int], ...]


EXERCISES = (
    Exercise(
        "TRAIL", "Ridge Pass convoy", "Pine Ridge road",
        "Clear Ridge Pass and release the supply convoy", "Two road crews",
        6, 48107, 46, 7, 106,
        (
            Station("SURVEY", "West lookout", "Check the switchbacks", (150, 165), (2, 14), (4, 9), ()),
            Station("LOAD", "Relief warehouse", "Secure the supply crates", (255, 465), (2, 12), (3, 9), ()),
            Station("ESCORT", "Pass checkpoint", "Guide the convoy over the pass", (610, 380), (2, 12), (3, 9), (1, 2)),
            Station("RELEASE", "Valley depot", "Sign off the delivery", (870, 570), (1, 6), (2, 4), (3,)),
        ),
        "Hill supply truck", "land",
        ((80, 270, 0), (185, 300, 0), (315, 280, 0), (420, 410, 0),
         (565, 490, 0), (720, 445, 0), (860, 475, 0)),
        "Upper lay-by", (455, 580),
        "Fog closes the upper lay-by.", "The road crew reopens the lay-by after visibility improves.",
        "Fog delays the road check", 15, ((23, 26), (21, 22), (36, 26), (42, 6)),
    ),
    Exercise(
        "BRIDGE", "River crossing", "Willow River banks",
        "Reopen both banks for the relief shuttle", "Parallel bank teams",
        7, 52619, 48, 8, 121,
        (
            Station("PIER", "West pier", "Check the pier markings", (355, 240), (2, 10), (4, 7), ()),
            Station("DECK", "Deck control", "Inspect the crossing deck", (495, 430), (2, 15), (4, 10), (1,)),
            Station("RAMP", "East approach", "Clear the east approach", (695, 270), (2, 13), (4, 8), (1,)),
            Station("REOPEN", "Shuttle interchange", "Confirm the shuttle route", (895, 490), (1, 8), (2, 5), (2, 3)),
        ),
        "Relief shuttle", "land",
        ((75, 325, 0), (195, 335, 0), (330, 350, 0), (480, 350, 0),
         (635, 350, 0), (775, 370, 0), (900, 385, 0)),
        "Lower ramp", (300, 565),
        "Rising water covers the lower ramp.", "The main crossing remains open and the lower ramp drains.",
        "High water slows the pier check", 17, ((21, 22), (37, 32), (33, 24), (44, 7)),
    ),
    Exercise(
        "LIFT", "Alpine airlift", "Snowcap valley",
        "Deliver clinic kits to the alpine landing pad", "Clinic priority lift",
        8, 79517, 49, 6, 115,
        (
            Station("TRIAGE", "Clinic liaison", "Confirm medical priorities", (125, 240), (1, 11), (2, 7), ()),
            Station("PACK", "Packing shelter", "Pack the clinic kits", (270, 500), (2, 14), (4, 9), ()),
            Station("FLY", "Alpine landing pad", "Fly the packed kits to the pad", (700, 445), (3, 14), (4, 11), (1, 2), "air"),
            Station("HANDOVER", "Mountain clinic", "Verify the clinic handover", (888, 530), (2, 7), (3, 5), (3,)),
        ),
        "Clinic helicopter", "air",
        ((115, 370, 0), (205, 350, 34), (350, 295, 85), (495, 355, 120),
         (630, 475, 92), (740, 570, 35), (790, 445, 0)),
        "Spare landing pad", (520, 140),
        "Cloud shrouds the spare pad.", "The spare pad opens after the valley cloud lifts.",
        "Low cloud delays dispatch", 16, ((20, 10), (25, 30), (40, 45), (48, 16)),
    ),
    Exercise(
        "RUNWAY", "Runway recovery", "Eastfield airport",
        "Return the east runway to service", "Split inspection shifts",
        9, 19357, 47, 9, 130,
        (
            Station("SWEEP", "Sweep station", "Clear surface debris", (165, 220), (3, 16), (5, 11), ()),
            Station("LIGHTS", "Lighting cabinet", "Test the runway lights", (350, 470), (2, 13), (4, 9), ()),
            Station("INSPECT_STRIP", "Inspection apron", "Verify the cleared strip", (655, 210), (2, 12), (3, 9), (1, 2)),
            Station("RETURN", "Tower desk", "Release the runway for arrivals", (865, 495), (1, 6), (2, 4), (3,), "air"),
        ),
        "Airfield survey plane", "air",
        ((90, 350, 0), (210, 350, 0), (395, 350, 8), (560, 350, 35),
         (735, 350, 75), (890, 350, 95), (925, 225, 110)),
        "Service lane", (440, 100),
        "Debris blocks a service lane.", "The maintenance crew clears the lane and records a final check.",
        "A second sweep is required", 18, ((26, 48), (22, 24), (40, 28), (46, 6)),
    ),
    Exercise(
        "REEF", "Reef passage", "Azure channel",
        "Guide the supply launch through the reef", "Joint channel check",
        10, 83153, 50, 7, 125,
        (
            Station("SOUNDING", "Channel office", "Review the tide ledger", (145, 160), (1, 12), (2, 8), (), "maritime"),
            Station("CHECK_BUOYS", "Marker post", "Confirm channel markers", (360, 485), (2, 14), (4, 9), (), "maritime"),
            Station("TRANSIT", "Sheltered inlet", "Bring the launch through the channel", (635, 305), (3, 14), (4, 11), (1, 2), "maritime"),
            Station("MOOR", "Inner pier", "Secure the launch at the pier", (880, 545), (2, 9), (3, 7), (3,), "maritime"),
        ),
        "Reef supply launch", "maritime",
        ((65, 295, 0), (205, 385, 0), (340, 320, 0), (450, 175, 0),
         (600, 160, 0), (765, 295, 0), (850, 430, 0)),
        "Outer berth", (600, 560),
        "High surf closes the outer berth.", "The harbour team restores access as the swell eases.",
        "A tide review delays clearance", 19, ((22, 12), (24, 28), (40, 48), (48, 16)),
    ),
    Exercise(
        "DOCK", "Tidal dock", "Bellwater freight terminal",
        "Unload the ferry before the tide turns", "Separate quay gangs",
        11, 21059, 51, 8, 154,
        (
            Station("FENDERS", "Berth inspection", "Review the main berth fenders", (180, 500), (2, 13), (4, 8), (), "maritime"),
            Station("SLINGS", "Rigging shed", "Prepare certified lifting slings", (380, 570), (2, 15), (4, 10), ()),
            Station("UNLOAD", "Freight quay", "Unload the ferry pallets", (675, 495), (3, 16), (5, 11), (1, 2), "maritime"),
            Station("RECEIVE", "Transit warehouse", "Reconcile incoming pallets", (890, 595), (2, 8), (3, 6), (3,)),
        ),
        "Tidal freight ferry", "maritime",
        ((75, 105, 0), (240, 120, 0), (395, 180, 0), (555, 230, 0),
         (720, 260, 0), (800, 330, 0), (710, 385, 0)),
        "Auxiliary berth", (365, 350),
        "A fender check restricts the auxiliary berth.", "The dock team replaces the damaged fender and clears the berth.",
        "Berth clearance takes longer", 21, ((23, 26), (26, 32), (43, 51), (52, 18)),
    ),
    Exercise(
        "DEPOT", "Cold-chain relay", "Cedar distribution park",
        "Keep vaccines cold through the depot handover", "Two-stage packing line",
        12, 91571, 45, 6, 100,
        (
            Station("PRECOOL", "Cooling bay", "Pre-cool the transit containers", (170, 460), (2, 11), (3, 8), ()),
            Station("VERIFY", "Dispatch office", "Verify the shipment manifest", (335, 170), (1, 12), (3, 6), ()),
            Station("TRANSFER", "Insulated transfer bay", "Move sealed containers into storage", (645, 435), (2, 13), (4, 8), (1, 2)),
            Station("STORE", "Cold room", "Confirm the storage temperature", (890, 235), (1, 8), (2, 6), (3,)),
        ),
        "Refrigerated van", "land",
        ((80, 310, 0), (220, 330, 0), (350, 390, 0), (480, 265, 0),
         (605, 235, 0), (720, 320, 0), (875, 390, 0)),
        "Backup chiller", (485, 540),
        "The backup chiller trips.", "The duty technician restarts the backup chiller and checks the seal.",
        "Cooling bay needs another cycle", 14, ((21, 22), (23, 13), (38, 30), (47, 9)),
    ),
    Exercise(
        "FLOOD", "Flood evacuation", "Maple floodplain",
        "Move riverside residents to high ground", "Parallel shelter checks",
        13, 53629, 52, 9, 162,
        (
            Station("REGISTER", "Riverside hall", "Register residents for transport", (130, 500), (2, 15), (4, 10), ()),
            Station("STAGE", "Transport yard", "Stage accessible vehicles", (245, 170), (3, 14), (5, 10), ()),
            Station("EVACUATE", "High road crossing", "Transfer residents to high ground", (610, 400), (3, 17), (5, 11), (1, 2)),
            Station("REUNITE", "Hill shelter", "Reconcile the shelter register", (900, 565), (1, 8), (2, 6), (3,)),
        ),
        "Evacuation utility vehicle", "land",
        ((70, 360, 0), (200, 345, 0), (345, 245, 0), (505, 230, 0),
         (675, 260, 0), (755, 415, 0), (875, 450, 0)),
        "Riverside footpath", (400, 525),
        "A riverside footpath floods.", "The water recedes and the path is inspected before reopening.",
        "Late household registrations", 20, ((26, 32), (24, 42), (44, 54), (53, 9)),
    ),
    Exercise(
        "FIRE", "Wildfire relief", "Juniper foothills",
        "Open a smoke-safe relief corridor", "Concurrent relief teams",
        14, 41077, 53, 8, 144,
        (
            Station("AIR_CHECK", "Air quality desk", "Check the smoke advisory", (120, 155), (1, 12), (3, 7), ()),
            Station("WATER", "Water depot", "Stage drinking water", (370, 485), (3, 15), (4, 12), ()),
            Station("MARK_ROUTE", "Route checkpoint", "Mark the safe approach", (560, 180), (2, 16), (4, 11), (1,)),
            Station("OPEN_SHELTER", "Primary shelter", "Open the relief shelter", (875, 510), (2, 11), (3, 8), (2, 3)),
        ),
        "Relief water carrier", "land",
        ((80, 315, 0), (215, 410, 0), (345, 315, 0), (490, 385, 0),
         (640, 395, 0), (750, 265, 0), (905, 380, 0)),
        "Secondary shelter", (645, 580),
        "Smoke closes the secondary shelter.", "The relief team confirms the air has cleared at the secondary shelter.",
        "A wind shift triggers a new check", 23, ((23, 13), (25, 45), (42, 38), (53, 22)),
    ),
    Exercise(
        "ISLAND", "Island lifeline", "Coral Strait transfer",
        "Transfer relief cargo from airstrip to island clinic", "Shared transfer crew",
        15, 67391, 55, 10, 163,
        (
            Station("LAND", "Airstrip arrivals", "Receive the relief flight", (135, 540), (3, 12), (5, 9), (), "air"),
            Station("SORT", "Quayside warehouse", "Sort cartons for boat transfer", (295, 380), (2, 11), (4, 7), (1,)),
            Station("SAIL", "Island pier", "Ferry the delivery across the strait", (735, 355), (3, 13), (5, 10), (2,), "maritime"),
            Station("CLINIC", "Island clinic", "Count and release medical supplies", (875, 540), (2, 8), (3, 6), (3,)),
        ),
        "Island cargo skiff", "maritime",
        ((180, 230, 0), (295, 220, 0), (410, 290, 0), (530, 350, 0),
         (610, 250, 0), (720, 180, 0), (805, 260, 0)),
        "Reserve ferry landing", (425, 505),
        "A squall delays the reserve ferry.", "The standby ferry is released after a crew weather check.",
        "Arrival paperwork delays the flight", 22, ((21, 33), (32, 22), (46, 42), (54, 16)),
    ),
)


def timestamp(exercise, minutes):
    start = datetime(2026, 12, 25, exercise.hour, tzinfo=UTC)
    return (start + timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def point(xyz):
    return dict(zip(("x_m", "y_m", "z_m"), xyz, strict=True))


def reference(exercise, index):
    return f"{exercise.slug}-{index:02}"


def location(exercise, index):
    return f"{exercise.slug}-L{index}"


def register(ex):
    # A named initial position and its matching staff report share the same local coordinates.
    subjects = [(s.name, s.domain, (*s.xy, 0)) for s in ex.stations]
    subjects.extend([(ex.vehicle, ex.domain, ex.route[0]), (ex.reserve, ex.domain, (*ex.reserve_xy, 0))])
    records, locations, reports = [], [], []
    for index, (name, domain, xyz) in enumerate(subjects, 1):
        loc = location(ex, index)
        locations.append(dict(code=loc, name=name, **point(xyz)))
        records.append(dict(
            exercise_ref=reference(ex, index), name=name,
            record_type="transport" if index == 5 else "facility",
            kind="asset" if index == 5 else "site", domain=domain, tracks_availability=True,
            reporting_interval_min=90, in_scope=True, area=ex.slug, location=loc,
            position=point(xyz), source="FIELD" if index > 4 else "DESK",
        ))
        reports.append(report(
            ex, index, f"START-{index}", -1, f"{name} checked in for the shift.",
            observed=-2, availability="known_available", area=ex.slug, location=loc,
        ))
    area = dict(code=ex.slug, name=ex.area, locations=locations,
                boundary=[[0, 0], [1000, 0], [1000, 700], [0, 700], [0, 0]])
    return [area], records, reports


def report(ex, index, key, minute, text, *, observed=None, **values):
    return dict(
        data_origin="synthetic", source="FIELD" if index > 4 else "DESK",
        external_ref=f"{ex.slug}-{key}", shared_ref=reference(ex, index),
        observed_xt=timestamp(ex, observed if observed is not None else minute),
        received_xt=timestamp(ex, minute), summary=text, values=values,
    )


def movement(ex, waypoint, minute):
    xyz, previous = ex.route[waypoint], ex.route[waypoint - 1]
    heading = math.degrees(math.atan2(xyz[0] - previous[0], xyz[1] - previous[1]))
    moving = waypoint < len(ex.route) - 1 or xyz[2] > 0
    state = "moving" if moving else "stationary"
    text = f"{ex.vehicle} at waypoint {waypoint} of {len(ex.route)-1}."
    row = report(ex, 5, f"TRACK-{waypoint}", minute, text)
    row["position"] = dict(
        area=ex.slug, **point(xyz), orientation=dict(yaw=round(heading) % 360, pitch=0, roll=0),
        motion_state=state, unit="m",
    )
    return row


def updates(ex):
    # The reserve site really changes availability, but it never blocks either planning baseline.
    shift = [movement(ex, i, minute) for i, minute in enumerate((1, 3, 5, 7, 10), 1)]
    shift.extend([
        report(ex, 6, "HOLD", 3, ex.disruption, availability="known_unavailable", status_note=ex.disruption),
        report(ex, 6, "CLEAR", 10, ex.recovery, observed=9, availability="known_available", status_note=ex.recovery),
    ])
    shift.sort(key=lambda item: item["received_xt"])
    observed = []
    outcomes = []
    for i, (station, (minute, effort)) in enumerate(zip(ex.stations, ex.observations, strict=True), 1):
        text = f"{station.name} confirmed completion of {station.code} with {effort} staff-minutes."
        row = report(ex, i, f"DONE-{station.code}", minute + 1, text, observed=minute, status_note=text)
        observed.append(row)
        outcomes.append(dict(
            binding="active", source=row["source"], external_ref=row["external_ref"],
            activity_code=station.code, completed_xt=row["observed_xt"], staff_min=effort,
        ))
    last = max(t for t, _ in ex.observations) + 1
    observed.append(movement(ex, 6, last))
    observed.sort(key=lambda item: item["received_xt"])
    return [
        dict(data_origin="synthetic", mode="feed", name=f"{ex.area} field updates",
             effective_xt=timestamp(ex, 1), reports=shift),
        dict(data_origin="synthetic", mode="prepared", name=f"{ex.title} · observed completions",
             effective_xt=timestamp(ex, last), reports=observed, outcomes=outcomes),
    ]


def planning(ex):
    templates, standard, extra = [], [], []
    for i, step in enumerate(ex.stations, 1):
        prior = [ex.stations[j - 1].code for j in step.requires]
        templates.append(dict(
            code=step.code, name=step.work,
            modes=[dict(staff=n, duration_min=t) for n, t in (step.normal, step.surge)],
            predecessors=prior, required_refs=[reference(ex, i)], accepts_limited=False, binding=location(ex, i),
        ))
        standard.append(dict(code=step.code, staff=step.normal[0], predecessors=prior))
        extra.append(dict(code=step.code, staff=step.surge[0], predecessors=prior))
    objective = dict(
        name=ex.objective, completion=[s.code for s in ex.stations],
        deadline_xt=timestamp(ex, ex.deadline), max_staff_min=ex.budget, max_concurrent_staff=ex.staff,
    )
    options = [
        dict(name="Current plan", is_reference=True, plan=standard),
        dict(name=ex.alternative, is_reference=False, plan=extra),
    ]
    return templates, [objective], options


def cases(ex):
    # Fixed comparisons supplement the runtime's independent seeded Monte Carlo draws.
    def wait(minutes):
        return dict(kind="duration", code=ex.stations[0].code, minutes=minutes)

    staffing = dict(kind="headcount", people=max(3, ex.staff - 3))
    return [dict(name=f"{ex.area} contingencies", cases=[
        dict(name="No disruption", changes=[wait(0)]),
        dict(name="Late shift handover", changes=[wait(ex.delay // 3)]),
        dict(name=ex.stress, changes=[wait(ex.delay)]),
        dict(name="Reduced crew", changes=[staffing]),
        dict(name="Delay with reduced crew", changes=[wait(ex.delay + 5), staffing]),
    ])]


def documents(ex):
    contexts = {"LIFT": "air_defence", "RUNWAY": "air_defence", "REEF": "fleet_maritime", "DOCK": "fleet_maritime"}
    exercise = dict(
        code=f"EX-{ex.slug}-01", name=ex.title, version=VERSION,
        context=contexts.get(ex.slug, "corps_division"), data_origin="synthetic",
        clock_xt=timestamp(ex, 0), scenario_seed=ex.seed, horizon_min=60,
        pause_points=[timestamp(ex, minute) for minute in (5, 10)],
    )
    sources = [
        dict(code="DESK", name=f"{ex.area} dispatch", source_type="staff"),
        dict(code="FIELD", name=f"{ex.area} field team", source_type="staff"),
    ]
    areas, records, reports = register(ex)
    activities, objectives, options = planning(ex)
    return dict(
        exercise=exercise, areas=areas, records=records, sources=sources, reports=reports,
        activities=activities, objectives=objectives, options=options, cases=cases(ex),
        events=[], updates=updates(ex),
    )


def serialize(data):
    # Keep one logical record per line for small reviewable fixture diffs.
    def line(item):
        return json.dumps(item, ensure_ascii=False, allow_nan=False, separators=(",", ":"))

    if isinstance(data, list) and data:
        return "[\n  " + ",\n  ".join(line(item) for item in data) + "\n]\n"
    return line(data) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Regenerate this collection's package data")
    args = parser.parse_args()
    errors = []
    for ex in EXERCISES:
        data = documents(ex)
        folder = ROOT / data["exercise"]["code"]
        if folder.is_symlink() or folder.is_junction() or folder.resolve().parent != ROOT.resolve():
            raise ValueError(f"Use a local fixture directory for {ex.slug}.")
        if args.write:
            folder.mkdir(exist_ok=True)
        for key, value in data.items():
            path = folder / f"{key}.json"
            if path.is_symlink() or path.is_junction():
                raise ValueError(f"Unexpected fixture link at {path}.")
            content = serialize(value).encode("utf8")
            if args.write:
                path.write_bytes(content)
            elif not path.is_file() or path.read_bytes().replace(b"\r\n", b"\n") != content:
                errors.append(str(path.relative_to(ROOT)))
    if errors:
        parser.error("Missing or changed fixture data: " + ", ".join(errors))
    print(f"{'Generated' if args.write else 'Verified'} {len(EXERCISES)} readiness packages.")


if __name__ == "__main__":
    main()
