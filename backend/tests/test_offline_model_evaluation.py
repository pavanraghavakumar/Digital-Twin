"""Synthetic QA only. Exercise private-reference plumbing, never historical acceptance."""

import hashlib
import json
import sys
from copy import deepcopy
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from adversary.test_contention import complete, queue
from adversary.test_contention import trial as trial
from pydantic import ValidationError
from test_admin_support import grant
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_auto_study import drain, pair
from test_batches import candidates
from test_business_bridge import capture, info, link, publish, register
from test_simulation_support import planning as planning

from aimi.dt.picture.common import checksum, instant, iso

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import evaluate_offline_models as ev  # noqa: E402


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pin_inventory(data):
    for name, rows in data["inventory"].items():
        data[name + "_sha256"] = checksum(rows)


def protocol(row, baseline_xt, exercise, viewer, package_sha=None):
    """Two tiny QA controls. Neither is an authorised episode or fitted label."""
    queue_case = package_sha is not None
    at = instant(baseline_xt)
    labels = json.dumps(
        {
            "qa-before": dict(observed_xt=iso(at - 1), outcome="idle" if queue_case else "met"),
            "qa-after": dict(
                observed_xt=iso(at + 1) if queue_case else row["deadline_xt"],
                outcome="wait" if queue_case else "missed",
            ),
        }
    ).encode()
    episodes = [
        dict(
            key=key,
            site_period_sha256=checksum(["period", key]),
            episode_sha256=checksum(["episode", key]),
            related_cluster_sha256=checksum(["cluster", key]),
            split=split,
            domain="queue" if queue_case else "readiness",
            decision_xt=iso(t),
        )
        for key, split, t in [("qa-before", "analysis", at - 2), ("qa-after", "held_out", at)]
    ]
    episodes[1]["binding"] = dict(
        exercise=exercise,
        generation=row["generation"],
        result_id=row["id"],
        input_sha256=row["input_sha256"],
        result_sha256=row["result_sha256"],
        baseline_sha256=row["baseline_sha256"],
        package_sha256=package_sha,
        option_version_id=None if queue_case else row["candidates"][0]["option_version_id"],
    )
    episodes[1]["stratum"] = 1
    data = dict(
        schema_version="offline-model-evaluation-2",
        origin="synthetic_qa",
        reviewer=viewer,
        model_author="qa-developer",
        custodian="qa-custodian",
        revision="a" * 40,
        source_sha256=ev.source_pin(),
        inventory=dict(
            population=[{k: e[k] for k in ev.Member.model_fields} for e in episodes],
            exclusions=[],
            prior_use=[
                dict(
                    source="development", **{k: checksum(["prior", k]) for k in ev.Fingerprints.model_fields}
                )
            ],
        ),
        excluded_count=0,
        reference_sha256=digest(labels),
        model="queue" if queue_case else "schedule",
        model_version=row["model_version"] if queue_case else row["model"]["version"],
        model_sha256=row["model_sha256"],
        engine=ev.tree.ENGINE if queue_case else ev.ENGINE,
        seed=None if queue_case else row["model"]["seed"],
        training_sha256=None if queue_case else row["model"]["data_sha256"],
        metric="macro_f1" if queue_case else "brier",
        comparator="better_of_majority_and_single" if queue_case else "constant_training_rate",
        minimum_per_outcome=30,
        minimum_improvement=0.1,
        minimum_macro_f1=0.75 if queue_case else None,
        minimum_recall=0.60 if queue_case else None,
        episodes=episodes,
    )
    pin_inventory(data)
    return data, labels


def run(client, data, labels):
    raw = json.dumps(data).encode()
    return ev.evaluate(client, raw, digest(raw), lambda: labels)


def test_reviewer_replays_original_queue_through_auth_api_without_writes(trial, monkeypatch):
    x = trial
    row = complete(x, queue(x))
    package = x.db.execute(
        "SELECT sha256 FROM dt_package WHERE id=(SELECT package_id FROM dt_exercise WHERE id=?)",
        (x.ex["generation"],),
    ).fetchone()[0]
    p, labels = protocol(row, row["baseline_xt"], x.ex["id"], "model-viewer", package)
    x.client.cookies.set("aimi_session", "model-viewer")
    monkeypatch.setattr(ev.tree, "ACTIVE_VERSION", "1.0.0")
    assert row["model_version"] != ev.tree.ACTIVE_VERSION
    saved = x.url + "/runs/" + row["id"] + "/result"
    before_view = x.client.get(saved).json()

    def count():
        return x.db.execute("SELECT count(*) FROM dt_adversary_run").fetchone()[0]

    before = count()
    report = run(x.client, p, labels)
    assert run(x.client, p, labels) == report
    assert count() == before
    assert x.client.get(saved).json() == before_view
    assert before_view["model"] == row["model"] and before_view["trace"] == row["trace"]
    assert report["overall"]["n"] == 1 and not report["overall"]["sufficient_support"]
    assert "observed_options" not in report
    assert report["overall"]["score_95"] is None and report["overall"]["improvement_95"] is None
    assert not report["all_reported_slices_supported"] and report["missing_domains"] == []
    assert report["strata"] == {"1": report["overall"]}
    assert report["provenance"]["inventory_checked"]
    assert report["provenance"]["population_count"] == 2
    assert report["provenance"]["prior_use_by_source"] == {"development": 1}
    assert report["thresholds"]["minimum_recall"] == 0.60
    assert report["validation_status"] == "Unvalidated" and report["release"] == "hold"
    text = json.dumps(report)
    assert not any(token in text for token in (p["reviewer"], row["id"], x.ex["id"], "qa-after", "qa-before"))
    for name in ("input_sha256", "result_sha256", "baseline_sha256", "package_sha256"):
        other = deepcopy(p)
        other["episodes"][1]["binding"][name] = "b" * 64
        with pytest.raises(ev.Hold, match="DIGEST"):
            run(x.client, other, labels)
    with pytest.raises(ev.Hold, match="REFERENCE_DIGEST"):
        run(x.client, p, labels + b" ")
    x.client.cookies.set("aimi_session", "model-planner")
    with pytest.raises(ev.Hold, match="REVIEWER"):
        run(x.client, p, labels)
    with pytest.raises(ev.Hold, match="READ_ONLY_REVIEWER"):
        run(x.client, dict(p, reviewer="model-planner"), labels)


def test_scoped_schedule_baseline_and_training_rate(planning):
    x = planning
    row = x.request("/recommendations", candidates(x))
    p, labels = protocol(row, x.ready["baseline_xt"], x.xid, "owner")
    p["episodes"][1]["binding"]["option_ordinal"] = 0
    x.client.cookies.set("aimi_session", "owner")
    path = "/recommendations/" + row["id"]
    before = x.request(path)
    report = run(x.client, p, labels)
    assert x.request(path) == before
    choice = row["recommended_option_version_id"]
    expected = (
        "no_recommendation"
        if not choice
        else ("recommended" if choice == row["candidates"][0]["option_version_id"] else "other_option")
    )
    assert report["observed_options"][expected]["missed"] == 1
    assert sum(group["n"] for group in report["observed_options"].values()) == 1
    wrong = deepcopy(p)
    wrong["episodes"][1]["binding"]["option_ordinal"] = 1
    raw = json.dumps(wrong).encode()
    with pytest.raises(ev.Hold, match="OPTION_ORDINAL"):
        ev.evaluate(x.client, raw, digest(raw), lambda: pytest.fail("remapped candidate opened labels"))
    # The same immutable recommendation can be returned by both wire schemas.
    legacy = deepcopy(before)
    for candidate in legacy["candidates"]:
        assert candidate.pop("outlook") is None
    pinned = ev.Protocol.model_validate(p)
    assert ev.schedule_prediction(
        pinned, pinned.episodes[1].binding, legacy, instant(x.ready["baseline_xt"])
    ) == (row["candidates"][0]["score"], None)
    assert before["model"] == row["model"] and checksum(before["model"]) == row["model_sha256"]
    assert before["approval_required"] and before["validation_state"] == ev.advice.LIMIT
    assert report["overall"]["score"] == pytest.approx(row["candidates"][0]["score"] ** 2)
    assert report["overall"]["training_rate"] == pytest.approx(
        float(row["model"]["validation"]["baseline"].split()[-1]), abs=1e-6
    )
    assert report["overall"]["calibration"][0]["observed_rate"] == 0
    assert report["slices"]["readiness"] == report["overall"]
    assert report["missing_domains"] == ["allocation", "service"]
    assert report["overall"]["accuracy"]["n"] == 1 and report["overall"]["bootstrap_replicates"] == 0
    assert not report["overall"]["statistical_thresholds_met"]
    with pytest.raises(ev.Hold, match="TRAINING_PIN"):
        run(x.client, dict(p, training_sha256="3" * 64), labels)
    other = deepcopy(p)
    other["episodes"][1]["binding"]["generation"] = "older"
    with pytest.raises(ev.Hold, match="READ_ONLY_REVIEWER"):
        run(x.client, other, labels)
    other["episodes"][1]["binding"]["generation"] = x.g
    other["episodes"][1]["binding"]["option_version_id"] = "cross-exercise"
    with pytest.raises(ev.Hold, match="OPTION_IDENTITY"):
        run(x.client, other, labels)
    grant(x.db, "owner", "DT_PLANNER", x.xid)
    with pytest.raises(ev.Hold, match="READ_ONLY_REVIEWER"):
        run(x.client, p, labels)


def test_automatic_schedule_keeps_every_paired_outlook_in_the_result_digest(planning):
    x = planning
    path, _ = pair(x)
    drain(x)
    study = x.request(path)
    assert study["state"] == "complete"
    x.client.cookies.set("aimi_session", "owner")
    url = "/recommendations/" + study["recommendation_id"]
    row = x.request(url)
    assert all(candidate["outlook"] for candidate in row["candidates"])
    p, labels = protocol(row, x.ready["baseline_xt"], x.xid, "owner")
    report = run(x.client, p, labels)
    assert report["overall"]["score"] == pytest.approx(row["candidates"][0]["score"] ** 2)
    assert report["release"] == "hold"
    pinned = ev.Protocol.model_validate(p)
    for mode in ("change", "remove", "clear"):
        altered = deepcopy(row)
        other = altered["candidates"][1]
        if mode == "change":
            other["outlook"]["finished"] -= 1
        elif mode == "remove":
            del other["outlook"]
        else:
            other["outlook"] = None
        with pytest.raises(ev.Hold, match="SCHEDULE_RESULT_DIGEST"):
            ev.schedule_prediction(
                pinned, pinned.episodes[1].binding, altered, instant(x.ready["baseline_xt"])
            )
    assert x.request(url) == row


def test_qa_preserves_the_selected_business_receipt_and_original_exercise_observation(planning):
    x = planning
    source = register(x)
    record = publish(x, source, "first")
    info(x, payload=link(x, record))
    baseline = x.request("/baselines", capture(x, "Reviewed source"))
    x.conditions["baseline_id"] = baseline["id"]
    row = x.request("/recommendations", candidates(x))
    protocol_data, labels = protocol(row, baseline["baseline_xt"], x.xid, "owner")
    publish(x, source, "later", "unavailable")
    x.client.cookies.set("aimi_session", "owner")
    report = run(x.client, protocol_data, labels)
    assert report["overall"]["n"] == 1 and report["release"] == "hold"
    assert report["validation_status"] == "Unvalidated"
    assert report["provenance"]["held_out_with_business_inputs"] == 1
    assert x.request("/recommendations/" + row["id"]) == row
    saved = x.request("/baselines/" + baseline["id"])
    mapped = next(r for r in saved["records"] if r["exercise_ref"] == "TF-02")
    assert mapped["reported_availability"] != mapped["decision_availability"] == "known_available"
    field = next(f for f in mapped["fields"] if f["field_code"] == "availability")
    receipt = field["evidence"]["business_availability"]
    assert receipt["receipt_seq"] == record["seq"]
    assert not any(t in json.dumps(report) for t in (receipt["fingerprint"], receipt["receipt_sha256"]))
    at = instant(saved["baseline_xt"])
    with pytest.raises(ev.Hold, match="HISTORICAL_BUSINESS_INPUT"):
        ev.check_baseline(ev.BaselineDetail.model_validate(saved), at, synthetic_qa=False)
    late = iso(instant(saved["created_at"]) + 1)
    for changes in (
        {"observed_at": late},
        {"received_at": late},
        {"confidence": receipt["quality"] + 1},
        {"availability": "known_unavailable"},
        {"fingerprint": "bad"},
        {"mapping_seq": 0},
        {"receipt_seq": 0},
        {"private_name": "excluded"},
    ):
        field["evidence"]["business_availability"] = receipt | changes
        with pytest.raises((ev.Hold, ValidationError)):
            ev.check_baseline(ev.BaselineDetail.model_validate(saved), at, synthetic_qa=True)


def test_unsupported_schedule_never_opens_references_or_changes_saved_public_view(planning):
    x = planning
    body = candidates(x)
    # A valid saved study with a horizon outside the fitted schedule model's range.
    body["horizon_xt"] = iso(instant(x.ready["baseline_xt"]) + 106 * 60_000)
    row = x.request("/recommendations", body)
    assert row["recommended_option_version_id"] is None
    assert all(item["support"] == "insufficient_support" for item in row["candidates"])
    p, _ = protocol(row, x.ready["baseline_xt"], x.xid, "owner")
    x.client.cookies.set("aimi_session", "owner")
    path = "/recommendations/" + row["id"]
    original = x.request(path)
    raw = json.dumps(p).encode()
    with pytest.raises(ev.Hold, match="OUT_OF_SUPPORT"):
        ev.evaluate(x.client, raw, digest(raw), lambda: pytest.fail("unsupported case opened labels"))
    assert x.request(path) == original


@pytest.fixture
def qa():
    # Only field-validation controls here. API predictions are exercised above.
    version = "1.0.0"
    return protocol(
        dict(
            id="qa-only",
            generation="qa-generation",
            model_version=version,
            model_sha256=ev.tree.PINS[version],
            input_sha256=checksum("qa-input"),
            result_sha256=checksum("qa-result"),
            baseline_sha256=checksum("qa-baseline"),
        ),
        iso(60000),
        "qa-only",
        "qa-viewer",
        checksum("qa-exercise"),
    )


@pytest.mark.parametrize(
    "code",
    sorted(path.parent.name for path in (ev.ROOT / "fixtures").glob("EX-*/exercise.json"))
    + ["ex-trail-01", "EX-AI-01234567", "ex-ai-abcdef00"],
)
def test_bundled_scope_cannot_be_relabelled_as_an_authorised_study(qa, monkeypatch, code):
    # Discover all installed demo sources independently of the evaluator's list.
    # Only the server's scoped status is needed to refuse a protected study.
    data, _ = qa
    data.update(
        origin="authorised_deidentified",
        authority=dict(
            authorised=True,
            expires_utc="2099-01-01T00:00:00Z",
            rights_sha256=checksum("rights"),
            provenance_sha256=checksum("origin"),
            separation_review_sha256=checksum("separation"),
            deidentification_sha256=checksum("redaction"),
        ),
    )

    def read_scope(client, path, generation):
        assert path == "dt/exercises/qa-only/status" and generation == "qa-generation"
        return dict(id="qa-only", code=code, connectivity="Isolated", clock_xt=iso(60000))

    monkeypatch.setattr(ev, "read", read_scope)
    monkeypatch.setattr(ev, "check_reviewer", lambda *args: "qa-viewer")
    raw = json.dumps(data).encode()
    with pytest.raises(ev.Hold, match="EXERCISE_SOURCE"):
        ev.evaluate(None, raw, digest(raw), lambda: pytest.fail("demo opened protected labels"))


@pytest.mark.parametrize("expire_during", ["replay", "read", "scoring", "never"])
def test_authority_must_cover_each_private_review_stage(qa, monkeypatch, expire_during):
    data, labels = qa
    data.update(
        origin="authorised_deidentified",
        authority=dict(
            authorised=True,
            expires_utc=iso(100000),
            rights_sha256=checksum("rights"),
            provenance_sha256=checksum("origin"),
            separation_review_sha256=checksum("separation"),
            deidentification_sha256=checksum("redaction"),
        ),
    )
    stages = []

    class Clock:
        @staticmethod
        def now(zone):
            return datetime.fromtimestamp(100 if expire_during in stages else 99, zone)

    def replay(*args):
        stages.append("replay")
        return ("idle", "idle"), None

    def read_labels():
        stages.append("read")
        return labels

    def score(*args):
        stages.append("scoring")
        return {}

    monkeypatch.setattr(ev, "datetime", Clock)
    monkeypatch.setattr(ev, "check_reviewer", lambda *args: "qa-viewer")
    monkeypatch.setattr(ev, "prediction", replay)
    monkeypatch.setattr(ev, "metrics", score)
    raw = json.dumps(data).encode()
    if expire_during == "never":
        report = ev.evaluate(None, raw, digest(raw), read_labels)
        assert report["release"] == "hold" and report["validation_status"] == "Unvalidated"
    else:
        with pytest.raises(ev.Hold, match="EXPIRED_AUTHORITY"):
            ev.evaluate(None, raw, digest(raw), read_labels)
    expected = ["replay", "read", "scoring"]
    assert stages == (expected if expire_during == "never" else expected[: expected.index(expire_during) + 1])


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        (dict(reviewer="QA-DEVELOPER"), "ROLE_CONFLICT"),
        (dict(model_author="qa-custodian"), "ROLE_CONFLICT"),
        (dict(origin="authorised_deidentified"), "NO_AUTHORITY"),
        (dict(source_sha256="a" * 64), "SOURCE_DIGEST"),
        (dict(metric="brier"), "QUEUE_PROTOCOL"),
        (dict(comparator="constant_training_rate"), "QUEUE_PROTOCOL"),
        (dict(engine="other"), "QUEUE_PROTOCOL"),
        (dict(minimum_per_outcome=29), "QUEUE_PROTOCOL"),
        (dict(minimum_improvement=0.09), "QUEUE_PROTOCOL"),
        (dict(minimum_recall=0.59), "QUEUE_PROTOCOL"),
        (dict(minimum_macro_f1=0.74), "QUEUE_PROTOCOL"),
    ],
)
def test_protocol_rejects_undeclared_population_or_weakened_gates(qa, change, reason):
    data, _ = qa
    with pytest.raises(ev.Hold, match=reason):
        ev.validate_protocol(ev.Protocol.model_validate(dict(data, **change)))


@pytest.mark.parametrize(
    "field", ["key", "site_period_sha256", "episode_sha256", "related_cluster_sha256", "decision_xt"]
)
def test_no_duplicate_or_related_groups_cross_splits(qa, field):
    p, _ = qa
    p["episodes"][0][field] = p["episodes"][1][field]
    with pytest.raises(ev.Hold, match="RELATED_EPISODES|SPLIT_ORDER"):
        ev.validate_protocol(ev.Protocol.model_validate(p))


@pytest.mark.parametrize("field", ["population", "exclusions", "prior_use"])
def test_inventory_digests_are_recomputed_before_accessing_private_data(qa, field):
    p, _ = qa
    p[field + "_sha256"] = checksum("incorrect")
    raw = json.dumps(p).encode()
    with pytest.raises(ev.Hold, match="INVENTORY_DIGEST"):
        ev.evaluate(None, raw, digest(raw), lambda: pytest.fail("references must remain sealed"))


@pytest.mark.parametrize("source", ["training", "development", "previous_evaluation"])
@pytest.mark.parametrize("field", list(ev.Fingerprints.model_fields))
def test_reject_prior_use_even_if_new_episode_and_site_aliases_are_registered(qa, source, field):
    p, _ = qa
    prior = p["inventory"]["prior_use"][0]
    prior["source"] = source
    prior[field] = p["episodes"][1][field]
    pin_inventory(p)
    with pytest.raises(ev.Hold, match="PRIOR_USE_OVERLAP"):
        ev.validate_protocol(ev.Protocol.model_validate(p))


def test_population_and_exclusions_must_reconcile_exactly(qa):
    p, _ = qa
    inventory = p["inventory"]
    duplicate = dict(inventory["population"][0], key="qa-excluded")
    inventory["population"].append(duplicate)
    pin_inventory(p)
    with pytest.raises(ev.Hold, match="POPULATION_ACCOUNTING"):
        ev.validate_protocol(ev.Protocol.model_validate(p))
    inventory["exclusions"].append(dict(key="qa-excluded", reason="duplicate"))
    pin_inventory(p)
    with pytest.raises(ev.Hold, match="POPULATION_ACCOUNTING"):
        ev.validate_protocol(ev.Protocol.model_validate(p))
    p["excluded_count"] = 1
    ev.validate_protocol(ev.Protocol.model_validate(p))
    for key in ("qa-after", "not-in-roster"):
        inventory["exclusions"][0]["key"] = key
        pin_inventory(p)
        with pytest.raises(ev.Hold, match="POPULATION_ACCOUNTING"):
            ev.validate_protocol(ev.Protocol.model_validate(p))


def test_pinned_roster_cannot_be_rebound_and_legacy_qa_cannot_claim_external_review(qa):
    p, _ = qa
    p["inventory"]["population"][1]["episode_sha256"] = checksum("substitute")
    pin_inventory(p)
    with pytest.raises(ev.Hold, match="POPULATION_IDENTITY"):
        ev.validate_protocol(ev.Protocol.model_validate(p))
    p["schema_version"] = "offline-model-evaluation-1"
    del p["inventory"], p["prior_use_sha256"]
    ev.validate_protocol(ev.Protocol.model_validate(p))
    p.update(
        origin="authorised_deidentified",
        authority=dict(
            authorised=True,
            expires_utc="2099-01-01T00:00:00Z",
            rights_sha256=checksum("rights"),
            provenance_sha256=checksum("origin"),
            separation_review_sha256=checksum("separation"),
            deidentification_sha256=checksum("redaction"),
        ),
    )
    with pytest.raises(ev.Hold, match="INVENTORY_REQUIRED"):
        ev.validate_protocol(ev.Protocol.model_validate(p))


def test_disallow_repeat_result_and_selective_subgroup_reporting(qa):
    p, _ = qa
    second = deepcopy(p["episodes"][1])
    second["key"] = "extra"
    for name in ev.Fingerprints.model_fields:
        second[name] = checksum(["extra", name])
    second["binding"].update(input_sha256=checksum("extra-input"), baseline_sha256=checksum("extra-baseline"))
    p["episodes"].append(second)
    p["inventory"]["population"].append({k: second[k] for k in ev.Member.model_fields})
    pin_inventory(p)
    with pytest.raises(ev.Hold, match="REUSED_RESULT"):
        ev.validate_protocol(ev.Protocol.model_validate(p))
    second["binding"]["result_id"] = "separate"
    del second["stratum"]
    with pytest.raises(ev.Hold, match="STRATUM_COVERAGE"):
        ev.validate_protocol(ev.Protocol.model_validate(p))


def test_reviewer_or_candidate_change_during_scoring_withholds_report(qa, monkeypatch):
    p, raw = qa
    monkeypatch.setattr(ev, "prediction", lambda *args: (("idle", "idle"), None))
    reviewers = iter(["original", "original", "changed"])
    monkeypatch.setattr(ev, "check_reviewer", lambda *args: next(reviewers))
    with pytest.raises(ev.Hold, match="REVIEWER_CHANGED"):
        run(None, p, raw)
    monkeypatch.setattr(ev, "check_reviewer", lambda *args: "original")
    sources = iter([p["source_sha256"], p["source_sha256"], checksum("shifted candidate")])
    monkeypatch.setattr(ev, "source_pin", lambda: next(sources))
    with pytest.raises(ev.Hold, match="SOURCE_DIGEST"):
        run(None, p, raw)


def test_source_change_during_forecasting_keeps_private_labels_sealed(qa, monkeypatch):
    p, _ = qa
    raw = json.dumps(p).encode()

    def replay(*args):
        monkeypatch.setattr(ev, "source_pin", lambda: checksum("changed before unblinding"))
        return ("idle", "idle"), None

    monkeypatch.setattr(ev, "check_reviewer", lambda *args: "original")
    monkeypatch.setattr(ev, "prediction", replay)
    with pytest.raises(ev.Hold, match="SOURCE_DIGEST"):
        ev.evaluate(None, raw, digest(raw), lambda: pytest.fail("changed candidate opened labels"))


def test_reject_viewer_with_unexpected_permissions_or_global_grant(qa, monkeypatch):
    p = ev.Protocol.model_validate(qa[0])
    _, held, _ = ev.validate_protocol(p)
    grant = dict(
        scope_id="qa-only",
        generation="qa-generation",
        role_code="DT_VIEWER",
        permissions=["dt.exercise.read"],
    )
    identity = dict(username=p.reviewer, user_id="test", must_change_password=False, grants=[grant])
    monkeypatch.setattr(ev, "read", lambda *args: identity)
    assert ev.check_reviewer(None, p, held) == "test"
    for extra in (
        dict(grant, scope_id=None),
        dict(grant, permissions=["dt.exercise.read", "dt.run.execute"]),
    ):
        identity["grants"] = [grant, extra]
        with pytest.raises(ev.Hold, match="READ_ONLY_REVIEWER_REQUIRED"):
            ev.check_reviewer(None, p, held)


def test_blinding_missing_or_post_cutoff_analysis_labels(qa):
    p, raw = qa
    with pytest.raises(ev.Hold, match="PROTOCOL_DIGEST"):
        ev.evaluate(None, b"{}", "a" * 64, lambda: pytest.fail("must not read references"))
    with pytest.raises(ev.Hold, match="DUPLICATE_JSON_KEY"):
        ev.decode(b'{"qa":"a","qa":"b"}')
    with pytest.raises(ValidationError):
        ev.Protocol.model_validate(dict(p, lantern_score=1))
    e = ev.Protocol.model_validate(p)
    _, _, cutoff = ev.validate_protocol(e)
    labels = json.loads(raw)
    labels["qa-before"]["observed_xt"] = iso(cutoff)
    for key in ("FUTURE_ANALYSIS_LABEL", "LABEL_COVERAGE"):
        value = json.dumps(labels).encode()
        with pytest.raises(ev.Hold, match=key):
            ev.references(e.model_copy(update={"reference_sha256": digest(value)}), value, cutoff)
        labels.pop("qa-before", None)


def test_paired_metrics_keep_failures_and_zero_support_visible(qa):
    p = ev.Protocol.model_validate(qa[0])
    # Mathematical unit vectors, deliberately wrong on half the four outcomes.
    rows = [
        ("idle", "idle", "idle"),
        ("wait", "idle", "wait"),
        ("submit_one", "wait", "submit_one"),
        ("submit_pair", "submit_pair", "submit_one"),
    ]
    report = ev.metrics(p, rows, "idle")
    assert report == ev.metrics(p, rows, "idle")
    assert report["failures"] == 2 and report["classes"]["submit_one"]["recall"] == 0
    assert report["score"] == pytest.approx((2 / 3 + 1) / 4)
    assert report["accuracy"]["correct"] == 2 and report["accuracy"]["n"] == 4
    assert report["accuracy"]["fraction"] == 0.5
    assert report["accuracy"]["wilson_95"] == pytest.approx([0.15003899, 0.84996101])
    assert report["accuracy"]["comparators"]["single"]["correct"] == 3
    assert report["classes"]["submit_one"]["precision"] is None
    assert report["classes"]["submit_one"]["precision_95"] is None
    assert report["classes"]["submit_one"]["predicted"] == 0
    assert report["classes"]["idle"]["true_positives"] == 1
    assert report["classes"]["idle"]["predicted"] == 2
    assert report["single"] > report["majority"] and report["improvement"] < 0
    assert not report["sufficient_support"] and not report["statistical_thresholds_met"]
    assert report["improvement_95"][0] <= report["improvement"] <= report["improvement_95"][1]


def test_missing_class_remains_unmeasured_and_perfect_accuracy_cannot_substitute_for_support(qa):
    p = ev.Protocol.model_validate(qa[0])
    rows = [(action, action, "idle") for action in ev.ACTIONS for _ in range(p.minimum_per_outcome)]
    complete = ev.metrics(p, rows, "idle")
    assert complete["statistical_thresholds_met"] and complete["accuracy"]["fraction"] == 1
    assert complete["accuracy"]["wilson_95"][0] < 1 == complete["accuracy"]["wilson_95"][1]
    assert complete["majority_95"] == complete["single_95"]
    short = ev.metrics(p, rows[:-1], "idle")
    assert short["accuracy"]["fraction"] == 1 and short["outcomes_below_minimum"] == ["submit_pair"]
    assert not short["sufficient_support"] and not short["statistical_thresholds_met"]
    one = ev.metrics(p, rows[:1], "idle")
    assert one["classes"]["wait"]["recall"] is None and one["classes"]["wait"]["recall_95"] is None
    assert one["classes"]["wait"]["f1"] == 0
    assert one["score_95"] is one["majority_95"] is one["single_95"] is one["improvement_95"] is None
    assert one["bootstrap_replicates"] == 0
    assert one["accuracy"]["wilson_95"] == pytest.approx([0.2065493144, 1])


def test_paired_brier_draws_keep_identical_forecasts_paired_even_when_losses_vary():
    p = SimpleNamespace(model="schedule", minimum_per_outcome=2, minimum_improvement=0)
    rows = [("met", 0.3, None), ("missed", 0.3, None)] * 5
    stats = ev.metrics(p, rows, 0.3)
    assert stats == ev.metrics(p, rows, 0.3)
    assert stats["bootstrap_replicates"] == 1000
    assert stats["constant_95"] == stats["score_95"]
    assert stats["score_95"][0] < stats["score_95"][1]
    assert stats["improvement_95"] == [0, 0]
    assert stats["sufficient_support"] and not stats["statistical_thresholds_met"]


def test_schedule_accuracy_ties_extreme_calibration_and_missing_outcome():
    p = SimpleNamespace(model="schedule", minimum_per_outcome=2, minimum_improvement=0)
    rows = [("met", 0.5, None), ("missed", 0.5, None), ("met", 1, None), ("missed", 0, None)]
    stats = ev.metrics(p, rows, 0.5)
    assert stats["accuracy"]["correct"] == 3 and stats["accuracy"]["fraction"] == 0.75
    assert stats["accuracy"]["comparators"]["constant"]["fraction"] == 0.5
    assert stats["score"] == 0.125 and stats["constant"] == 0.25 and stats["improvement"] == 0.125
    low, middle, high = stats["calibration"]
    assert [(v["n"], v["met"]) for v in (low, middle, high)] == [(1, 0), (2, 1), (1, 1)]
    assert low["observed_rate_95"] == pytest.approx([0, 0.7934506856])
    assert high["observed_rate_95"] == pytest.approx([0.2065493144, 1])
    assert high["upper"] == 1 and middle["observed_rate"] == 0.5
    missing = ev.metrics(p, [("met", 1, None)] * 10, 0.2)
    assert missing["improvement_95"][0] > 0 and missing["accuracy"]["fraction"] == 1
    assert missing["outcomes_below_minimum"] == ["missed"] and not missing["statistical_thresholds_met"]


@pytest.mark.parametrize("value", [True, -0.1, 1.01, float("inf"), float("nan")])
def test_invalid_forecast_or_comparator_cannot_produce_an_accuracy_report(value):
    p = SimpleNamespace(model="schedule", minimum_per_outcome=1, minimum_improvement=0)
    with pytest.raises(ev.Hold, match="SCHEDULE_PREDICTION"):
        ev.metrics(p, [("met", value, None)], 0.5)
    with pytest.raises(ev.Hold, match="SCHEDULE_PREDICTION"):
        ev.metrics(p, [("met", 0.5, None)], value)


def test_empty_and_wrong_target_samples_have_no_statistical_report(qa):
    p = ev.Protocol.model_validate(qa[0])
    with pytest.raises(ev.Hold, match="EMPTY_EVALUATION"):
        ev.metrics(p, [], "idle")
    with pytest.raises(ev.Hold, match="WRONG_TARGET"):
        ev.metrics(p, [("met", "idle", "wait")], "idle")
    with pytest.raises(ev.Hold, match="QUEUE_PREDICTION"):
        ev.metrics(p, [("idle", "unknown", "wait")], "idle")


def test_future_receipt_or_modified_replay_blocks_labels(trial, monkeypatch):
    x = trial
    row = complete(x, queue(x))
    package = x.db.execute(
        "SELECT sha256 FROM dt_package WHERE id=(SELECT package_id FROM dt_exercise WHERE id=?)",
        (x.ex["generation"],),
    ).fetchone()[0]
    p, _ = protocol(row, row["baseline_xt"], x.ex["id"], "model-viewer", package)
    x.client.cookies.set("aimi_session", "model-viewer")
    verified_read = ev.read
    raw = json.dumps(p).encode()
    for fault in ("field", "record", "support", "binding", "replay", "sequence", "package", "ref"):

        def corrupt(*args, **kwargs):
            data = verified_read(*args, **kwargs)
            if "/baselines/" in args[1]:
                field = next(f for r in data["records"] for f in r["fields"] if f["received_xt"])
                future = iso(instant(row["baseline_xt"]) + 1)
                if fault == "field":
                    field["received_xt"] = future
                if fault == "record":
                    data["records"][0]["received_xt"] = future
                if fault == "support":
                    field["evidence"]["reports"][0]["received_xt"] = future
                if fault == "binding":
                    field["evidence"]["reports"][0]["entity_id"] = "other"
                if fault == "ref":
                    record = next(
                        r
                        for r in data["records"]
                        if r["exercise_ref"] == row["observations"][0]["exercise_ref"]
                    )
                    record["exercise_ref"] = "another-record"
            if fault == "replay" and args[1].endswith("replay"):
                data["trace"][0]["reason"] = "Changed"
            if fault == "sequence" and args[1].endswith("replay"):
                data["seq"] -= 1
            if fault == "package" and args[1].endswith(("result", "replay")):
                # Consistent transport reads cannot substitute a different embedded package.
                other = next(v for v in ev.tree.PINS if v != row["model_version"])
                data["model"] = ev.tree.load(other).metadata()
            return data

        monkeypatch.setattr(ev, "read", corrupt)
        error = {
            "replay": "REPLAY_CHANGED",
            "sequence": "REPLAY_CHANGED",
            "package": "QUEUE_PIN",
            "ref": "QUEUE_OBSERVATIONS",
        }.get(fault, "FUTURE_OR_UNBOUND_EVIDENCE")
        with pytest.raises(ev.Hold, match=error):
            ev.evaluate(x.client, raw, digest(raw), lambda: pytest.fail("labels opened before verification"))


def test_observed_options_never_credit_another_choice_or_abstention_to_the_model():
    stats = ev.choice_outcomes([("recommended", "missed"), ("other_option", "met")])
    assert stats["recommended"]["met_rate"] == 0
    assert stats["other_option"]["met_rate"] == 1
    assert stats["no_recommendation"]["met_rate"] is stats["no_recommendation"]["met_rate_95"] is None
    assert ev.choice_outcomes([("no_recommendation", "met")])["recommended"]["n"] == 0


def test_only_utf8_private_files_outside_checkout(tmp_path):
    with pytest.raises(UnicodeDecodeError):
        ev.decode('{"key":"test"}'.encode("utf-16"))
    local = tmp_path / "input.json"
    local.write_bytes(b"{}")
    assert ev.private(local) == b"{}"
    for path in [Path("input.json"), tmp_path / ".." / tmp_path.name / "input.json"]:
        with pytest.raises(ev.Hold, match="PRIVATE_FILE_REQUIRED"):
            ev.private(path)


def test_model_pins_match_both_active_recipes(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["evaluate", "--model-pins"])
    assert ev.main() == 0
    pins = json.loads(capsys.readouterr().out)
    assert pins["source_sha256"] == ev.source_pin()
    assert pins["schedule"]["model_version"] == ev.learned.VERSION
    assert pins["schedule"]["model_sha256"] == ev.advice.MODEL_SHA256
    assert pins["schedule"]["training_sha256"] == ev.advice.model()["data_sha256"]
    assert pins["queue"]["model_sha256"] == ev.tree.PINS[ev.tree.ACTIVE_VERSION]


def test_cli_does_not_echo_private_data(tmp_path, monkeypatch, capsys):
    data = b'{"private":"never print reference material"}'
    path = tmp_path / "protocol.json"
    path.write_bytes(data)
    monkeypatch.setattr(
        sys,
        "argv",
        ["evaluate", "--protocol", str(path), "--protocol-sha256", digest(data), "--references", str(path)],
    )
    assert ev.main() == 2
    output = capsys.readouterr()
    assert output.out == ""
    assert json.loads(output.err) == dict(
        validation_status="Unvalidated", release="hold", error="INVALID_OR_UNAVAILABLE_EVIDENCE"
    )
    with pytest.raises(ev.Hold, match="PRIVATE_FILE_REQUIRED"):
        ev.private(Path(__file__))
