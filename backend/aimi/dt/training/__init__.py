"""Release-pinned, original offline scenes and the separately approved receipt branch."""

from aimi.dt.yard import digest

LEGACY = {
    "EX-AIR-01": "be4d5edbc208b08e5df4b2292015b8949603d3b1d55dd38c9d980de14f3f6cb6",
    "EX-PORT-01": "6783d282dc1b3595a92a14e574aba9f703b96b8fd2d226ab40e70156b6909751",
}
PINNED = {
    "EX-AIR-01": "318e6e0e1551d66a309cc06b36aeda7e1dfd81452fab1344ab8cb38e7449ccbc",
    "EX-PORT-01": "736f8b8c764fd831ea6ddff05b198b02daecfba15d644af2f8efa4e90edd594b",
}
BY_VERSION = {"1.0.0": LEGACY, "1.1.0": PINNED}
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
    revision = package["exercise"]["version"]
    accepted = BY_VERSION.get(revision, {})
    if (
        manifest["format_version"] != "2.4"
        or set(manifest["files"]) != {name + ".json" for name in package}
        or code not in accepted
        or digest(package) != accepted[code]
    ):
        raise ValueError("Unrecognised local training package or revision.")
