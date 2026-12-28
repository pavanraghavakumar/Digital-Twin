"""Importable pure computations for spawn-based process pools."""

import json


def evaluate(kind: str, payload_json: str) -> int | dict:
    """Execute the frozen payload without opening the store in a child process."""
    if kind == "dt.advice":
        from aimi.dt.options.automatic import evaluate as advise

        return advise(payload_json)
    if kind == "dt.adversary":
        from aimi.dt.adversary.jobs import evaluate as model

        return model(payload_json)
    if kind == "dt.run":
        from aimi.dt.simulation.jobs import evaluate as simulate

        return simulate(payload_json)
    if kind != "probe":
        raise ValueError("Unsupported task")
    values = json.loads(payload_json)["values"]
    if type(values) is not list or not all(type(x) is int for x in values):
        raise ValueError("Invalid probe input")
    return sum(values)
