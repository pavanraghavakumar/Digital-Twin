"""Read an approved exercise brief for an already authorised generation."""

import hashlib
import json
from pathlib import Path

from aimi.core.archives.files import ArchiveError, local_file, package_files

from .schema import StoredBrief


def saved_brief(db, generation):
    """Use only the pinned exercise document. Never replay a model request or roster."""
    pkg = db.execute(
        """SELECT p.*,e.name AS exercise_name FROM dt_package p JOIN dt_exercise e ON e.package_id=p.id
           WHERE e.id=? AND p.code GLOB 'EX-AI-*'""",
        (generation,),
    ).fetchone()
    if not pkg:
        return {}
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
        document = json.loads(data)
        brief = StoredBrief.model_validate(document["creator"])
        if (
            document["code"] != pkg["code"]
            or document["version"] != pkg["package_version"]
            or brief.title != pkg["exercise_name"]
        ):
            raise ValueError("Exercise brief does not match this generation")
        return {"brief": brief}
    except ArchiveError, OSError, ValueError, KeyError, TypeError, RecursionError:
        return {"brief_unavailable": True}
