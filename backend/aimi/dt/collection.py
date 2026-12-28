"""Stable codes and record bindings for the ten bundled readiness exercises."""

SLUGS = ("TRAIL", "BRIDGE", "LIFT", "RUNWAY", "REEF", "DOCK", "DEPOT", "FLOOD", "FIRE", "ISLAND")
CODES = tuple(f"EX-{slug}-01" for slug in SLUGS)


def activity_bindings(db, generation, code, library):
    if code == "EX-NORTH-01":
        return {"INSPECT": "HALL", "EQUIP": "EQUIPMENT", "REPORT": "COORDINATION"}
    generated = code.startswith("EX-AI-")
    if code not in CODES and not generated:
        return {}
    # Read the registered location in this generation. Never infer it from
    # the order of a proposed plan, or carry one from another exercise.
    locations = dict(
        db.execute(
            """SELECT e.exercise_ref,l.code FROM dt_entity e
           JOIN dt_location l ON l.id=e.registered_location_id
           JOIN dt_area a ON a.id=l.area_id AND a.exercise_id=e.exercise_id
           WHERE e.exercise_id=? AND e.in_scope=1""",
            (generation,),
        )
    )
    if generated:
        # Generated actions also require supplies and roster members. Bind only
        # the action's own registered station, independent of sorted resource IDs.
        return {
            key: locations[ref]
            for n in range(1, 4)
            if (key := f"ACTION-{n}") in library
            for ref in library[key]["required_refs"]
            if ref.endswith(f"-0{n}") and locations.get(ref) == f"{ref[:-3]}-L{n}"
        }
    return {
        key: locations[refs[0]]
        for key, template in library.items()
        if len(refs := template["required_refs"]) == 1 and refs[0] in locations
    }
