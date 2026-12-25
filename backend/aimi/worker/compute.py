"""Importable pure computations for spawn-based process pools."""

import json


def evaluate(kind: str, payload_json: str) -> int:
    """Phase 0 probe. Domain computations will register in subsequent waves."""
    if kind != "probe":
        raise ValueError("Unsupported task")
    values = json.loads(payload_json)["values"]
    if type(values) is not list or not all(type(x) is int for x in values):
        raise ValueError("Invalid probe input")
    return sum(values)
