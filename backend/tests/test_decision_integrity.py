"""Exercise-local approval evidence survives retries, repeated studies and recovery."""

from uuid import uuid4

import pytest
from test_admin_support import grant
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_analysis_rehearsal import prepare_event
from test_batches import accepted, candidates, drain, fail
from test_picture import stamp
from test_simulation_support import planning as planning
from test_simulation_support import run


@pytest.fixture
def session(planning):
    x = planning
    grant(x.db, "owner", "DT_DECISION_OWNER", x.xid)
    x.advice_input = candidates(x)
    x.fast, x.lean = x.advice_input["option_version_ids"]
    x.ordinary = run(x, dict(x.conditions, option_version_id=x.fast))
    x.alternative = run(x, dict(x.conditions, option_version_id=x.lean))
    return x


def start_pair(x):
    event = x.request("/injections", prepare_event(x))
    return accepted(x, "/rehearsals", dict(x.conditions, injection_id=event["id"], option_version_id=x.fast))


def compare(x, *runs):
    return x.request(
        "/comparisons",
        dict(name="Ordinary and study", reference_run_id=runs[0]["id"], run_ids=[r["id"] for r in runs]),
    )


def decision_for(item, run, *support):
    return dict(
        comparison_id=item["id"],
        primary_run_id=run["id"],
        option_version_id=run["option_version_id"],
        run_ids=[run["id"], *[v["id"] for v in support]],
        rationale="Compare the alternatives.",
        outstanding_assumptions=[],
        reconsider_condition="Reconsider upon a change in access.",
    )


def decide(x, body, expected=200, **headers):
    x.client.cookies.set("aimi_session", "owner")
    try:
        return x.request("/decisions", body, expected, headers=headers)
    finally:
        x.client.cookies.set("aimi_session", "author")


def repeat(x, original):
    repeated = run(x, {}, path=f"/runs/{original['id']}/repeat")
    assert repeated["input_sha256"] == original["input_sha256"]
    return repeated


def test_repeated_control_remains_study_only(session):
    x = session
    pair = start_pair(x)
    assert drain(x) == 2
    control = x.request(f"/rehearsals/{pair['id']}")["control"]
    again = repeat(x, control)
    twice = repeat(x, again)
    ordinary = repeat(x, x.ordinary)
    item = compare(x, x.ordinary, control, again, twice, ordinary)
    assert [r["study_only"] for r in item["runs"]] == [False, True, True, True, False]
    for excluded in (control, again, twice):
        assert decide(x, decision_for(item, excluded), 422)["code"] == "INVALID_EVIDENCE"
        assert decide(x, decision_for(item, ordinary, excluded), 422)["code"] == "INVALID_EVIDENCE"
    assert x.request("/decisions")["total"] == 0
    assert decide(x, decision_for(item, ordinary, x.ordinary))["primary_run_id"] == ordinary["id"]


def test_failed_control_retry_branch_and_repeated_event_cannot_supply_evidence(session):
    x = session
    pair = start_pair(x)
    old = pair["control"]["id"]
    fail(x, old)
    loaded = x.request("/rehearsals/" + pair["id"])
    assert loaded["status"] == "failed"
    failed = loaded["control"]
    accepted(x, f"/runs/{old}/retry", {}, version=failed["version"])
    assert drain(x) == 1
    latest = x.request("/rehearsals/" + pair["id"])
    assert latest["status"] == "complete" and latest["attempts"]["control"][0] == old
    retried = latest["control"]
    # Repeat the old failed attempt after the rehearsal pointer has advanced.
    first = repeat(x, failed)
    second = repeat(x, retried)
    recursive = repeat(x, second)
    study = compare(x, x.ordinary, failed, retried, first, second, recursive)
    assert [r["study_only"] for r in study["runs"]] == [False, True, True, True, True, True]
    assert decide(x, decision_for(study, recursive), 422)["code"] == "INVALID_EVIDENCE"
    affected = latest["affected"]
    replayed = repeat(x, affected)
    event_comparison = compare(x, affected, replayed)
    assert all(v["study_only"] for v in event_comparison["runs"])
    assert decide(x, decision_for(event_comparison, replayed), 422)["code"] == "INVALID_EVIDENCE"
    assert x.request("/decisions")["total"] == 0


def test_legacy_controls_refuse_ambiguous_repeat_without_affecting_ordinary_runs(session, monkeypatch):
    from aimi.dt.rehearsal import routes

    x = session
    submit = routes.submit

    def old_format(db, g, actor, now, data, started):
        data.pop("study_only", None)
        return submit(db, g, actor, now, data, started)

    monkeypatch.setattr(routes, "submit", old_format)
    pair = start_pair(x)
    old = pair["control"]["id"]
    fail(x, old)
    failed = x.request("/runs/" + old)
    accepted(x, f"/runs/{old}/retry", {}, version=failed["version"])
    assert drain(x) == 1
    current = x.request("/rehearsals/" + pair["id"])["control"]
    assert current["input_sha256"] == x.ordinary["input_sha256"]
    for rid in (old, current["id"]):
        assert not x.request("/runs/" + rid)["can_repeat"]
        assert x.request(f"/runs/{rid}/repeat", {}, 409)["code"] == "REHEARSAL_CONTROL_UNBOUND"
    assert drain(x) == 0
    ordinary = repeat(x, x.ordinary)
    item = compare(x, ordinary, current)
    assert not item["runs"][0]["study_only"] and item["runs"][1]["study_only"]
    assert decide(x, decision_for(item, ordinary))["primary_run_id"] == ordinary["id"]


def test_advice_cannot_be_substituted_for_human_evidence_or_matching_comparison(session):
    x = session
    sample = x.request("/recommendations", dict(x.advice_input, deadline_xt=stamp(110)))
    assert all(c["support"] == "insufficient_support" for c in sample["candidates"])
    assert sample["recommended_option_version_id"] is None
    assert x.request("/decisions")["total"] == 0
    comparison = compare(x, x.ordinary, x.alternative)
    ordinary = decision_for(comparison, x.ordinary, x.alternative)
    decide(x, dict(ordinary, comparison_id=sample["id"]), 404)
    decide(x, dict(ordinary, primary_run_id=sample["id"], run_ids=[sample["id"]]), 404)
    decide(x, dict(ordinary, recommendation_id=sample["id"]), 422)
    decide(x, dict(ordinary, run_ids=[x.ordinary["id"], x.ordinary["id"]]), 422)
    different = repeat(x, x.ordinary)
    assert decide(x, decision_for(comparison, different), 422)["code"] == "INVALID_EVIDENCE"
    assert x.request("/decisions")["total"] == 0
    # The same versions can still be considered independently under supported
    # ordinary conditions by a decision owner with a real saved comparison.
    key = str(uuid4())
    accepted_decision = decide(x, ordinary, **{"Idempotency-Key": key})
    assert decide(x, ordinary, **{"Idempotency-Key": key}) == accepted_decision
    assert (
        decide(x, dict(ordinary, rationale="Different."), 409, **{"Idempotency-Key": key})["code"]
        == "IDEMPOTENCY_MISMATCH"
    )
    assert decide(x, ordinary, 409)["code"] == "VERSION_CONFLICT"
    assert decide(x, ordinary, 409, **{"X-Generation": "retired"})["code"] == "STALE_GENERATION"
    assert x.request("/decisions")["total"] == 1
    assert (
        x.db.execute(
            "SELECT count(*) FROM dt_decision_run WHERE decision_id=?", (accepted_decision["id"],)
        ).fetchone()[0]
        == 2
    )


def test_restored_studies_preserve_eligibility_and_preexisting_approval(session):
    from aimi.core.archives.service import ArchiveStore
    from aimi.core.recovery.activation import restore

    x = session
    original = compare(x, x.ordinary, x.alternative)
    approved = decide(x, decision_for(original, x.ordinary, x.alternative))
    pair = start_pair(x)
    assert drain(x) == 2
    control = x.request("/rehearsals/" + pair["id"])["control"]
    copied = repeat(x, control)
    compared = compare(x, x.ordinary, control, copied)
    store = ArchiveStore(x.client.app.state.db_path, "admin")
    snapshot = store.create(x.xid)["id"]
    restored = restore(store, snapshot, str(uuid4()), {x.xid: x.g})
    x.g = restored["generations"][x.xid]
    x.client.headers.update({"X-Generation": x.g})
    decision = x.request("/decisions")["items"][0]
    assert decision["id"] != approved["id"] and decision["rationale"] == approved["rationale"]
    saved = x.request("/comparisons")["items"][0]
    assert saved["id"] != compared["id"]
    assert [v["study_only"] for v in saved["runs"]] == [False, True, True]
    replayed = repeat(x, x.request("/runs/" + saved["runs"][2]["run_id"]))
    ordinary = x.request("/runs/" + decision["primary_run_id"])
    item = compare(x, ordinary, replayed)
    assert [v["study_only"] for v in item["runs"]] == [False, True]
    invalid = dict(
        decision_for(item, replayed), supersedes_decision_id=decision["id"], revision_reason="Study override"
    )
    assert decide(x, invalid, 422)["code"] == "INVALID_EVIDENCE"
    assert x.request("/decisions")["total"] == 1


def test_legacy_milestones_are_readable_but_cannot_become_new_comparison_evidence(runtime):
    client, db = runtime[:2]
    db.execute("UPDATE dt_exercise SET status='open' WHERE id='gen'")
    client.cookies.set("aimi_session", "author")
    base = "/api/v1/dt/exercises/scope"
    headers = {"X-Generation": "gen", "Idempotency-Key": str(uuid4())}
    saved = client.get(base + "/comparisons/compare", headers=headers)
    assert saved.status_code == 200 and len(saved.json()["runs"]) == 2
    response = client.post(
        base + "/comparisons",
        headers=headers,
        json=dict(name="Recycled history", reference_run_id="reference", run_ids=["reference", "run"]),
    )
    assert response.status_code == 422 and response.json()["code"] == "INVALID_EVIDENCE"
    assert db.execute("SELECT count(*) FROM dt_comparison WHERE exercise_id='gen'").fetchone()[0] == 1
    assert client.get(base + "/decisions/decision", headers=headers).status_code == 200
    client.cookies.set("aimi_session", "owner")
    primary = next(r for r in saved.json()["runs"] if r["run_id"] == "run")
    body = dict(
        decision_for(saved.json(), dict(id="run", option_version_id=primary["option_version_id"])),
        supersedes_decision_id="decision",
        revision_reason="Legacy revision",
    )
    rejected = client.post(base + "/decisions", headers=headers, json=body)
    assert rejected.status_code == 422 and rejected.json()["code"] == "INVALID_EVIDENCE"
    assert db.execute("SELECT count(*) FROM dt_decision WHERE exercise_id='gen'").fetchone()[0] == 1


def test_sensitive_case_repeats_and_revoked_decision_receipts(session):
    x = session
    c4 = x.request("/case-sets/" + x.advice_input["case_set_id"])["cases"][3]
    scenario = run(x, dict(x.conditions, case_id=c4["id"], option_version_id=x.fast))
    copied = repeat(x, scenario)
    study = compare(x, scenario, copied)
    assert all(r["study_only"] and r["matched"] for r in study["runs"])
    assert decide(x, decision_for(study, copied, scenario), 422)["code"] == "INVALID_EVIDENCE"
    item = compare(x, x.ordinary, x.alternative)
    proposal = decision_for(item, x.ordinary, x.alternative)
    # An independent grant does not erase authorship, even after the original
    # planning grant was subsequently revoked.
    grant(x.db, "author", "DT_DECISION_OWNER", x.xid)
    x.db.execute(
        """UPDATE core_role_assignment SET revoked_at=granted_at+1,revoke_reason='planner step complete'
                    WHERE scope_id=? AND user_id='author' AND role_code='DT_PLANNER'""",
        (x.xid,),
    )
    assert x.request("/decisions", proposal, 409)["code"] == "INDEPENDENT_APPROVAL_REQUIRED"
    key = str(uuid4())
    recorded = decide(x, proposal, **{"Idempotency-Key": key})
    x.db.execute(
        """UPDATE core_role_assignment SET revoked_at=granted_at+1,revoke_reason='owner changed'
                    WHERE scope_id=? AND user_id='owner' AND role_code='DT_DECISION_OWNER'""",
        (x.xid,),
    )
    decide(x, proposal, 403, **{"Idempotency-Key": key})
    assert x.request("/decisions")["total"] == 1
    assert x.request("/decisions/" + recorded["id"])["current"]
