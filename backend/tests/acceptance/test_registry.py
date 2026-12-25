"""These tests validate the harness. They never certify the future product features."""

import ast
import json
import shutil
from pathlib import Path
from uuid import UUID, uuid5

import pytest
from hypothesis import given
from hypothesis import strategies as st

from aimi.core.verification import (
    CRITERIA,
    FIXTURES,
    Finding,
    Observation,
    Round,
    affected,
    blockers,
    digest,
    pins,
    read_round,
    registry,
    verify_observation,
)


def test_all_criteria_have_explicit_test_bindings():
    spec = registry()
    path = Path(__file__).with_name("criteria.py")
    tree = ast.parse(path.read_text(encoding="utf8"))
    tests = [f for f in tree.body if isinstance(f, ast.FunctionDef) and f.name.startswith("test_")]
    assert len(tests) == len(CRITERIA) == 20
    assert {f.name for f in tests} == {x["test"] for x in spec["criteria"].values()}
    for test in tests:
        check = test.body[-1].value
        assert check.func.id == "verify_observation"
        assert spec["criteria"][check.args[1].value]["test"] == test.name


def test_missing_mapping_fails(tmp_path):
    shutil.copytree(FIXTURES, tmp_path / "fixture")
    file = tmp_path / "fixture" / "registry.json"
    spec = json.loads(file.read_text(encoding="utf8"))
    del spec["criteria"]["DT-F02.A2"]
    file.write_text(json.dumps(spec), encoding="utf8")
    with pytest.raises(ValueError, match="missing"):
        registry(file.parent)


def capture(root, identifier="DT-F02.A2"):
    # This is a validator unit-test packet, never a product observation.
    sample = json.loads((FIXTURES / "inputs.json").read_text(encoding="utf8"))
    stamp = sample["clock_xt"]
    generation = str(uuid5(UUID(int=sample["seed"]), identifier))
    build = "harness-unit-test"
    observed = {
        "totals": [7, 2, 1],
        "at_boundary": "current",
        "one_ms_later": "stale",
        "last_value_retained": True,
    }
    body = dict(
        criterion=identifier,
        build=build,
        generation=generation,
        data_origin="synthetic",
        package_sha256="a" * 64,
        observed=observed,
    )
    evidence = root / "capture.json"
    evidence.write_text(json.dumps(body), encoding="utf8")
    row = Observation(
        status="passed",
        reviewer="reviewer",
        role="planner",
        generation=generation,
        preconditions="10 synthetic assets",
        action="Advance by one millisecond",
        artifact="capture.json",
        sha256=digest(evidence),
    )
    return Round(
        build=build,
        phase=2,
        started_at=stamp,
        package_version=sample["version"],
        package_sha256="a" * 64,
        fixture_hashes=pins(),
        reviewers=["reviewer"],
        observations={identifier: row},
        findings=[],
        change_requests=[],
        regressions_added=[],
        required_checks=[identifier],
    )


def test_freshness_regression_is_an_open_finding_then_requires_repeat(tmp_path):
    identifier = "DT-F02.A2"
    r = capture(tmp_path)
    evidence = tmp_path / "capture.json"
    report = tmp_path / "round.json"
    report.write_text(r.model_dump_json(), encoding="utf8")
    assert blockers(read_round(report)) == []
    old = evidence.read_text(encoding="utf8")
    actual = json.loads(old)
    actual["observed"]["at_boundary"] = "stale"
    evidence.write_text(json.dumps(actual), encoding="utf8")
    assert "changed" in blockers((r, tmp_path))[0]
    r.observations[identifier].sha256 = digest(evidence)
    with pytest.raises(ValueError, match="snapshot mismatch"):
        verify_observation((r, tmp_path), identifier)
    finding = dict(
        ticket="unit-test",
        feature="DT-F02",
        screen_or_requirement=identifier,
        steps=["Advance to boundary"],
        expected="current",
        actual="stale",
        screenshot_or_reason="API test",
        correlation_id="boundary",
        reviewer="reviewer",
        severity="High",
        opened_at=1800001,
    )
    r.findings = [Finding(**finding)]
    evidence.write_text(old, encoding="utf8")
    r.observations[identifier].sha256 = digest(evidence)
    assert any("must close" in reason for reason in blockers((r, tmp_path)))
    closure = dict(
        failing_regression="test_boundary",
        reproduced_at=1800002,
        root_cause="Compared with >= instead of >",
        fix_revision="fixed",
        fixed_at=1800003,
        developer="maker",
        retested_at=1800004,
        independent_reviewer="maker",
        retest_evidence="trace",
        rerun_features=["DT-F02"],
    )
    with pytest.raises(ValueError, match="independent"):
        Finding(**finding, closure=closure)
    closure["independent_reviewer"] = "reviewer"
    with pytest.raises(ValueError, match="dependent"):
        Finding(**finding, closure=closure)
    closure["rerun_features"] = sorted(affected("DT-F02"))
    r.findings = [Finding(**finding, closure=closure)]
    r.regressions_added = ["test_boundary"]
    assert blockers((r, tmp_path)) == []
    r.phase = 6
    assert any("new full round" in reason for reason in blockers((r, tmp_path)))
    r.started_at = 1800005
    assert not any("new full round" in reason for reason in blockers((r, tmp_path)))
    assert blockers((r, tmp_path))  # All other required observations are still missing.


@pytest.mark.parametrize("status", ["untested", "flaky", "blocked", "failed"])
def test_missing_unstable_or_skipped_evidence_keeps_gate_open(tmp_path, status):
    report = capture(tmp_path)
    record = report.observations["DT-F02.A2"]
    with pytest.raises(ValueError, match="require a reason"):
        Observation.model_validate({**record.model_dump(), "status": status})
    record.status = status
    record.reason = "Unavailable"
    assert blockers((report, tmp_path))


def test_requests_are_separate_and_candidate_pins_are_mandatory(tmp_path):
    data = capture(tmp_path).model_dump()
    data["change_requests"] = [dict(request="New scope", reviewer="reviewer", owner="product owner")]
    report = Round.model_validate(data)
    assert not report.findings
    assert not blockers((report, tmp_path))
    report.fixture_hashes["expected.json"] = "wrong"
    path = tmp_path / "round.json"
    path.write_text(report.model_dump_json(), encoding="utf8")
    with pytest.raises(ValueError, match="fixture|Fixture"):
        read_round(path)


def test_repeatability_and_queue_inclusive_bound(tmp_path):
    key = "DT-F04.A1"
    report = capture(tmp_path, key)
    file = tmp_path / "capture.json"
    body = json.loads(file.read_text(encoding="utf8"))
    observation = body["observed"] = {
        "outcome_present": True,
        "milestones_present": True,
        "queue_inclusive_ms": [60000, 60000],
        "result_sha256": ["f" * 64] * 2,
    }

    def verify():
        file.write_text(json.dumps(body), encoding="utf8")
        report.observations[key].sha256 = digest(file)
        verify_observation((report, tmp_path), key)

    verify()
    observation["queue_inclusive_ms"][0] += 1
    with pytest.raises(ValueError, match="Timing"):
        verify()
    observation["queue_inclusive_ms"][0] -= 1
    observation["result_sha256"][0] = "0" * 64
    with pytest.raises(ValueError, match="digests"):
        verify()


@given(st.sampled_from(["DT-F01", "DT-F02", "DT-F04", "DT-F06"]))
def test_dependency_closure_includes_chain(feature):
    affected_features = affected(feature)
    assert {feature, "DT-F07", "DT-F08", "DT-F09", "DT-F10"} <= affected_features
    assert ("DT-F11" in affected_features) == (feature in {"DT-F01", "DT-F02"})


@pytest.mark.parametrize("content", ["null", "[]", "0", "true", '"capture"'])
def test_non_object_capture_blocks_round_without_crashing(tmp_path, content):
    report = capture(tmp_path)
    path = tmp_path / "capture.json"
    path.write_text(content, encoding="utf8")
    report.observations["DT-F02.A2"].sha256 = digest(path)
    assert blockers((report, tmp_path))


def test_duplicate_json_keys_cannot_silently_change_an_observation(tmp_path):
    report = capture(tmp_path)
    path = tmp_path / "capture.json"
    text = path.read_text(encoding="utf8")
    path.write_text(text.replace('"at_boundary":', '"at_boundary":"stale","at_boundary":'), encoding="utf8")
    report.observations["DT-F02.A2"].sha256 = digest(path)
    assert blockers((report, tmp_path))


def test_same_cardinality_but_missing_required_demo_cannot_clear_registry(tmp_path):
    root = tmp_path / "fixture"
    shutil.copytree(FIXTURES, root)
    file = root / "registry.json"
    spec = json.loads(file.read_text(encoding="utf8"))
    checks = spec["demo_and_regression"]
    checks["DR-14.T9"] = checks.pop("DR-14.T4")
    file.write_text(json.dumps(spec), encoding="utf8")
    with pytest.raises(ValueError, match="Demo"):
        registry(root)


def test_numeric_lookalike_is_not_a_sha256_digest(tmp_path):
    key = "DT-F04.A1"
    report = capture(tmp_path, key)
    file = tmp_path / "capture.json"
    body = json.loads(file.read_text(encoding="utf8"))
    body["observed"] = {
        "outcome_present": True,
        "milestones_present": True,
        "queue_inclusive_ms": [10, 15],
        "result_sha256": [10**63, 10**63],
    }
    file.write_text(json.dumps(body), encoding="utf8")
    report.observations[key].sha256 = digest(file)
    with pytest.raises(ValueError, match="digests"):
        verify_observation((report, tmp_path), key)


def test_round_rejects_duplicate_status_or_pin(tmp_path):
    report = capture(tmp_path)
    path = tmp_path / "round.json"
    path.write_text(
        report.model_dump_json().replace('"status":"passed"', '"status":"failed","status":"passed"'),
        encoding="utf8",
    )
    with pytest.raises(ValueError, match="uplicate"):
        read_round(path)


@pytest.mark.parametrize("value", ["failed", False, "blocked", "flaky", None, True])
def test_any_unconfirmed_or_negative_manual_result_blocks_gate(tmp_path, value):
    key = "Feed controls"
    report = capture(tmp_path, key)
    file = tmp_path / "capture.json"
    body = json.loads(file.read_text(encoding="utf8"))
    body["observed"] = {"result": value, "evidence": "capture-42.png"}
    file.write_text(json.dumps(body), encoding="utf8")
    report.observations[key].sha256 = digest(file)
    assert blockers((report, tmp_path))


@pytest.mark.parametrize("timestamp", [None, False, 1799999, 1800000.0])
def test_final_round_rejects_missing_or_stale_evidence(tmp_path, timestamp):
    key = "DT-F02.A2"
    report = capture(tmp_path, key)
    report.phase = 6
    file = tmp_path / "capture.json"
    body = json.loads(file.read_text(encoding="utf8"))
    body["captured_at"] = timestamp
    file.write_text(json.dumps(body), encoding="utf8")
    report.observations[key].sha256 = digest(file)
    with pytest.raises(ValueError, match="captured_at"):
        verify_observation((report, tmp_path), key)


def test_manual_evidence_binds_result_and_reference_to_fresh_round(tmp_path):
    key = "Feed controls"
    report = capture(tmp_path, key)
    report.phase = 6
    file = tmp_path / "capture.json"
    body = json.loads(file.read_text(encoding="utf8"))
    body["captured_at"] = report.started_at
    body["observed"] = {"result": "passed", "evidence": "trace.json"}

    def verify():
        file.write_text(json.dumps(body), encoding="utf8")
        report.observations[key].sha256 = digest(file)
        verify_observation((report, tmp_path), key)

    verify()
    body["observed"]["evidence"] = "  "
    with pytest.raises(ValueError, match="evidence"):
        verify()


@pytest.mark.parametrize(
    "scenario", ["bad_screens", "bad_demo", "missing_input", "missing_owner", "empty_expected"]
)
def test_invalid_registry_payloads_fail_with_diagnostics(tmp_path, scenario):
    root = tmp_path / "fixture"
    shutil.copytree(FIXTURES, root)
    file = root / (
        "inputs.json"
        if scenario == "missing_input"
        else "expected.json"
        if scenario == "empty_expected"
        else "registry.json"
    )
    spec = json.loads(file.read_text(encoding="utf8"))
    if scenario == "bad_screens":
        spec["screens"]["Feed controls"] = None
    elif scenario == "bad_demo":
        spec["demo_and_regression"]["R1"]["owners"] = []
    elif scenario == "missing_input":
        del spec["inputs"]
    elif scenario == "empty_expected":
        spec["DT-F04.A1"] = {}
    elif scenario == "missing_owner":
        del spec["criteria"]["DT-F01.A1"]["owner"]
    file.write_text(json.dumps(spec), encoding="utf8")
    with pytest.raises(ValueError):
        registry(root)
