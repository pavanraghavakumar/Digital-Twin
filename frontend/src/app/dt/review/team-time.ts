import type { Activity, ReviewDecisionResponse, Run } from '../../core/openapi';

function minutesText(value:number){
  return value+(value===1?' minute':' minutes');
}

/** Work is the sum over people. It may be greater than the elapsed time. */
export function teamTime(value:unknown){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)return 'Unknown';
  const hours=Math.floor(value/60),minutes=value%60;
  return hours===0?minutesText(minutes):
    hours+(hours===1?' hour':' hours')+(minutes?' '+minutesText(minutes):'');
}

export function workChange(value:number|null){
  if(value==null)return 'No comparison available';
  if(value===0)return 'Same amount of work';
  const count=Math.abs(value);
  return count+(value<0?' fewer':' more')+(count===1?' minute':' minutes')+' of work';
}

type ApprovedRun=Pick<Run,'id'|'generation'|'option_version_id'|'status'|'activities'>;

export function matchesApproval(review:ReviewDecisionResponse,run:ApprovedRun){
  return run.status==='succeeded' && run.generation===review.generation &&
    run.id===review.decision.primary_run_id && run.option_version_id===review.decision.option_version_id;
}

// A recorded outcome supplies completion and combined effort only. Never
// borrow staffing from the plan or use gaps between receipts as durations.
export function plannedTeams(review:ReviewDecisionResponse|null|undefined,run:ApprovedRun|null|undefined){
  const result=new Map<string,string>();
  if(!review||!run||!matchesApproval(review,run))return result;
  const items=new Map<string,Activity>(run.activities.map(a=>[a.activity_code,a]));
  for(const row of review.activities){
    const item=items.get(row.activity_code);
    if(!item?.start_xt||!item.end_xt||item.status!=='completed'||!row.projected_finish_xt||
      item.staff_min!==row.projected_staff_min||Date.parse(item.end_xt)!==Date.parse(row.projected_finish_xt))continue;
    const count=item.staff,minutes=(Date.parse(item.end_xt)-Date.parse(item.start_xt))/60_000;
    if(!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(minutes)||minutes<=0||
      count*minutes!==item.staff_min)continue;
    result.set(row.activity_code,count+(count===1?' person':' people')+' for '+teamTime(minutes));
  }
  return result;
}
