"""Paged titles for reopening saved work. No case matrices or model blobs on list views."""

from aimi.core.http import Strict

from ..picture.common import iso
from ..simulation.http import page, view


class StudySummary(Strict):
    id: str
    title: str
    created_at: str
    baseline_id: str
    status: str


LISTS = {
    "batches": """SELECT b.id,b.created_at,b.baseline_id,s.name AS title,
       CASE WHEN x.batch_id IS NOT NULL THEN 'cancelled'
            WHEN EXISTS (SELECT 1 FROM dt_run r WHERE r.batch_id=b.id AND r.status IN ('queued','running')) THEN 'pending'
            WHEN EXISTS (SELECT 1 FROM dt_run r WHERE r.batch_id=b.id AND r.status='failed'
                   AND NOT EXISTS(SELECT 1 FROM dt_run a WHERE a.retry_of_run_id=r.id)) THEN 'failed'
            ELSE 'complete' END AS status
       FROM dt_batch b JOIN dt_case_set s ON s.id=b.case_set_id AND s.exercise_id=b.exercise_id
       LEFT JOIN dt_batch_cancellation x ON x.batch_id=b.id AND x.exercise_id=b.exercise_id
       WHERE b.exercise_id=? AND json_type(s.ranges_json,'$.input_sha256')='text'
       ORDER BY b.created_at DESC,b.rowid DESC""",
    "rehearsals": """SELECT b.id,b.created_at,c.baseline_id,t.name AS title,
       CASE WHEN 'failed' IN (a.status,e.status,r.status) THEN 'failed'
            WHEN a.status='succeeded' AND e.status='succeeded'
            AND (b.revised_run_id IS NULL OR r.status='succeeded') THEN 'complete'
            ELSE 'pending' END AS status
       FROM dt_rehearsal b JOIN dt_injection_context c ON c.injection_id=b.injection_id AND c.exercise_id=b.exercise_id
       JOIN dt_injection i ON i.id=c.injection_id
       JOIN dt_event_template t ON t.id=i.event_template_id AND t.exercise_id=b.exercise_id
       JOIN dt_run a ON a.id=b.original_run_id AND a.exercise_id=b.exercise_id
       JOIN dt_run e ON e.id=b.event_run_id AND e.exercise_id=b.exercise_id
       LEFT JOIN dt_run r ON r.id=b.revised_run_id AND r.exercise_id=b.exercise_id
       WHERE b.exercise_id=? ORDER BY b.created_at DESC,b.rowid DESC""",
    "recommendations": """SELECT a.id,a.created_at,a.baseline_id,s.name AS title,'saved' AS status
       FROM dt_recommendation a JOIN dt_case_set s ON s.id=a.case_set_id AND s.exercise_id=a.exercise_id
       WHERE a.exercise_id=? ORDER BY a.created_at DESC,a.rowid DESC""",
}


def studies(request, xid, paging, kind):
    def lookup(db, g):
        rows = db.execute(LISTS[kind], (g,))
        return page(request, g, rows, paging, lambda r: dict(dict(r), created_at=iso(r["created_at"])))

    return view(request, xid, lookup)
