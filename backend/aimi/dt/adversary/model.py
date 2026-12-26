"""A bounded local behaviour tree for a fictional competing service queue.

Model files are data, never scripts. The runner has no network, database, report
writer, story, option, position, actor hierarchy or decision interface.
"""

import hashlib
import json
from pathlib import Path
from typing import Literal

from pydantic import Field, ValidationError

from aimi.core.http import Strict

from ..picture.common import checksum, iso
from .models import Action, ContentionConfig, ContentionPackage

ENGINE = "contention-tree-1"
ACTIVE_VERSION = "1.1.0"
ROOT = Path(__file__).with_name("packages")
PINS = {
    "1.0.0": "92c255c428db17be8bfd98595be7b58d64f246736a7c3949ee2e2b643fbad1f0",
    "1.1.0": "582e43b4baca73988d03813d3731950b8f45a6b350bee1e4efa31b2562f5ef19",
}
MINUTE = 60_000


class ModelUnavailable(ValueError):
    pass


class Branch(Strict):
    all: list[list[str | int]] = Field(min_length=1, max_length=4)
    action: Action
    reason: str = Field(min_length=3, max_length=240)


class Selector(Strict):
    selector: list[Branch] = Field(min_length=1, max_length=8)


class Package(ContentionPackage):
    schema_version: Literal[1]
    inputs: list[str]
    tree: Selector

    def metadata(self):
        return self.model_dump(exclude={"schema_version", "inputs", "tree"})


class Observation(Strict):
    exercise_ref: str = Field(min_length=1, max_length=160)
    availability: Literal["known_available", "known_limited", "known_unavailable", "unknown"]
    observed_xt: int | None
    received_xt: int | None
    expires_xt: int | None
    receipt_seq: int | None
    conflicting: bool
    basis: Literal["recorded"]


class Snapshot(Strict):
    data_origin: Literal["synthetic"]
    baseline_xt: int
    baseline_sha256: str = Field(pattern="^[0-9a-f]{64}$")
    package_sha256: str = Field(pattern="^[0-9a-f]{64}$")
    model: ContentionPackage
    config: ContentionConfig
    observations: list[Observation] = Field(min_length=1, max_length=10000)


def load(version: str | None = None) -> Package:
    version = ACTIVE_VERSION if version is None else version
    if version not in PINS:
        raise ModelUnavailable("Unsupported local model revision")
    path = ROOT / (version + ".json")
    try:
        if ROOT.is_symlink() or path.is_symlink() or not path.is_file() or path.stat().st_size > 32768:
            raise ModelUnavailable("Model unavailable")
        raw = path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        if digest != PINS[version]:
            raise ModelUnavailable("Package digest mismatch")
        source = json.loads(raw)
        if not isinstance(source, dict) or "model_sha256" in source:
            raise ModelUnavailable("Unexpected package")
        item = Package.model_validate(dict(**source, model_sha256=digest))
    except (ValueError, OSError, TypeError) as exc:
        raise ModelUnavailable("Pinned local model unavailable or invalid") from exc
    if (
        item.model_version != version
        or item.engine_version != ENGINE
        or item.inputs != ["waiting", "available"]
        or not item.origin.strip()
        or not item.usage_rights.strip()
        or not item.limitations.strip()
        or {b.action for b in item.tree.selector} != {"wait", "idle", "submit_one", "submit_pair"}
    ):
        raise ModelUnavailable("Unsupported package schema or provenance")
    for branch in item.tree.selector:
        for term in branch.all:
            if (
                len(term) != 3
                or term[0] not in item.inputs
                or term[1] not in ("eq", "gte")
                or type(term[2]) is not int
                or not 0 <= term[2] <= 10000
            ):
                raise ModelUnavailable("Unsupported tree node")
    return item


def read_snapshot(data: dict) -> tuple[Snapshot, Package]:
    try:
        snapshot = Snapshot.model_validate(data)
    except ValidationError as error:
        raise ValueError("Invalid frozen evidence") from error
    tree = load(snapshot.model.model_version)
    if tree.metadata() != snapshot.model.model_dump():
        raise ModelUnavailable("The pinned model no longer matches the evidence")
    ids = set()
    receipts = set()
    for item in snapshot.observations:
        if item.exercise_ref in ids:
            raise ValueError("Duplicate service record")
        ids.add(item.exercise_ref)
        if item.observed_xt is None:
            if (
                item.received_xt is not None
                or item.expires_xt is not None
                or item.receipt_seq is not None
                or item.availability != "unknown"
            ):
                raise ValueError("Incomplete observation")
            continue
        if (
            item.receipt_seq is None
            or item.receipt_seq < 1
            or item.receipt_seq in receipts
            or item.received_xt is None
            or item.expires_xt is None
            or not item.observed_xt <= item.received_xt <= snapshot.baseline_xt
            or item.expires_xt < item.observed_xt
        ):
            raise ValueError("Invalid observation time or receipt")
        receipts.add(item.receipt_seq)
    if not receipts:
        raise ValueError("No input observations")
    return snapshot, tree


def choose(tree: Package, waiting: int, available: int) -> Branch:
    state = {"waiting": waiting, "available": available}
    for node in tree.tree.selector:
        if all((state[key] == value if op == "eq" else state[key] >= value) for key, op, value in node.all):
            return node
    raise ModelUnavailable("No matching tree node")


def simulate(data: dict) -> dict:
    snapshot, tree = read_snapshot(data)
    waiting = snapshot.config.waiting
    trace = []
    for offset in range(snapshot.config.duration_min):
        at = snapshot.baseline_xt + offset * MINUTE
        if offset:
            waiting += snapshot.config.arrivals_per_minute
        available = sum(
            item.availability == "known_available"
            and not item.conflicting
            and item.expires_xt is not None
            and item.expires_xt >= at
            for item in snapshot.observations
        )
        branch = choose(tree, waiting, available)
        served = {"idle": 0, "wait": 0, "submit_one": 1, "submit_pair": 2}[branch.action]
        if not 0 <= served <= min(available, waiting):
            raise ModelUnavailable("Inconsistent service count")
        trace.append(
            dict(
                instant_xt=iso(at),
                waiting=waiting,
                available=available,
                excluded=len(snapshot.observations) - available,
                action=branch.action,
                served=served,
                remaining=waiting - served,
                reason=branch.reason,
                basis="ai_simulation",
            )
        )
        waiting -= served
    return dict(trace=trace, input_sha256=checksum(data), result_sha256=checksum(trace))
