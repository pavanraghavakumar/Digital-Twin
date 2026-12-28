"""One small authorised read for the exercise navigation. Never infer approval from a run."""

import hashlib
import json
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request

from aimi.core.archives.files import ArchiveError, local_file, package_files
from aimi.core.http import Strict

from .creator.schema import StoredBrief
from .picture.common import invalid
from .simulation.http import view
from .simulation.models import Meta

router = APIRouter(prefix="/dt/exercises/{xid}", tags=["Exercise workflow"])


class StepEvidence(Strict):
    id: str
    name: str


class Journey(Meta):
    available: bool
    brief: StoredBrief | None = None
    brief_unavailable: bool = False
    baseline: StepEvidence | None = None
    option: StepEvidence | None = None
    version_id: str | None = None
    run_id: str | None = None
    run_status: str | None = None
    comparison_id: str | None = None
    decision_id: str | None = None
    execution_state: str | None = None
    review_notes: int = 0


Kind = Literal["workspace", "baseline", "option", "version", "run", "comparison", "decision"]


def _brief(db, g, result):
    # The approved instructions belong to this exact package version. No model
    # request, raw description, roster or provider credential is replayed here.
    pkg = db.execute(
        """SELECT p.* FROM dt_package p JOIN dt_exercise e ON e.package_id=p.id
           WHERE e.id=? AND p.code GLOB 'EX-AI-*'""",
        (g,),
    ).fetchone()
    if not pkg:
        return
    try:
        filename = pkg["id"] + "/exercise.json"
        root = Path(db.execute("PRAGMA database_list").fetchone()[2]).parent / "content"
        expected = package_files(db, pkg)[filename]
        path = local_file(root, filename)
        if path.is_symlink() or path.stat().st_size > 65536:
            raise ValueError("Exercise brief unavailable")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("Exercise evidence changed")
        result["brief"] = StoredBrief.model_validate(json.loads(data)["creator"])
    except ArchiveError, OSError, ValueError, KeyError, TypeError:
        result["brief_unavailable"] = True


def progress(db, g, kind, key):
    """Follow only verified links. A missing or retired pin must not select the newest row."""
    result = {"available": True}
    absent = {"available": False}
    focus = key if kind == "run" else None
    if kind == "decision":
        row = db.execute(
            "SELECT primary_run_id,comparison_id FROM dt_decision WHERE exercise_id=? AND id=?", (g, key)
        ).fetchone()
        if not row:
            return absent
        result.update(decision_id=key, comparison_id=row["comparison_id"])
        focus = row["primary_run_id"]
    elif kind == "comparison":
        row = db.execute(
            """SELECT coalesce((
                  SELECT d.primary_run_id FROM dt_decision d
                  WHERE d.exercise_id=c.exercise_id AND d.comparison_id=c.id AND NOT EXISTS (
                    SELECT 1 FROM dt_decision n WHERE n.exercise_id=d.exercise_id AND n.supersedes_decision_id=d.id
                  ) ORDER BY d.rowid DESC LIMIT 1), c.reference_run_id)
                FROM dt_comparison c WHERE c.exercise_id=? AND c.id=?""",
            (g, key),
        ).fetchone()
        if not row:
            return absent
        result["comparison_id"] = key
        focus = row[0]
    if kind in ("option", "version"):
        target = "o.id" if kind == "option" else "v.id"
        row = db.execute(
            f"""SELECT o.id,o.name,v.id AS version,v.version_no,b.id AS baseline,b.name AS baseline_name
                FROM dt_option o
                JOIN dt_option_version v ON v.option_id=o.id
                LEFT JOIN dt_generation z ON z.id=o.generation_id AND z.exercise_id=o.exercise_id
                LEFT JOIN dt_baseline b ON b.id=z.baseline_id AND b.exercise_id=o.exercise_id
                WHERE o.exercise_id=? AND {target}=? ORDER BY v.version_no DESC LIMIT 1""",
            (g, key),
        ).fetchone()
        if not row:
            return absent
        result.update(
            option=dict(id=row["id"], name=f"{row['name']} v{row['version_no']}"), version_id=row["version"]
        )
        if row["baseline"]:
            result.update(baseline=dict(id=row["baseline"], name=row["baseline_name"]))

    args = [g]
    # A specifically selected study cell can be opened, but sample completions
    # must never displace the operator's plan in the general workflow.
    if focus:
        where = "r.id=?"
        args.append(focus)
    else:
        where = "r.batch_id IS NULL AND r.injection_id IS NULL AND r.case_id IS NULL"
        if kind == "baseline":
            where += " AND r.baseline_id=?"
            args.append(key)
        if kind in ("option", "version"):
            where += " AND r.option_version_id=?"
            args.append(result["version_id"])
            if result.get("baseline"):
                where += " AND r.baseline_id=?"
                args.append(result["baseline"]["id"])
    run = db.execute(
        f"""SELECT r.id,r.status,b.id AS baseline,b.name AS baseline_name,
                o.id AS option_id,o.name AS plan,v.id AS version,v.version_no
            FROM dt_run r JOIN dt_baseline b ON b.id=r.baseline_id AND b.exercise_id=r.exercise_id
            JOIN dt_option_version v ON v.id=r.option_version_id
            JOIN dt_option o ON o.id=v.option_id AND o.exercise_id=r.exercise_id
            WHERE r.exercise_id=? AND {where} ORDER BY r.rowid DESC LIMIT 1""",
        args,
    ).fetchone()
    if not run:
        if focus:
            return absent
        if kind in ("option", "version"):
            return result
        baseline = db.execute(
            "SELECT id,name FROM dt_baseline WHERE exercise_id=? AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1",
            (g, key, key),
        ).fetchone()
        if baseline:
            result["baseline"] = dict(baseline)
        elif kind == "baseline":
            return absent
        return result
    result.update(
        baseline=dict(id=run["baseline"], name=run["baseline_name"]),
        option=dict(id=run["option_id"], name=f"{run['plan']} v{run['version_no']}"),
        version_id=run["version"],
        run_id=run["id"],
        run_status=run["status"],
    )
    # Do not imply that an unrelated plan has been approved just because it
    # was among the supporting alternatives of a reviewed comparison.
    if kind not in ("decision", "comparison"):
        comp = db.execute(
            """SELECT c.id FROM dt_comparison c JOIN dt_comparison_run m ON m.comparison_id=c.id
               WHERE c.exercise_id=? AND m.run_id=? ORDER BY c.rowid DESC LIMIT 1""",
            (g, run["id"]),
        ).fetchone()
        if not comp:
            return result
        result["comparison_id"] = comp[0]
    if kind != "decision":
        decision = db.execute(
            """SELECT d.id FROM dt_decision d WHERE d.exercise_id=? AND d.comparison_id=?
               AND (? OR d.primary_run_id=?) AND NOT EXISTS (
                 SELECT 1 FROM dt_decision n WHERE n.exercise_id=d.exercise_id AND n.supersedes_decision_id=d.id
               ) ORDER BY d.rowid DESC LIMIT 1""",
            (g, result["comparison_id"], kind == "comparison", run["id"]),
        ).fetchone()
        if not decision:
            return result
        result["decision_id"] = decision[0]
    binding = (g, result["decision_id"])
    execution = db.execute(
        """SELECT state FROM dt_execution WHERE exercise_id=? AND decision_id=? ORDER BY attempt_no DESC LIMIT 1""",
        binding,
    ).fetchone()
    result["execution_state"] = execution[0] if execution else None
    result["review_notes"] = db.execute(
        "SELECT count(*) FROM dt_review_note WHERE exercise_id=? AND decision_id=?", binding
    ).fetchone()[0]
    return result


@router.get("/journey", operation_id="getExerciseJourney")
def journey(
    request: Request,
    xid: str,
    kind: Kind = "workspace",
    key: Annotated[str | None, Query(min_length=1, max_length=160)] = None,
) -> Journey:
    def lookup(db, g):
        if (kind == "workspace") != (key is None) or any(
            len(request.query_params.getlist(k)) > 1 for k in ("kind", "key")
        ):
            raise invalid("key", "Select one saved item for this exercise.")
        result = progress(db, g, kind, key)
        if result["available"]:
            _brief(db, g, result)
        return result

    return view(request, xid, lookup)
