import type { AutomaticStudy } from '../../core/openapi';
import type { Option } from '../options/service';
import type { Run, RunBody } from './service';

export function hasModifiedConditions(row:Run) {
  const conditions=row.conditions;
  return row.case_id!=null || conditions?.['case_id']!=null || conditions?.['case_set_id']!=null ||
    conditions?.['injection_id']!=null || (Array.isArray(conditions?.['changes']) && conditions['changes'].length>0);
}

function original(row:Run) {
  return !hasModifiedConditions(row) && Array.isArray(row.conditions?.['changes']);
}

const validLimit=(value:number|null)=>value===null || (Number.isSafeInteger(value) && value>0);

/** Only the study service can distinguish a lone eligible projection from a rehearsal control. */
export function waitingForPlan(row:Run,study:AutomaticStudy|null|undefined,generation:string) {
  return row.status==='succeeded' && row.run_generation===generation && row.can_repeat && !!row.conditions_sha256 &&
    Date.parse(row.deadline_xt)>=Date.parse(row.baseline_xt) && Date.parse(row.horizon_xt)>Date.parse(row.baseline_xt) &&
    validLimit(row.resources.max_concurrent_staff) && validLimit(row.resources.max_staff_min) &&
    original(row) && study?.state==='waiting' && study.generation===generation && !study.study_key &&
    study.run_id===row.id && study.run_ids.length===1 && study.run_ids[0]===row.id &&
    study.option_id===row.option_id && study.option_version_id===row.option_version_id &&
    study.option_version_ids.length===1 && study.option_version_ids[0]===row.option_version_id &&
    study.baseline_id===row.baseline_id && study.objective_id===row.objective_id;
}

/** History can move ahead of the automatic study poll when another planner submits a run. */
export function matchingAttempt(history:Run[],anchor:Run) {
  return history.find(row=>row.option_version_id!==anchor.option_version_id &&
    row.run_generation===anchor.run_generation && row.conditions_sha256===anchor.conditions_sha256 &&
    row.baseline_id===anchor.baseline_id && row.objective_id===anchor.objective_id && original(row) &&
    (row.status==='queued' || row.status==='running' || (row.status==='succeeded' && row.can_repeat)));
}

export function alternativePlans(options:Option[],row:Run) {
  const group=options.find(plan=>plan.id===row.option_id)?.generation_id;
  const related=(plan:Option)=>group && plan.generation_id===group?1:0;
  return options.filter(plan=>plan.status==='candidate' && plan.id!==row.option_id && plan.head.option_id===plan.id &&
    plan.head.id && plan.head.id!==row.option_version_id).sort((a,b)=>related(b)-related(a));
}

// These are absolute exercise instants and effective limits. Do not round-trip
// through a local date field, a duration, an effort conversion or current defaults.
export function matchingRequest(row:Run,version:string):RunBody {
  return {baseline_id:row.baseline_id,objective_id:row.objective_id,option_version_id:version,
    deadline_xt:row.deadline_xt,horizon_xt:row.horizon_xt,
    max_concurrent_staff:row.resources.max_concurrent_staff,max_staff_min:row.resources.max_staff_min};
}

/** Run history is newest first. Never offer a sample or a failed job as a completed projection. */
export function savedProjection(history:Run[],request:RunBody,generation:string) {
  return history.find(row=>row.run_generation===generation && row.option_version_id===request.option_version_id &&
    row.baseline_id===request.baseline_id && row.objective_id===request.objective_id && original(row) &&
    Date.parse(row.horizon_xt)===Date.parse(request.horizon_xt) &&
    Date.parse(row.deadline_xt)===Date.parse(request.deadline_xt??'') &&
    row.resources.max_concurrent_staff===request.max_concurrent_staff &&
    row.resources.max_staff_min===request.max_staff_min &&
    (row.status==='queued' || row.status==='running' || (row.status==='succeeded' && row.can_repeat)));
}
