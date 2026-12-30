"""Synthetic test controls only. Ephemeral keys and toy counts are never product evidence."""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from adversary.test_contention import complete, queue, request
from adversary.test_contention import trial as trial
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from aimi.dt.adversary import model, review

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import evaluate_offline_models as ev  # noqa: E402


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.delenv("AIMI_QUEUE_REVIEW_FILE", raising=False)
    monkeypatch.delenv("AIMI_QUEUE_REVIEW_PUBLIC_KEY", raising=False)


def inputs(positive=True):
    # Exercise the disclosure boundary after scoring, without reading any private material.
    p = SimpleNamespace(
        origin="authorised_deidentified",
        schema_version="offline-model-evaluation-2",
        model="queue",
        authority=SimpleNamespace(authorised=True, expires_utc="2099-01-02T00:00:00Z"),
        model_version=model.ACTIVE_VERSION,
        engine=model.ENGINE,
        model_sha256=model.PINS[model.ACTIVE_VERSION],
        source_sha256=ev.source_pin(),
        minimum_per_outcome=30,
        minimum_recall=0.6,
        minimum_macro_f1=0.75,
        minimum_improvement=0.10,
    )
    rows = [(a, a if positive else "idle", "submit_one" if positive else a) for a in ev.ACTIONS] * 30
    report = dict(
        provenance=dict(
            inventory_checked=True,
            held_out_count=len(rows),
            scored_count=len(rows),
            reference_sha256="private",
        ),
        missing_domains=[],
        all_reported_slices_supported=True,
        overall=ev.metrics(p, rows, "idle"),
    )
    return p, report


def sign(monkeypatch, path, raw):
    signer = Ed25519PrivateKey.generate()
    path.write_bytes(raw)
    path.with_suffix(".json.sig").write_bytes(signer.sign(raw))
    monkeypatch.setenv("AIMI_QUEUE_REVIEW_FILE", str(path))
    monkeypatch.setenv("AIMI_QUEUE_REVIEW_PUBLIC_KEY", signer.public_key().public_bytes_raw().hex())


def test_review_is_optional_and_read_only_for_scoped_users(trial, monkeypatch, tmp_path):
    x = trial
    assert request(x, "/model")["historical_review"] == {"state": "missing", "summary": None}
    saved = complete(x, queue(x))
    path = tmp_path / "summary.json"
    p, report = inputs()
    ev.write_queue_candidate(path, p, report)
    raw = path.read_bytes()
    assert all(k not in raw for k in (b"private", b"reference_sha256", b"protocol", b"classes", b"confusion"))
    with pytest.raises(FileExistsError):
        ev.write_queue_candidate(path, p, report)
    monkeypatch.setenv("AIMI_QUEUE_REVIEW_FILE", str(path))
    unavailable = {"state": "unavailable", "summary": None}
    assert request(x, "/model")["historical_review"] == unavailable
    sign(monkeypatch, path, raw)
    x.client.cookies.set("aimi_session", "model-viewer")
    result = request(x, "/model")
    assert result["historical_review"] == {"state": "reviewed", "summary": json.loads(raw)["summary"]}
    assert result["historical_review"]["summary"]["statistical_thresholds_met"]
    assert "source_sha256" not in result["historical_review"]["summary"]
    assert result["model"]["validation_status"] == "Unvalidated"
    assert request(x, "/runs/" + saved["id"] + "/result") == saved
    x.client.cookies.set("aimi_session", "model-other")
    assert "historical_review" not in request(x, "/model", expected=404)
    x.client.cookies.set("aimi_session", "model-planner")
    path.write_bytes(raw + b" ")
    assert request(x, "/model")["historical_review"] == unavailable
    assert complete(x, queue(x))["validation_status"] == "Unvalidated"


def test_negative_review_visible_until_withdrawn(monkeypatch, tmp_path):
    path = tmp_path / "summary.json"
    p, report = inputs(False)
    ev.write_queue_candidate(path, p, report)
    sign(monkeypatch, path, path.read_bytes())
    model_info = model.load().metadata()
    assert review.load_summary(None).state == "unavailable"
    result = review.load_summary(model_info)
    assert result.state == "reviewed"
    assert result.summary.improvement < 0 and not result.summary.statistical_thresholds_met
    assert result.summary.improvement_low < 0
    path.with_suffix(".json.sig").unlink()
    assert review.load_summary(model_info).state == "unavailable"
    sign(monkeypatch, path, path.read_bytes())
    monkeypatch.setenv(
        "AIMI_QUEUE_REVIEW_PUBLIC_KEY", Ed25519PrivateKey.generate().public_key().public_bytes_raw().hex()
    )
    assert review.load_summary(model_info).state == "unavailable"


def test_invalid_disclosures_are_hidden_even_with_signature(monkeypatch, tmp_path):
    path = tmp_path / "summary.json"
    ev.write_queue_candidate(path, *inputs())
    raw = path.read_bytes()
    valid = json.loads(raw)
    metadata = model.load().metadata()
    bad = [
        b"{",
        raw.replace(b'"model":', b'"model":"queue","model":'),
        b" " * (review.MAX_SUMMARY + 1),
        raw.replace(b'"macro_f1":1.0', b'"macro_f1":NaN'),
    ]
    for field, value in [
        ("origin", "synthetic_qa"),
        ("model", "schedule"),
        ("source_sha256", "f" * 64),
        ("minimum_per_outcome", 31),
        ("least_supported_count", 31),
        ("minimum_recall", 0.1),
        ("reviewer", "private"),
        ("schema_version", "future"),
    ]:
        bad.append(json.dumps({**valid, field: value}).encode())
    for field, value in [
        ("model_version", "0.9.0"),
        ("model_sha256", "a" * 64),
        ("engine_version", "different"),
        ("reviewed_at", "2099-01-01T00:00:00Z"),
        ("expires_at", "2000-01-01T00:00:00Z"),
        ("expires_at", "2099-02-30T00:00:00Z"),
        ("reviewed_at", "2026-01-01"),
        ("episodes", 119),
        ("min_recall", 0.2),
        ("min_recall", 0.61),  # Within threshold, impossible with perfect macro F1.
        ("macro_f1_high", 0.1),
        ("improvement", 0.01),
        ("better_baseline", -1.0),
        ("improvement_high", -1),
        ("statistical_thresholds_met", False),
        ("improvement_low", 0),
        ("raw_episodes", ["private"]),
    ]:
        bad.append(json.dumps({**valid, "summary": {**valid["summary"], field: value}}).encode())
    for i, payload in enumerate(bad):
        sign(monkeypatch, path, payload)
        result = review.load_summary(metadata)
        assert result.state == "unavailable" and result.summary is None, i


def test_no_export_for_demo_incomplete_or_unauthorised_reports(tmp_path):
    dest = tmp_path / "summary.json"
    p, report = inputs()
    p.origin, p.authority = "synthetic_qa", None
    with pytest.raises(ev.Hold, match="AUTHORISED_ACTIVE_QUEUE_REQUIRED"):
        ev.write_queue_candidate(dest, p, report)
    p, report = inputs()
    with pytest.raises(ValueError):
        ev.write_queue_candidate(Path("review.json"), p, report)
    with pytest.raises(ValueError):
        ev.write_queue_candidate(review.ROOT / "review.json", p, report)
    with pytest.raises(ValueError):
        review.external_path(tmp_path / ".." / "review.json")
    report["all_reported_slices_supported"] = False
    with pytest.raises(ev.Hold, match="INCOMPLETE_QUEUE_EVIDENCE"):
        ev.write_queue_candidate(dest, p, report)
    p.authority.expires_utc = "2000-01-01T00:00:00Z"
    with pytest.raises(ev.Hold, match="EXPIRED_AUTHORITY"):
        ev.write_queue_candidate(dest, p, report)
    assert not dest.exists()
