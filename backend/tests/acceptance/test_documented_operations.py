"""The operations in the v2.4 plan must remain available to offline clients."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def shape(path):
    # Placeholder names differ between the examples and the generated client.
    return re.sub(r"{\w+}", "{}", path)


def test_plan_methods_paths_and_query_parameters():
    plan = (ROOT / "documentation/IMPLEMENTATION_PLAN_Digital_Twin_v2.4_FINAL.md").read_text("utf8")
    contract = json.loads((ROOT / "contracts/openapi.json").read_bytes())
    routes = {shape(path): methods for path, methods in contract["paths"].items()}
    examples = re.findall(r"\b(GET|POST|PATCH|DELETE|PUT) (/[-\w/.{}?=&]+)", plan)
    assert ("GET", "/areas/{aid}/layers") in examples
    for method, template in examples:
        path, _, query = template.partition("?")
        # Section 5 is exercise relative. The public /health alias also has
        # its own access-matrix test and shares the API health handler.
        if path != "/health" and not path.startswith(("/auth/", "/admin/", "/dt/")):
            path = "/dt/exercises/{xid}" + path
        operation = routes.get(shape("/api/v1" + path), {}).get(method.lower())
        assert operation, (method, template)
        supported = {p["name"] for p in operation.get("parameters", []) if p["in"] == "query"}
        keys = {part.partition("=")[0] for part in query.split("&") if part}
        assert keys <= supported, (template, keys - supported)
