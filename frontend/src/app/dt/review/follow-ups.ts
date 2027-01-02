import type { ActivityVariance, ReviewDecisionResponse, Run } from '../../core/openapi';
import { matchesApproval, teamTime } from './team-time';

type Suggestion={topic:string;action:string;reason:string};
type Projection=Pick<Run,'id'|'generation'|'run_generation'|'status'|'option_version_id'|'activities'|
  'resources'|'objective_name'|'deadline_xt'|'staff_min'>;

function marginText(minutes:number){
  if(Number.isInteger(minutes))return teamTime(Math.abs(minutes));
  const whole=Math.trunc(Math.abs(minutes));
  const seconds=Math.round((Math.abs(minutes)-whole)*60_000)/1000;
  const text=seconds<1?'less than a second':seconds+(seconds===1?' second':' seconds');
  return whole?teamTime(whole)+' and '+text:text;
}

/** These prompts are derived from a single report. They never create review notes or change a plan. */
export function suggestedChecks(r:ReviewDecisionResponse,run:Projection|null,incomplete:boolean){
  const checks:Suggestion[]=[];
  if(incomplete || r.execution?.state!=='completed' || !r.activities.length || r.actual_staff_min==null)return checks;
  const margin=r.remaining_min;
  if(margin!=null && Number.isFinite(margin)){
    checks.push({
      topic:'Schedule',
      reason:margin===0?'The recorded finish was exactly at the deadline.':
        'The recorded finish was '+marginText(margin)+(margin<0?' after':' before')+' the deadline.',
      action:margin<0?'Find the first activity that finished late and test a revised schedule in a separate run.':
        margin===0?'Test a short delay before reusing this schedule.':
        'Try a delay equal to the remaining time and check whether the plan still meets its deadline.'
    });
  }

  // An effort difference tells us where to check the entries, not how many people worked.
  let changed:ActivityVariance|undefined;
  for(const row of r.activities){
    if(!row.outcome_id || row.actual_staff_min==null || row.projected_staff_min==null || row.delta_staff_min==null)continue;
    if(Math.abs(row.delta_staff_min)>Math.abs(changed?.delta_staff_min??0))changed=row;
  }
  if(changed && changed.delta_staff_min!=null){
    checks.push({
      topic:'Staffing · '+changed.activity_code,
      reason:'Combined work was '+teamTime(changed.actual_staff_min)+' against '+teamTime(changed.projected_staff_min)+' planned.',
      action:changed.delta_staff_min<0?'Check the time entries and team size before reducing the staffing estimate.':
        'Ask the team lead which tasks took extra work before changing the roster.'
    });
  }else if(r.delta_staff_min===0 && r.actual_staff_min>0){
    checks.push({topic:'Staffing',reason:'Total work matched the plan. The outcome gives no headcount.',
      action:'Record team size and start times in the next exercise to check the staffing estimate.'});
  }

  // Only the matching approved projection can supply limits and the exercise objective.
  if(!run || !matchesApproval(r,run) || run.run_generation!==r.generation ||
    run.staff_min!==r.projected_staff_min || Date.parse(run.deadline_xt)!==Date.parse(r.deadline_xt))return checks;
  const limit=run.resources.max_staff_min;
  if(limit!=null && Number.isSafeInteger(limit) && limit>=0){
    const left=limit-r.actual_staff_min;
    checks.push({
      topic:'Work allocation',
      reason:left===0?'The team used the full work allowance.':left<0?
        'Combined work exceeded the limit by '+teamTime(-left)+'.':
        'Unused work allowance · '+teamTime(left)+'.',
      action:left<0?'Review the largest work entries and test a revised task split within the limit.':
        left===0?'Test a revised task split before adding work.':
        'Check the combined work needed for any extra tasks against this allowance.'
    });
  }
  if(/\b(equipment|vehicles?|machinery|maintenance|service tags?|tools?|aircraft|vessels?)\b/i.test(run.objective_name)){
    checks.push({topic:'Equipment and safety',
      reason:'The objective involves equipment. A completion time alone cannot confirm safety clearance.',
      action:'Match each asset to its maintenance record and ask the supervisor to verify the required safety checks.'});
  }else if(/\b(safety|inspection|inspect|handover)\b/i.test(run.objective_name)){
    checks.push({topic:'Safety review',reason:'The objective includes a check or handover.',
      action:'Ask the supervisor which checks were required and where the sign-off was recorded.'});
  }
  return checks;
}
