"""Compare actual validated placements with the versioned minimum cast, one owner per family."""

from collections import Counter
from hashlib import sha256
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field

from .contracts import Category, Digest, Identity
from .export import Key, Label, Record
from .validation import PRESETS, AssetError, measure, parse, validate_package

DOMAINS = {
    "land": ("EX-YARD-01", "glass-yard"),
    "air": ("EX-AIR-01", "cloud-field"),
    "harbour": ("EX-PORT-01", "blue-quay"),
}
TOTALS = {
    "EX-YARD-01": {
        "people": 14,
        "vehicles": 12,
        "buildings": 10,
        "equipment": 15,
        "facilities": 1,
        "terrain": 1,
    },
    "EX-AIR-01": {"people": 8, "aircraft": 8, "equipment": 12, "facilities": 11, "inset": 1},
    "EX-PORT-01": {"people": 8, "vessels": 8, "deck_aircraft": 1, "facilities": 13, "terrain": 1},
    "EX-LANTERN-01": {"people": 8, "vehicles": 4},
}


class Plan(Record):
    owner: Label
    groups: dict[Category, dict[Key, Annotated[int, Field(gt=0, le=100)]]]


class Plans(Record):
    data_origin: Literal["synthetic"]
    version: Literal["1.0.0"]
    plans: dict[Key, Plan]


def identity(domain):
    exercise, area = DOMAINS[domain]
    return Identity(
        data_origin="synthetic",
        package=exercise + "-ART",
        revision="1.0.0",
        exercise=exercise,
        scene_id=area + "-01",
        area=area,
        domain=domain,
    )


def inventory(library, trial):
    requirements = (library / "requirements-v1.json").read_bytes()
    plans = parse(requirements, Plans, "requirements")
    totals = {
        ex: {name: sum(families.values()) for name, families in plan.groups.items()}
        for ex, plan in plans.plans.items()
    }
    if totals != TOTALS:
        raise AssetError(f"Incorrect minimum counts {totals}")
    rows = {}
    for ex, plan in plans.plans.items():
        for category, group in plan.groups.items():
            for family, count in group.items():
                rows[(ex, category, family)] = dict(
                    exercise=ex,
                    owner=plan.owner,
                    category=category,
                    family=family,
                    expected=count,
                    present=0,
                    tested=0,
                    approved=0,
                    proxy_only=0,
                    missing=count,
                    instances=[],
                )
    manifests = {}
    budgets = {}
    proofs = {(row["domain"], row["key"], row["level"]): row for row in trial["rows"]}
    if (
        trial["data_origin"] != "synthetic"
        or trial["review"] != "automated only"
        or set(trial["manifests"]) != DOMAINS.keys()
    ):
        raise AssetError("Browser trial must cover the three synthetic domains without production claims")
    if trial["external_requests"] != 0 or len(proofs) != len(trial["rows"]):
        raise AssetError("Trial must be offline with one record per export")
    for domain in DOMAINS:
        root = library / domain
        package = validate_package(root, expected=identity(domain))
        manifests[domain] = sha256((root / "manifest.json").read_bytes()).hexdigest()
        if trial["manifests"].get(domain) != manifests[domain]:
            raise AssetError(f"{domain} browser trial predates this manifest")
        budgets[domain] = {preset: measure(package, preset) for preset in PRESETS}
        exports = {}
        for model in package.families.values():
            variants = {}
            for name, level in model.levels.items():
                proof = proofs.pop((domain, model.model_key, name), None)
                if (
                    not proof
                    or proof["triangles"] != level.triangles
                    or proof["calls"] != level.draw_calls
                    or proof["clips"] != ([] if name == "proxy" else list(model.clips))
                    or proof["materials"] != sorted(level.materials)
                    or proof["texture_edge"] != level.texture_edge
                    or sorted(proof["anchors"]) != sorted(model.anchors)
                    or trial["source_sha256"].get(f"{domain}/{level.path}") != level.sha256
                ):
                    raise AssetError(f"{domain}/{model.model_key}/{name} missing or stale browser trial")
                variants[name] = dict(path=level.path, bytes=level.bytes, sha256=level.sha256)
            exports[model.model_key] = variants
        for actor in package.scene.actors:
            model = package.families[actor.model_key]
            row = rows.get((actor.exercise, model.category, model.family))
            if not row or row["owner"] != model.owner:
                raise AssetError(f"{actor.actor_key} is outside registered ownership or family")
            variants = exports[model.model_key]
            row["present"] += 1
            row["missing"] = max(0, row["expected"] - row["present"])
            row["tested"] += int(not model.proxy_only)
            row["proxy_only"] += int(model.proxy_only)
            row["instances"].append(
                dict(
                    actor=actor.actor_key,
                    role=actor.role,
                    exercise_ref=actor.exercise_ref,
                    package=actor.package,
                    scene=actor.scene_id,
                    area=actor.area,
                    model=actor.model_key,
                    revision=model.revision,
                    source=model.source,
                    rights=model.usage_rights,
                    levels=variants,
                    basis=actor.basis,
                    bindings=actor.model_dump(mode="json")["bindings"],
                    test_id=actor.test_id,
                    automated_trial="proxy only" if model.proxy_only else "offline GLB and rig checks",
                    approval=actor.approval,
                )
            )
    if proofs:
        raise AssetError("Browser trial contains orphan export rows")
    summary = Counter()
    for row in rows.values():
        for field in ("expected", "present", "missing", "tested", "proxy_only", "approved"):
            summary[field] += row[field]
    return dict(
        data_origin="synthetic",
        version=plans.version,
        requirements_sha256=sha256(requirements).hexdigest(),
        manifests=manifests,
        summary=dict(summary),
        minimum_by_exercise=totals,
        separate_readiness=dict(
            exercise="EX-NORTH-01",
            owner="Application lead",
            areas=3,
            records=10,
            contribution_from_visual_actors=0,
        ),
        budgets=budgets,
        families=list(rows.values()),
        review=dict(status="pending", role="Asset lead", reviewer=None, reviewed_at=None, release="hold"),
    )


class InventoryReceipt(Record):
    """A named review of this exact diff. Authenticity belongs to the human review process."""

    role: Literal["Asset lead"]
    reviewer: Label
    reviewed_at: AwareDatetime
    register_sha256: Digest
    scope: Literal["inventory-only"]
    decision: Literal["reviewed-with-gaps", "correction-required"]


def verify_receipt(register: bytes, receipt: bytes) -> InventoryReceipt:
    review = parse(receipt, InventoryReceipt, "asset-lead review")
    if review.register_sha256 != sha256(register).hexdigest():
        raise AssetError("Asset-lead receipt belongs to a different inventory")
    return review
