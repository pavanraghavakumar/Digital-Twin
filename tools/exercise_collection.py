"""Build ten offline, fictional defence readiness exercises from their training definitions.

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
VERSION = "1.1.0"
Point = tuple[int, int, int]

# Public exercise codes, location bindings, task identifiers and all numerical
# inputs are retained across revisions. Only the new packages carry this brief.
TRAINING = {
    "TRAIL": ("land", "Compare vehicle checklists with workshop tags."),
    "BRIDGE": ("land", "Review the pier and deck inspection sheets."),
    "LIFT": ("air", "Match kit serials to the aircrew register."),
    "RUNWAY": ("air", "Reconcile lighting and surface inspection logs."),
    "REEF": ("maritime", "Check launch and safety equipment logs."),
    "DOCK": ("maritime", "Match sling certificates to received workshop stores."),
    "DEPOT": ("logistics", "Compare seal and temperature records."),
    "FLOOD": ("equipment", "Compare pump identifiers against drying and test logs."),
    "FIRE": ("equipment", "Check the crew register and equipment inspection dates."),
    "ISLAND": ("multi-domain", "Reconcile training kit counts across all three desks."),
}


def instructions(ex):
    return (
        f"Fictional defence readiness exercise at {ex.area}. "
        f"Start the feed and inspect the {ex.reserve.lower()} at the five-minute pause. "
        f"{TRAINING[ex.slug][1]} "
        f"Capture a baseline and compare Current plan with {ex.alternative} against the "
        f"{ex.deadline}-minute deadline and {ex.budget} staff-minute limit. "
        "Resume to the ten-minute pause to check the recovery report. "
        "After independent approval, start the selected exercise attempt and apply the "
        "prepared training observations. Compare those receipts with the saved projection."
    )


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
        "TRAIL", "Granite motor pool", "Granite Army training park",
        "Verify Army training vehicles for the workshop handover", "Parallel Army workshop inspections",
        6, 48107, 46, 7, 106,
        (
            Station("SURVEY", "Vehicle inspection lane", "Review the Army vehicle inspection sheets", (150, 165), (2, 14), (4, 9), ()),
            Station("LOAD", "Workshop tool cage", "Match tool cases to the workshop inventory", (255, 465), (2, 12), (3, 9), ()),
            Station("ESCORT", "Driver training checkpoint", "Compare vehicle and driver safety records", (610, 380), (2, 12), (3, 9), (1, 2)),
            Station("RELEASE", "Motor pool duty office", "Sign the workshop shift register", (870, 570), (1, 6), (2, 4), (3,)),
        ),
        "Army workshop truck", "land",
        ((80, 270, 0), (185, 300, 0), (315, 280, 0), (420, 410, 0),
         (565, 490, 0), (720, 445, 0), (860, 475, 0)),
        "Spare inspection bay", (455, 580),
        "A missing service tag closes the spare inspection bay.", "The Army workshop supervisor verifies the replacement tag and reopens the bay.",
        "A replacement service tag delays inspection", 15, ((23, 26), (21, 22), (36, 26), (42, 6)),
    ),
    Exercise(
        "BRIDGE", "Willow engineer school", "Willow engineer training ground",
        "Complete the Army engineer school bridge safety review", "Concurrent engineer safety checks",
        7, 52619, 48, 8, 121,
        (
            Station("PIER", "School pier inspection post", "Check the training pier inspection dates", (355, 240), (2, 10), (4, 7), ()),
            Station("DECK", "Practice deck office", "Review the deck safety log", (495, 430), (2, 15), (4, 10), (1,)),
            Station("RAMP", "Ramp inspection bay", "Verify the ramp condition report", (695, 270), (2, 13), (4, 8), (1,)),
            Station("REOPEN", "Engineer school control desk", "Record the bridge exercise safety review", (895, 490), (1, 8), (2, 5), (2, 3)),
        ),
        "Engineer school shuttle", "land",
        ((75, 325, 0), (195, 335, 0), (330, 350, 0), (480, 350, 0),
         (635, 350, 0), (775, 370, 0), (900, 385, 0)),
        "Practice ramp", (300, 565),
        "Standing water closes the practice ramp.", "The school safety officer checks the drained practice ramp and records its return.",
        "A damp inspection sheet needs a second review", 17, ((21, 22), (37, 32), (33, 24), (44, 7)),
    ),
    Exercise(
        "LIFT", "Summit aviation support", "Summit aviation training valley",
        "Hand over inspected aircrew safety kits at the training pad", "Split aircrew kit inspection",
        8, 79517, 49, 6, 115,
        (
            Station("TRIAGE", "Aircrew equipment office", "Classify aircrew kit service records", (125, 240), (1, 11), (2, 7), ()),
            Station("PACK", "Flight safety kit bench", "Verify the kit contents and seals", (270, 500), (2, 14), (4, 9), ()),
            Station("FLY", "Aviation school training pad", "Check the training pad receipt against kit serials", (700, 445), (3, 14), (4, 11), (1, 2), "air"),
            Station("HANDOVER", "Aircrew stores office", "Confirm the safety kit handover", (888, 530), (2, 7), (3, 5), (3,)),
        ),
        "Aircrew training helicopter", "air",
        ((115, 370, 0), (205, 350, 34), (350, 295, 85), (495, 355, 120),
         (630, 475, 92), (740, 570, 35), (790, 445, 0)),
        "Reserve training pad", (520, 140),
        "Cloud covers the reserve training pad.", "The school duty officer logs improved visibility and restores the reserve pad.",
        "A kit serial mismatch extends the manifest review", 16, ((20, 10), (25, 30), (40, 45), (48, 16)),
    ),
    Exercise(
        "RUNWAY", "Kestrel airbase readiness", "Kestrel military airfield",
        "Verify the airbase training runway maintenance record", "Separate airbase inspection shifts",
        9, 19357, 47, 9, 130,
        (
            Station("SWEEP", "Airbase surface team", "Reconcile the training runway sweep log", (165, 220), (3, 16), (5, 11), ()),
            Station("LIGHTS", "Runway lighting workshop", "Review the lamp test and cover records", (350, 470), (2, 13), (4, 9), ()),
            Station("INSPECT_STRIP", "Airbase inspection apron", "Check surface and lighting records together", (655, 210), (2, 12), (3, 9), (1, 2)),
            Station("RETURN", "Duty engineering desk", "File the airbase maintenance handover", (865, 495), (1, 6), (2, 4), (3,), "air"),
        ),
        "Airbase training aircraft", "air",
        ((90, 350, 0), (210, 350, 0), (395, 350, 8), (560, 350, 35),
         (735, 350, 75), (890, 350, 95), (925, 225, 110)),
        "Lighting service lane", (440, 100),
        "A loose light cover closes the service lane.", "The maintenance instructor signs the completed cover check and reopens the lane.",
        "A second surface inspection is requested", 18, ((26, 48), (22, 24), (40, 28), (46, 6)),
    ),
    Exercise(
        "REEF", "Shoal naval school", "Shoal naval training basin",
        "Confirm naval training launch readiness at the school pier", "Parallel naval school inspections",
        10, 83153, 50, 7, 125,
        (
            Station("SOUNDING", "Launch inspection office", "Check the naval training launch service log", (145, 160), (1, 12), (2, 8), (), "maritime"),
            Station("CHECK_BUOYS", "Cadet safety stores", "Verify buoyancy aid inspection dates", (360, 485), (2, 14), (4, 9), (), "maritime"),
            Station("TRANSIT", "School boatyard", "Reconcile equipment and launch readiness sheets", (635, 305), (3, 14), (4, 11), (1, 2), "maritime"),
            Station("MOOR", "Instructor handover pier", "Record the instructor handover at the pier", (880, 545), (2, 9), (3, 7), (3,), "maritime"),
        ),
        "Naval school launch", "maritime",
        ((65, 295, 0), (205, 385, 0), (340, 320, 0), (450, 175, 0),
         (600, 160, 0), (765, 295, 0), (850, 430, 0)),
        "Cadet berth", (600, 560),
        "Spray closes the cadet berth.", "A naval school instructor records safe conditions at the cadet berth.",
        "An unsigned service log needs an instructor review", 19, ((22, 12), (24, 28), (40, 48), (48, 16)),
    ),
    Exercise(
        "DOCK", "Tern naval dockyard", "Tern navy maintenance yard",
        "Accept inspected maintenance stores at the naval dockyard", "Separate dockyard inspection teams",
        11, 21059, 51, 8, 154,
        (
            Station("FENDERS", "Naval yard berth office", "Review the naval yard fender inspection", (180, 500), (2, 13), (4, 8), (), "maritime"),
            Station("SLINGS", "Certified lifting gear store", "Reconcile lifting sling certificate numbers", (380, 570), (2, 15), (4, 10), ()),
            Station("UNLOAD", "Maintenance stores quay", "Check the ferry receipt for workshop spares", (675, 495), (3, 16), (5, 11), (1, 2), "maritime"),
            Station("RECEIVE", "Navy inventory office", "Confirm the dockyard inventory handover", (890, 595), (2, 8), (3, 6), (3,)),
        ),
        "Navy yard ferry", "maritime",
        ((75, 105, 0), (240, 120, 0), (395, 180, 0), (555, 230, 0),
         (720, 260, 0), (800, 330, 0), (710, 385, 0)),
        "Secondary berth", (365, 350),
        "A damaged fender closes the secondary berth.", "The dockyard inspector records the replacement fender and releases the berth.",
        "A second fender certificate needs review", 21, ((23, 26), (26, 32), (43, 51), (52, 18)),
    ),
    Exercise(
        "DEPOT", "Cedar defence stores", "Cedar defence supply park",
        "Verify temperature-controlled defence spares at depot handover", "Independent spares and seal checks",
        12, 91571, 45, 6, 100,
        (
            Station("PRECOOL", "Spares cooling bay", "Check the defence spares cooling record", (170, 460), (2, 11), (3, 8), ()),
            Station("VERIFY", "Depot issue office", "Verify seal numbers against the depot manifest", (335, 170), (1, 12), (3, 6), ()),
            Station("TRANSFER", "Controlled stores transfer bay", "Reconcile the sealed container receipts", (645, 435), (2, 13), (4, 8), (1, 2)),
            Station("STORE", "Temperature-controlled store", "Sign the spares temperature register", (890, 235), (1, 8), (2, 6), (3,)),
        ),
        "Defence stores van", "land",
        ((80, 310, 0), (220, 330, 0), (350, 390, 0), (480, 265, 0),
         (605, 235, 0), (720, 320, 0), (875, 390, 0)),
        "Reserve cooling cabinet", (485, 540),
        "The reserve cooling cabinet loses power.", "A depot technician confirms that the reserve cabinet is back within its training limits.",
        "A repeated cooling check extends the inspection", 14, ((21, 22), (23, 13), (38, 30), (47, 9)),
    ),
    Exercise(
        "FLOOD", "Alder pump readiness", "Alder Army training grounds",
        "Verify the Army training base pump sets after a flood drill", "Parallel pump and drying checks",
        13, 53629, 52, 9, 162,
        (
            Station("REGISTER", "Army pump register desk", "Match pump set identifiers to the drill register", (130, 500), (2, 15), (4, 10), ()),
            Station("STAGE", "Drying and service yard", "Check the equipment drying log", (245, 170), (3, 14), (5, 10), ()),
            Station("EVACUATE", "Base inspection workshop", "Verify the pump transfer and test records", (610, 400), (3, 17), (5, 11), (1, 2)),
            Station("REUNITE", "Pump stores office", "Reconcile inspected pump sets at handover", (900, 565), (1, 8), (2, 6), (3,)),
        ),
        "Army maintenance utility vehicle", "land",
        ((70, 360, 0), (200, 345, 0), (345, 245, 0), (505, 230, 0),
         (675, 260, 0), (755, 415, 0), (875, 450, 0)),
        "Reserve pump bench", (400, 525),
        "Water reaches the reserve pump bench.", "An Army instructor verifies the drying record and reopens the reserve bench.",
        "A pump identifier needs a second register check", 20, ((26, 32), (24, 42), (44, 54), (53, 9)),
    ),
    Exercise(
        "FIRE", "Juniper fire readiness", "Juniper military fire school",
        "Check military airfield fire equipment before crew handover", "Parallel equipment inspection crews",
        14, 41077, 53, 8, 144,
        (
            Station("AIR_CHECK", "Airfield fire safety office", "Verify air cylinder inspection dates", (120, 155), (1, 12), (3, 7), ()),
            Station("WATER", "Fire equipment service bay", "Compare water carrier and hose service logs", (370, 485), (3, 15), (4, 12), ()),
            Station("MARK_ROUTE", "Crew inspection point", "Mark inspected equipment on the crew register", (560, 180), (2, 16), (4, 11), (1,)),
            Station("OPEN_SHELTER", "Duty crew shelter", "Complete the duty crew equipment handover", (875, 510), (2, 11), (3, 8), (2, 3)),
        ),
        "Airfield training water carrier", "land",
        ((80, 315, 0), (215, 410, 0), (345, 315, 0), (490, 385, 0),
         (640, 395, 0), (750, 265, 0), (905, 380, 0)),
        "Reserve equipment bay", (645, 580),
        "A failed hose check closes the reserve equipment bay.", "The military fire school instructor records the replacement hose inspection.",
        "A cylinder date discrepancy extends the inspection", 23, ((23, 13), (25, 45), (42, 38), (53, 22)),
    ),
    Exercise(
        "ISLAND", "Coral joint handover", "Coral joint training station",
        "Reconcile the joint air, land and naval training equipment registers", "Joint inventory review team",
        15, 67391, 55, 10, 163,
        (
            Station("LAND", "Aviation training stores", "Check the aircrew training kit register", (135, 540), (3, 12), (5, 9), (), "air"),
            Station("SORT", "Army training stores", "Match the Army training inventory to the handover", (295, 380), (2, 11), (4, 7), (1,)),
            Station("SAIL", "Naval school pier", "Reconcile the naval training equipment receipt", (735, 355), (3, 13), (5, 10), (2,), "maritime"),
            Station("CLINIC", "Joint equipment clinic", "Record discrepancies across the three registers", (875, 540), (2, 8), (3, 6), (3,)),
        ),
        "Joint training launch", "maritime",
        ((180, 230, 0), (295, 220, 0), (410, 290, 0), (530, 350, 0),
         (610, 250, 0), (720, 180, 0), (805, 260, 0)),
        "Reserve training landing", (425, 505),
        "A squall pauses the reserve landing inspection.", "The joint safety desk resumes the reserve landing inspection after the squall.",
        "The aircrew register requires a second signature", 22, ((21, 33), (32, 22), (46, 42), (54, 16)),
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
            ex, index, f"START-{index}", -1,
            instructions(ex) if index == 1 else f"{name} checked in for the training shift.",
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
        text = f"{station.name} recorded {effort} staff-minutes for the exercise task “{station.work}”."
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
        dict(data_origin="synthetic", mode="prepared", name=f"{ex.title} · synthetic training observations",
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
        training_domain=TRAINING[ex.slug][0], instructions=instructions(ex),
        clock_xt=timestamp(ex, 0), scenario_seed=ex.seed, horizon_min=60,
        pause_points=[timestamp(ex, minute) for minute in (5, 10)],
    )
    sources = [
        dict(code="DESK", name=f"{ex.area} duty instructor", source_type="staff"),
        dict(code="FIELD", name=f"{ex.area} training observers", source_type="staff"),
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
