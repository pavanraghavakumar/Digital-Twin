import type { ExerciseStatus, ReviewDecisionResponse, TrainingObservation } from '../../core/openapi';

// Only these three 1.1.0 packages use manual completion records.
const labels:Record<string,Record<string,string>>={
  'EX-YARD-01':{
    INSPECT:'Inspect the depot training hall',SERVICE:'Review maintenance bay service logs',
    HANDOVER:'Sign the depot readiness register',
  },
  'EX-AIR-01':{CHECK:'Airbase reporting check'},
  'EX-LANTERN-01':{INTRO:'Joint readiness briefing',LUMA:'Luma support muster',VALE:'Vale support muster'},
};

export function manualPackage(status:ExerciseStatus){
  return status.package_version==='1.1.0' && Object.hasOwn(labels,status.code);
}

export interface ObservationWindow {
  exercise:string; generation:string; execution:string; attempt:number;
  decision:string; run:string; plan:string; from:string; through:string;
  activities:{code:string;label:string}[];
}

export function observationWindow(status:ExerciseStatus,review:ReviewDecisionResponse):ObservationWindow|null{
  const decision=review.decision,attempt=review.execution;
  if(!manualPackage(status) || status.status!=='open' || !decision.current || !attempt ||
    status.generation!==review.generation || status.feed.generation!==status.generation ||
    status.clock_state!=='paused' || status.feed.state!=='paused' || status.feed.pending_id ||
    attempt.state!=='active' || attempt.decision_id!==decision.id || attempt.run_id!==decision.primary_run_id ||
    attempt.option_version_id!==decision.option_version_id || attempt.finished_xt || review.actual_finish_xt ||
    !(Date.parse(attempt.started_xt)<=Date.parse(status.clock_xt)))return null;
  const names=labels[status.code]!;
  const codes=review.activities.map(a=>a.activity_code);
  if(!codes.length || new Set(codes).size!==codes.length || codes.some(code=>!Object.hasOwn(names,code)) ||
    review.activities.some(a=>a.outcome_id || a.actual_finish_xt || a.actual_staff_min!=null))return null;
  return {
    exercise:status.id,generation:status.generation,execution:attempt.id,attempt:attempt.attempt_no,
    decision:decision.id,run:attempt.run_id,plan:decision.plan_name,
    from:attempt.started_xt,through:status.clock_xt,activities:codes.map(code=>({code,label:names[code]!})),
  };
}

export function exerciseTime(iso:string){
  return new Date(iso).toISOString().replace(/(?:\.000)?Z$/,'');
}

/** Native datetime-local inputs represent the exercise clock in UTC, regardless of browser time zone. */
function completion(value:string){
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(value))return null;
  const stamp=Date.parse(value+'Z');
  if(!Number.isFinite(stamp))return null;
  const iso=new Date(stamp).toISOString();
  // Date.parse rolls invalid dates such as 30 February into the following month.
  return iso.startsWith(value) ? iso : null;
}

export type ObservationFields={completed:string;staff:string;note:string};
export function emptyEntry():ObservationFields{return {completed:'',staff:'',note:''};}

export function checkEntry(window:ObservationWindow,code:string,row:ObservationFields){
  const time=completion(row.completed),staff=Number(row.staff),note=row.note.trim();
  const errors={
    completed:!time || Date.parse(time)<Date.parse(window.from) || Date.parse(time)>Date.parse(window.through)
      ? 'Use a completion time within the displayed exercise interval.' : '',
    staff:!/^\d+$/.test(row.staff) || !Number.isSafeInteger(staff) || staff<1 || staff>1_000_000
      ? 'Enter a whole number from 1 to 1,000,000.' : '',
    note:!note || note.length>500 || note.includes('\0') ? 'Describe the observation in 1 to 500 plain text characters.' : '',
  };
  const observation:TrainingObservation|null=time && !Object.values(errors).some(Boolean)
    ? {activity_code:code,completed_xt:time,staff_min:staff,summary:note} : null;
  return {errors,observation};
}
