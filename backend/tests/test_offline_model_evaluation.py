"""Synthetic QA only. Exercise private-reference plumbing, never historical acceptance."""

import hashlib
import json
import sys
from copy import deepcopy
from datetime import datetime
from pathlib import Path

import pytest
from adversary.test_contention import complete, queue
from adversary.test_contention import trial as trial
from pydantic import ValidationError
from test_admin_support import grant
from test_admin_support import runtime as runtime
from test_admin_support import store as store
from test_batches import candidates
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

    def count():
        return x.db.execute("SELECT count(*) FROM dt_adversary_run").fetchone()[0]

    before = count()
    report = run(x.client, p, labels)
    assert run(x.client, p, labels) == report
    assert count() == before
    assert report["overall"]["n"] == 1 and not report["overall"]["sufficient_support"]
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
    x.client.cookies.set("aimi_session", "owner")
    report = run(x.client, p, labels)
    assert report["overall"]["score"] == pytest.approx(row["candidates"][0]["score"] ** 2)
    assert report["overall"]["training_rate"] == pytest.approx(
        float(row["model"]["validation"]["baseline"].split()[-1]), abs=1e-6
    )
    assert report["overall"]["calibration"][0]["observed_rate"] == 0
    assert report["slices"]["readiness"] == report["overall"]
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
    sources = iter([p["source_sha256"], checksum("shifted candidate")])
    monkeypatch.setattr(ev, "source_pin", lambda: next(sources))
    with pytest.raises(ev.Hold, match="SOURCE_DIGEST"):
        run(None, p, raw)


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
    assert report["single"] > report["majority"] and report["improvement"] < 0
    assert not report["sufficient_support"] and not report["statistical_thresholds_met"]
    assert report["improvement_95"][0] <= report["improvement"] <= report["improvement_95"][1]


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
    for fault in ("field", "record", "support", "binding", "replay"):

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
            if fault == "replay" and args[1].endswith("replay"):
                data["trace"][0]["reason"] = "Changed"
            return data

        monkeypatch.setattr(ev, "read", corrupt)
        error = "REPLAY_CHANGED" if fault == "replay" else "FUTURE_OR_UNBOUND_EVIDENCE"
        with pytest.raises(ev.Hold, match=error):
            ev.evaluate(x.client, raw, digest(raw), lambda: pytest.fail("labels opened before verification"))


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
