"""Measure F01–F03 on the real router and on-disk EX-VERIFY generation."""

import json
import re
from pathlib import Path

import pytest
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_picture import Exercise, small, source
from test_planning_captures import capture as capture

from aimi.core.verification import FIXTURES
from aimi.dt.picture.common import instant, iso


@pytest.fixture
def picture():
    spec = json.loads((FIXTURES / "inputs.json").read_bytes())
    content = small()
    content.update(cases=[], events=[])
    content["exercise"].update(
        code=spec["package"],
        scenario_seed=spec["seed"],
        clock_xt=iso(spec["clock_xt"]),
        version=spec["version"],
    )
    return content, spec["clock_xt"]


def observation(ref, key, value, observed, received, origin="STF-1"):
    return source(ref, key, value, source=origin, observed_xt=iso(observed), received_xt=iso(received))


def test_consolidation(runtime, picture, capture):
    inputs, record = capture
    content, clock = picture
    keys = inputs["DT-F01.A1"]["reports"]
    x = Exercise(*runtime[:2], content)
    rows = [observation(str(i), key, "known_available", clock - i, clock) for i, key in enumerate(keys)]
    result = x.request("/reports", rows)
    ids = {a["report_id"] for a in result["accepted"]}
    page = x.request("/records")
    evidence = [
        item["report_id"]
        for row in page["items"]
        for item in x.request(f"/records/{row['id']}/evidence")["items"]
    ]
    assert len(ids) == len(rows) == len(evidence) and ids == set(evidence)
    record(
        "DT-F01.A1",
        x.g,
        dict(records=page["total"], reports=len(evidence)),
        method="Submit repeated shared references and reconcile every accepted report with record evidence.",
    )


def test_conflict_and_assumption(runtime, picture, capture):
    inputs, record = capture
    content, clock = picture
    case = inputs["DT-F01.A2"]
    content["reports"] = [
        observation(name, "TA-01", value, observed, clock, name)
        for name, value, observed in zip(
            ("STF-1", "AER-1"), case["availability"], case["observed_xt"], strict=True
        )
    ]
    x = Exercise(*runtime[:2], content)
    (conflict,) = x.request("/conflicts")["items"]
    pair = sorted(conflict["evidence"], key=lambda item: instant(item["observed_xt"]))
    choice = x.request(
        "/records/" + conflict["entity_id"] + "/assumptions",
        dict(
            field_code="availability",
            value=case["availability"][case["adopt"]],
            conflict_id=conflict["id"],
            reason="Use the reported limit for this exercise.",
        ),
    )
    baseline = x.request("/baselines", dict(name="Evidence check", assumption_ids=[choice["id"]]))
    site = next(item for item in baseline["records"] if item["exercise_ref"] == "TA-01")
    field = next(f for f in site["fields"] if f["field_code"] == "availability")
    # Read the client label associated with the actual returned basis. This is
    # a source contract check. The interactive presentation has its own tests.
    ui = Path(__file__).resolve().parents[2] / "frontend/src/app/shared/primitives.ts"
    labels = ui.read_text(encoding="utf8").split("export class BasisLabelComponent", 1)[1].split("}", 1)[0]
    display = re.search(r"\b" + re.escape(choice["basis"]) + r":\s*'([^']+)'", labels)
    assert display and choice["basis"] == "assumed"
    record(
        "DT-F01.A2",
        x.g,
        dict(
            availability=[r["value"] for r in pair],
            observed_xt=[instant(r["observed_xt"]) for r in pair],
            assumption_label=display[1],
            captured_assumption_id_matches=choice["id"] == field["adopted_id"],
            captured_value=field["effective_value"],
        ),
        method="Read both sides of a disagreement, the source label for the returned basis and the frozen field.",
    )


def test_late_report(runtime, picture, capture):
    inputs, record = capture
    content, _ = picture
    case = inputs["DT-F02.A1"]
    content["reports"] = [
        observation(str(i), "TA-01", value, observed, received)
        for i, (value, observed, received) in enumerate(
            zip(case["values"], case["observed_xt"], case["received_xt"], strict=True)
        )
    ]
    x = Exercise(*runtime[:2], content)
    site = x.record("TA-01")
    history = x.request(f"/records/{site['id']}/history")["items"]
    ordered = sorted(history, key=lambda item: instant(item["received_xt"]))
    assert [r["applied_to_current"] for r in ordered] == [True, False]
    record(
        "DT-F02.A1",
        x.g,
        dict(
            observed_xt=[instant(r["observed_xt"]) for r in ordered],
            received_xt=[instant(r["received_xt"]) for r in ordered],
            current=site["availability"],
        ),
        method="Read history in receipt order and the current field after a late older report.",
    )


def test_interval_boundary(runtime, picture, capture):
    inputs, record = capture
    content, clock = picture
    case = inputs["DT-F02.A2"]
    values = ["known_available"] * case["available"] + ["known_unavailable"] * case["unavailable"]
    assert clock - case["observed_xt"] == case["interval_ms"] and case["interval_ms"] % 60000 == 0
    content["records"] = [
        dict(
            content["records"][0],
            exercise_ref=f"T-{i}",
            name=f"Site {i}",
            reporting_interval_min=case["interval_ms"] // 60000,
        )
        for i in range(len(values) + case["unreported"])
    ]
    content["reports"] = [
        observation(str(i), f"T-{i}", v, case["observed_xt"], clock) for i, v in enumerate(values)
    ]
    x = Exercise(*runtime[:2], content)
    counts = x.request("/summary")["counts"]
    before = x.record("T-0")
    x.request("/clock", dict(action="advance", to_xt=iso(clock + case["advance_ms"])))
    after = x.record("T-0")
    assert after["age_ms"] == case["interval_ms"] + case["advance_ms"]
    assert after["decision_availability"] == "unknown"
    record(
        "DT-F02.A2",
        x.g,
        dict(
            totals=[counts[name] for name in ("known_available", "known_unavailable", "unknown")],
            at_boundary=before["freshness"],
            one_ms_later=after["freshness"],
            last_value_retained=before["availability"] == after["availability"] == values[0],
        ),
        method="Read the summary and advance one millisecond past the exact interval.",
    )


def test_area_event(runtime, picture, capture):
    inputs, record = capture
    content, clock = picture
    case = inputs["DT-F03.A1"]
    content["events"] = [
        dict(
            content["records"][0],
            exercise_ref="EVENT",
            kind="event",
            record_type="closed_road",
            tracks_availability=False,
            event_xt=iso(clock - 1),
            location=None,
            source="STF-1",
        )
    ]
    assert len(content["records"]) == case["sites"] and len(content["events"]) == case["events"]
    content["reports"] = [
        source(
            "notice",
            "EVENT",
            observed_xt=iso(clock),
            received_xt=iso(clock),
            source="STF-1",
            values={"status_note": "Road closure", "area": "NORTH", "location": "HALL"},
        )
    ]
    x = Exercise(*runtime[:2], content)
    area = x.record("TA-01")["area_id"]
    page = x.request(f"/areas/{area}/context")
    (event,) = (r for r in page["items"] if r["kind"] == "event")
    original = x.request("/reports/" + event["source_report_id"])
    record(
        "DT-F03.A1",
        x.g,
        dict(
            records=page["total"],
            event_opens_source=original["external_ref"] == "notice"
            and original["position"] == event["position"],
        ),
        method="Follow the event's own source link from its area and compare the recorded position.",
    )


def test_missing_location(runtime, picture, capture):
    inputs, record = capture
    content, clock = picture
    case = inputs["DT-F03.A2"]
    x = Exercise(*runtime[:2], content)
    report = observation("facility", "TA-01", case["facility_status"], case["observed_xt"], clock)
    assert case["missing_location"] and "location" not in report["values"]
    (receipt,) = x.request("/reports", [report])["accepted"]
    site = x.record("TA-01")
    page = x.request(f"/areas/{site['area_id']}/context")
    placed = next(r for r in page["items"] if r["id"] == site["id"])
    unknown = next(a for a in x.request("/areas")["items"] if a["id"] == "unspecified")
    assert [r["id"] for r in x.request("/areas/unspecified/context")["reports"]] == [receipt["report_id"]]

    def fields(row):
        return [row["availability"], instant(row["observed_xt"])]

    record(
        "DT-F03.A2",
        x.g,
        dict(area=fields(placed), record=fields(site), missing_location=unknown["name"]),
        method="Check the facility at its registered site and the unlocated report under its actual area label.",
    )
