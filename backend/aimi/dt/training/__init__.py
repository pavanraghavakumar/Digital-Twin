"""Release-pinned, original offline scenes and the separately approved receipt branch."""

from aimi.dt.yard import digest

PINNED = {
    "EX-AIR-01": "be4d5edbc208b08e5df4b2292015b8949603d3b1d55dd38c9d980de14f3f6cb6",
    "EX-PORT-01": "6783d282dc1b3595a92a14e574aba9f703b96b8fd2d226ab40e70156b6909751",
}
APPROVED_SERVICE = {
    "name": "Service crew of four",
    "activities": [
        {
            "activity_code": "SERVICE",
            "staff": 4,
            "completed_min": 22,
            "receipt_min": 22,
            "staff_min": 88,
            "shared_ref": "BERTH-01",
        }
    ],
}


def validate_training(scene, content, manifest):
    """Pin all authored content, including geometry, actor bindings, timings, updates and inputs.

    A replacement manifest is not sufficient to publish a changed scenario as a known revision.
    Compare parsed content to tolerate source checkout line endings and JSON whitespace only.
    """
    package = {**content, "scene": scene}
    code = package["exercise"]["code"]
    if (
        manifest["format_version"] != "2.4"
        or set(manifest["files"]) != {name + ".json" for name in package}
        or code not in PINNED
        or digest(package) != PINNED[code]
    ):
        raise ValueError("Unrecognised local training package or revision.")
