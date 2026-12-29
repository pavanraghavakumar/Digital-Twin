"""Capture, rather than copy, observed EX-VERIFY results in fresh on-disk installations."""

import json
import os
import time
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from pathlib import Path

import pytest
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_decision_path import approve, compare, setup, simulate
from test_picture import Exercise, package, stamp
from test_simulation_support import planning as planning
from test_simulation_support import run
from test_wave3 import demo as demo

from aimi.core.verification import FIXTURES, Observation, Round, pins, product, verify_observation
from aimi.dt.simulation.inputs import freeze


@pytest.fixture
def capture(tmp_path):
    inputs = json.loads((FIXTURES / "inputs.json").read_bytes())
    output = os.getenv("AIMI_ENGINEERING_CAPTURE")
    directory = Path(output) if output else tmp_path
    build = os.environ["AIMI_CAPTURE_BUILD"] if output else "test-only"
    package_digest = os.environ.get(
        "AIMI_CAPTURE_PACKAGE", sha256((FIXTURES / "inputs.json").read_bytes()).hexdigest()
    )
    started = int(os.environ.get("AIMI_CAPTURE_START", time.time_ns() // 1_000_000))

    def record(identifier, generation, measured, *, method):
        body = dict(
            criterion=identifier,
            build=build,
            generation=generation,
            package_sha256=package_digest,
            data_origin="synthetic",
            captured_at=time.time_ns() // 1_000_000,
            observed=measured,
        )
        name = identifier + ".json"
        raw = json.dumps(body, indent=2, allow_nan=False).encode() + b"\n"
        with (directory / name).open("xb") as f:
            f.write(raw)
        row = Observation(
            status="passed",
            reviewer="Automated engineering check",
            role="test process",
            generation=generation,
            preconditions="Synthetic EX-VERIFY on a disposable SQLite store",
            action=method,
            artifact=name,
            sha256=sha256(raw).hexdigest(),
        )
        report = Round(
            build=build,
            # The first six picture criteria belong to the complete feature
            # round, outside the narrower phase 3–5 planning suites.
            phase=next((p for p, checks in product.PHASES.items() if identifier in checks), 6),
            started_at=started,
            package_version=inputs["version"],
            package_sha256=package_digest,
            fixture_hashes=pins(),
            reviewers=[row.reviewer],
            observations={identifier: row},
            findings=[],
            change_requests=[],
            regressions_added=[],
            required_checks=[identifier],
        )
        verify_observation((report, directory.resolve()), identifier)
        if output:
            with (directory / (identifier + ".observation")).open("x", encoding="utf8") as f:
                f.write(row.model_dump_json())

    return inputs["inputs"], record


def test_capture_f04(planning, capture):
    x = planning
    inputs, record = capture
    config = inputs["DT-F04.A1"]
    option = x.request("/option-generations", x.conditions)["options"][0]["head"]
    body = dict(x.run_body, horizon_xt=stamp(30 + config["duration_min"]), option_version_id=option["id"])
    outcomes = []
    elapsed = []
    with ProcessPoolExecutor(max_workers=1) as pool:
        for i in range(config["repeats"]):
            before = time.perf_counter_ns()
            if i:
                item = run(x, {}, path=f"/runs/{outcomes[0]['id']}/repeat", pool=pool)
            else:
                item = run(x, body, pool=pool)
            elapsed.append((time.perf_counter_ns() - before + 999999) // 1000000)
            outcomes.append(item)
    assert len({o["id"] for o in outcomes}) == len(outcomes)
    assert all(o["represented_ms"] == config["duration_min"] * 60000 for o in outcomes)
    record(
        "DT-F04.A1",
        x.g,
        dict(
            milestones_present=all(
                bool(o["activities"]) and all(a["end_xt"] for a in o["activities"]) for o in outcomes
            ),
            outcome_present=all(
                o["status"] == "succeeded" and o["objective_met"] and o["completion_xt"] is not None
                for o in outcomes
            ),
            result_sha256=[o["result_sha256"] for o in outcomes],
            queue_inclusive_ms=elapsed,
        ),
        method="Time both POST-through-persisted-GET paths, including the process worker.",
    )
    x.step(30, 32)
    frozen = freeze(x.db, x.g, body)
    again = run(x, {}, path=f"/runs/{outcomes[0]['id']}/repeat")
    assert again["result_sha256"] == outcomes[0]["result_sha256"]
    record(
        "DT-F04.A2",
        x.g,
        dict(current=x.record()["availability"], run_input=frozen["availability"]["TF-02"]),
        method="Compare current availability after a new report against the saved baseline and rerun.",
    )


def study(runtime, modes):
    content = package()
    content["exercise"]["code"] = "EX-VERIFY"
    content.update(cases=[], events=[], updates=[])
    a = content["activities"][0]
    a.update(required_refs=[], modes=[dict(staff=staff, duration_min=duration) for staff, duration in modes])
    content["activities"] = [a]
    content["objectives"][0].update(completion=[a["code"]], deadline_xt=stamp(60))
    content["options"][0]["plan"] = [dict(code=a["code"], staff=modes[0][0], predecessors=[])]
    x = Exercise(*runtime[:2], content)
    baseline = x.request("/baselines", dict(name="Verification", assumption_ids=[]))
    x.conditions = dict(
        baseline_id=baseline["id"],
        objective_id=x.request("/objectives")["items"][0]["id"],
        horizon_xt=stamp(60),
    )
    return x


def test_capture_f05_alternatives(runtime, capture):
    inputs, record = capture
    spec = inputs["DT-F05.A1"]
    x = study(runtime, list(zip(spec["staff"], spec["duration_min"], strict=True)))
    choices = x.request("/option-generations", x.conditions)["options"]
    rows = sorted(choices, key=lambda o: o["head"]["plan"][0]["staff"])
    runs = [run(x, dict(x.conditions, option_version_id=o["head"]["id"])) for o in rows]
    record(
        "DT-F05.A1",
        x.g,
        dict(
            feasible_count=sum(r["objective_met"] for r in runs),
            durations_min=[r["staff_min"] // r["activities"][0]["staff"] for r in runs],
            staff_min=[r["staff_min"] for r in runs],
            rationales_present=all(bool(o["head"]["rationale"]["reason"]) for o in rows),
        ),
        method="Generate both non-dominated staffing modes and run each saved option.",
    )


def test_capture_f05_revision(runtime, capture):
    inputs, record = capture
    spec = inputs["DT-F05.A2"]
    x = study(runtime, [(3, spec["required_staff_min"] // 3), (2, spec["required_staff_min"] // 2)])
    shortage = x.request("/option-generations", dict(x.conditions, max_staff_min=spec["limit_staff_min"]))
    assert shortage["result"] == "infeasible"
    short = shortage["shortfall"]
    draft = x.request(
        "/options", dict(name="Independent copy", plan=x.request("/options")["items"][0]["head"]["plan"])
    )
    revised = x.request(
        "/options/" + draft["id"] + "/versions",
        dict(plan=[dict(code="INSPECT", staff=2, predecessors=[])], reason="Allow a longer shift."),
    )
    run_result = run(
        x, dict(x.conditions, option_version_id=revised["head"]["id"], max_staff_min=short["need"])
    )
    assert run_result["option_version_id"] == revised["head"]["id"]
    record(
        "DT-F05.A2",
        x.g,
        dict(
            constraint={"staff_min": "staff_hours"}.get(short["constraint"], short["constraint"]),
            shortfall_hours=short["difference"] / 60,
            version=revised["head"]["version_no"],
            edited_run_started=bool(run_result["activities"]) and run_result["status"] == "succeeded",
        ),
        method="Verify the staffing deficit, edit a saved plan and execute its successor under an adequate cap.",
    )


def test_capture_f06(demo, capture):
    _, record = capture
    d = setup(demo)
    fast = d.plans["Fast"]
    extra = simulate(
        d, dict(d.conditions, baseline_id=d.restricted["id"], option_version_id=fast["option_version_id"])
    )
    rows = compare(d, "Lean", [*d.ids, extra["id"]])["runs"]
    gain = next(r for r in rows if r["run_id"] == fast["id"])
    other = next(r for r in rows if r["run_id"] == extra["id"])
    record(
        "DT-F06.A1",
        d.north["generation"],
        dict(
            minutes_gained=-gain["delta_min"],
            extra_staff_hours=gain["delta_staff_min"] / 60,
            other_baseline_flagged=not other["matched"]
            and other["rank"] is None
            and any(v["field"] == "baseline_id" for v in other["differences"]),
        ),
        method="Compare the saved runs with Lean as reference and include a different baseline.",
    )
    first = approve(d)
    second = approve(d, "Lean", first)
    old = d.call("/decisions/" + first["id"])
    original = (
        "id",
        "decided_by",
        "decided_at",
        "decided_xt",
        "rationale",
        "primary_run_id",
        "run_ids",
        "option_version_id",
    )
    record(
        "DT-F06.A2",
        d.north["generation"],
        dict(
            initial_decision_unchanged=not old["current"] and all(first[k] == old[k] for k in original),
            original_evidence_present=old["run_ids"] == d.ids
            and all(d.call("/runs/" + rid)["result_sha256"] for rid in old["run_ids"]),
            actor_recorded=bool(second["decided_by"]),
            time_recorded=bool(second["decided_at"] and second["decided_xt"]),
            reason_recorded=second["supersedes_decision_id"] == old["id"] and bool(second["revision_reason"]),
        ),
        method="Approve and revise as a distinct decision owner, then read the original evidence again.",
    )
