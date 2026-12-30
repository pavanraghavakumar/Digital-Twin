"""Optional independent disclosure of queue metrics. Never load labels or change a model."""

import hashlib
import json
import math
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from pydantic import Field

from aimi.core.http import Strict

from ..picture.common import checksum, instant
from .models import QueueHistoricalReview, QueueReviewSummary

ROOT = Path(__file__).resolve().parents[4]
MAX_SUMMARY = 8192


def source_pin():
    """Bind scoring, preprocessing and model code to the evaluator's exact checkout."""
    base = ROOT / "backend" / "aimi" / "dt"
    files = [
        ROOT / "tools" / "evaluate_offline_models.py",
        base / "collection.py",
        base / "picture" / "common.py",
        base / "picture" / "models.py",
    ]
    files.extend((base / "adversary" / "packages").glob("*.json"))
    for folder in ("adversary", "options", "simulation", "batches"):
        files.extend((base / folder).rglob("*.py"))
    return checksum(
        {f.relative_to(ROOT).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest() for f in files}
    )


class QueueDisclosure(Strict):
    schema_version: Literal["queue-disclosure-1"]
    model: Literal["queue"]
    origin: Literal["authorised_deidentified"]
    source_sha256: str = Field(pattern="^[a-f0-9]{64}$")
    minimum_per_outcome: int = Field(ge=30, le=1250)
    least_supported_count: int = Field(ge=30, le=1250)
    minimum_recall: float = Field(ge=0.60, le=1)
    minimum_macro_f1: float = Field(ge=0.75, le=1)
    minimum_improvement: float = Field(ge=0.10, le=1)
    summary: QueueReviewSummary

    def checked(self, metadata):
        s = self.summary
        if any(getattr(s, k) != metadata[k] for k in ("model_sha256", "engine_version", "model_version")):
            raise ValueError("Model mismatch")
        if self.source_sha256 != source_pin():
            raise ValueError("Evaluator mismatch")
        if not self.minimum_per_outcome <= self.least_supported_count <= s.episodes // 4:
            raise ValueError("Insufficient evidence")
        # The least-recalled class has precision at most one. The other
        # three classes can contribute at most one each to the four-way mean.
        best_f1 = 2 * s.min_recall / (1 + s.min_recall)
        if not (
            s.macro_f1_low <= s.macro_f1_high
            and s.improvement_low <= s.improvement_high
            and s.macro_f1 <= (3 + best_f1) / 4 + 1e-12
            and (s.min_recall < 1 or math.isclose(s.macro_f1, 1, rel_tol=0, abs_tol=1e-12))
            and math.isclose(s.improvement, s.macro_f1 - s.better_baseline, rel_tol=0, abs_tol=1e-12)
        ):
            raise ValueError("Inconsistent scores")
        meets = (
            s.macro_f1 >= self.minimum_macro_f1
            and s.min_recall >= self.minimum_recall
            and s.improvement >= self.minimum_improvement
            and s.improvement_low > 0
        )
        if meets != s.statistical_thresholds_met:
            raise ValueError("Inconsistent verdict")
        if not instant(s.reviewed_at) <= datetime.now(UTC).timestamp() * 1000 < instant(s.expires_at):
            raise ValueError("Outside permission window")
        return s


def external_path(path: Path):
    """Only operator-configured local files outside the code tree, without redirects."""
    if (
        not path.is_absolute()
        or path.anchor.startswith(("//", "\\\\"))
        or ".." in path.parts
        or (os.name == "nt" and (":" in str(path)[len(path.anchor) :] or os.path.isreserved(path)))
        or any(p.is_symlink() or p.is_junction() for p in (*reversed(path.parents), path))
        or path.resolve().is_relative_to(ROOT)
    ):
        raise ValueError("Local external file required")
    return path


def _read(path, limit):
    path = external_path(path)
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError("Invalid review file")
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if not 0 < len(raw) <= limit:
        raise ValueError("Invalid review size")
    return raw


def _unique(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Duplicate field")
    return fields


def load_summary(metadata):
    """Fail closed for the review only. Never return paths, errors or previous evidence."""
    filename = os.environ.get("AIMI_QUEUE_REVIEW_FILE")
    key = os.environ.get("AIMI_QUEUE_REVIEW_PUBLIC_KEY")
    if filename is None and key is None:
        return QueueHistoricalReview(state="missing", summary=None)
    try:
        if not metadata or not filename or not key or not re.fullmatch("[0-9a-fA-F]{64}", key):
            raise ValueError("Incomplete configuration")
        verifier = Ed25519PublicKey.from_public_bytes(bytes.fromhex(key))
        raw = _read(Path(filename), MAX_SUMMARY)
        verifier.verify(_read(Path(filename + ".sig"), 64), raw)
        report = QueueDisclosure.model_validate(json.loads(raw.decode("utf-8"), object_pairs_hook=_unique))
        return QueueHistoricalReview(state="reviewed", summary=report.checked(metadata))
    except InvalidSignature, UnsupportedAlgorithm, ValueError, OSError, OverflowError, RecursionError:
        return QueueHistoricalReview(state="unavailable", summary=None)
