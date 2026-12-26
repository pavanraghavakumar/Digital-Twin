"""Prepared handover effects, time boundaries and evidence binding."""

from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_batches import accepted, candidates, drain
from test_picture import stamp
from test_simulation_support import planning as planning


def prepare_event(x, when=35, code="HANDOVER"):
    event = next(t for t in x.request("/event-templates")["items"] if t["code"] == code)
    return dict(
        event_template_id=event["id"], baseline_id=x.ready["id"], at_xt=stamp(when), horizon_xt=stamp(90)
    )


def test_dt_f10_a1(planning):
    x = planning
    fast, lean = candidates(x)["option_version_ids"]
    event = x.request("/injections", prepare_event(x))
    payload = dict(x.conditions, option_version_id=lean, injection_id=event["id"])
    pair = accepted(x, "/rehearsals", payload)
    assert pair["status"] == "pending"
    assert drain(x) == 2
    url = f"/rehearsals/{pair['id']}"
    pair = x.request(url)
    assert pair["status"] == "complete" and pair["comparable"]
    assert pair["affected_minus_control"] == dict(
        finish_delta_min=7, staff_delta_min=14, attainment_changed=True
    )
    accepted(x, url + "/revision", {"option_version_id": fast})
    assert drain(x) == 1
    triplet = x.request(url)
    assert triplet["comparable"] and triplet["event_effect"] == "changed"
    for label, t, effort, met in [
        ("control", 55, 75, True),
        ("affected", 62, 89, False),
        ("revised", 57, 148, True),
    ]:
        run = triplet[label]
        assert run["completion_xt"] == stamp(t)
        assert run["staff_min"] == effort and run["objective_met"] == met
    assert triplet["revised_minus_affected"] == dict(
        finish_delta_min=-5, staff_delta_min=59, attainment_changed=True
    )
    assert triplet["revised"]["conditions"] == triplet["affected"]["conditions"]
    assert any(
        t["path"][:2] == ["REPORT", "INSPECT"] and t["injection_id"] == event["id"] for t in triplet["trace"]
    )


def test_effect_boundaries_and_temporary_recovery(planning):
    x = planning
    fast, lean = candidates(x)["option_version_ids"]

    def rehearse(code, when, vid):
        event = x.request("/injections", prepare_event(x, when, code))
        pair = accepted(x, "/rehearsals", dict(x.conditions, option_version_id=vid, injection_id=event["id"]))
        assert drain(x) == 2
        return x.request("/rehearsals/" + pair["id"])

    for at in (50, 51, 90):
        pair = rehearse("HANDOVER", at, lean)
        assert pair["event_effect"] == "no_effect" and not pair["trace"]
        assert pair["affected"]["completion_xt"] == stamp(55)
    pending = rehearse("HANDOVER", 30, lean)
    assert pending["affected"]["completion_xt"] == stamp(62)
    assert pending["affected"]["staff_min"] == 75
    assert pending["trace"][0]["injection_id"] == pending["injection"]["id"]
    for effect, expected in (("REDUCED", 59), ("UNAVAILABLE", 60)):
        pair = rehearse(effect, 30, fast)
        assert pair["affected"]["staff_min"] == 120
        assert pair["affected"]["completion_xt"] == stamp(expected)
        assert any(t["injection_id"] == pair["injection"]["id"] for t in pair["trace"])
        active = rehearse(effect, 35, fast)
        assert active["event_effect"] == "no_effect"
        assert active["affected"]["staff_min"] == 120
    assert x.request("/rehearsals")["total"] == 8
    # Every hashed result, including temporary staffing and availability
    # waits, must be reconstructible from the stored portable columns.
    from aimi.core.recovery.generations import _rows, _verify_projections

    _verify_projections(_rows(x.db, x.g))


def test_pinned_injection_and_rehearsal_recovery(planning):
    import sqlite3

    import pytest
    from test_batches import fail

    x = planning
    fast, lean = candidates(x)["option_version_ids"]
    payload = prepare_event(x)
    for when in (29, 91, 35.5):
        x.request("/injections", dict(payload, at_xt=stamp(when)), 422)
    x.request("/injections", dict(payload, event_template_id="missing"), 404)
    x.request("/injections", dict(payload, horizon_xt=stamp(30)), 422)
    x.request("/injections", payload, 409, headers={"X-Generation": "stale"})
    assert (
        x.db.execute("SELECT count(*) FROM dt_injection_context WHERE exercise_id=?", (x.g,)).fetchone()[0]
        == 0
    )
    event = x.request("/injections", payload)
    with pytest.raises(sqlite3.IntegrityError):
        x.db.execute("UPDATE dt_injection SET at_xt=0 WHERE id=?", (event["id"],))
    body = dict(x.conditions, option_version_id=lean, injection_id=event["id"])
    x.request("/rehearsals", dict(body, baseline_id=x.restricted["id"]), 422)
    x.request("/runs", dict(body, horizon_xt=stamp(85)), 422)
    x.request("/rehearsals", dict(body, injection_id="unknown"), 404)
    x.db.execute(
        """INSERT INTO dt_injection SELECT 'orphan',event_template_id,at_xt,created_by,created_at
                  FROM dt_injection WHERE id=?""",
        (event["id"],),
    )
    assert x.request("/rehearsals", dict(body, injection_id="orphan"), 409)["code"] == "INJECTION_UNBOUND"
    saved = accepted(x, "/rehearsals", body)
    url = f"/rehearsals/{saved['id']}"
    revision = url + "/revision"
    version = dict(option_version_id=fast)
    x.request(revision, version, 409)
    failed = saved["affected"]["id"]
    fail(x, failed)
    state = x.request(url)
    assert state["status"] == "failed" and state["affected_minus_control"] is None
    assert state["control"]["objective_met"]
    accepted(x, f"/runs/{failed}/retry", {}, version=state["affected"]["version"])
    assert drain(x) == 1
    after = x.request(url)
    assert after["status"] == "complete" and after["attempts"]["affected"] == [
        failed,
        after["affected"]["id"],
    ]
    assert after["control"]["id"] == saved["control"]["id"]
    x.request(revision, version, 409)
    current = {"If-Match": f'"{after["version"]}"'}
    x.request(revision, dict(version, injection_id=event["id"]), 422, headers=current)
    x.request(revision, dict(option_version_id=lean), 422, headers=current)
    accepted(x, revision, version, version=after["version"])
    x.request(revision, version, 409, headers=current)
    assert drain(x) == 1
    x.client.cookies.set("aimi_session", "owner")
    x.request("/rehearsals", body, 403)
    x.request("/injections", payload, 403)


def test_event_integrity_wait_sources_and_unbound_link(planning):
    x = planning
    event = x.request("/injections", prepare_event(x, 70))
    x.db.execute(
        """INSERT INTO dt_injection SELECT 'orphan',event_template_id,at_xt,created_by,created_at
                    FROM dt_injection WHERE id=?""",
        (event["id"],),
    )
    x.db.execute(
        """INSERT INTO dt_injection_context SELECT 'orphan',exercise_id,baseline_id,horizon_xt,?
                    FROM dt_injection_context WHERE injection_id=?""",
        ("0" * 64, event["id"]),
    )
    assert (
        x.request("/rehearsals", dict(x.run_body, injection_id="orphan"), 409)["code"]
        == "INJECTION_INTEGRITY"
    )
    fast, _ = candidates(x)["option_version_ids"]
    pair = accepted(
        x,
        "/rehearsals",
        dict(x.conditions, max_concurrent_staff=5, option_version_id=fast, injection_id=event["id"]),
    )
    assert drain(x) == 2
    waiting = x.request("/rehearsals/" + pair["id"])
    assert any("staff" in t["path"] for t in waiting["trace"])
