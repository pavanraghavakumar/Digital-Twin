import type { Activity, Run } from '../runs/service';
import { PlayerClock } from '../geography/playback';

export type ReplayCursor={at:number;rate:number};
export function injectedAt(run:Run){
  const stamp=run.conditions?.['injection_xt'];
  return run.conditions?.['injection_id'] && typeof stamp==='string'?stamp:null;
}
export function replayClock(runs:Run[],resume?:ReplayCursor) {
  const start=Math.min(...runs.map(r=>Date.parse(r.baseline_xt)));
  const end=Math.max(...runs.map(r=>Date.parse(r.horizon_xt)));
  const times=runs.flatMap(r=>[r.baseline_xt,r.horizon_xt,r.deadline_xt,r.completion_xt,injectedAt(r),
    ...r.activities.flatMap(a=>[a.planned_start_xt,a.start_xt,a.end_xt])]);
  const events=times.flatMap(t=>t?[(Date.parse(t)-start)/60_000]:[]);
  const clock=new PlayerClock('run',runs.map(r=>r.id).join('/'),(end-start)/60_000,events);
  if(resume){
    clock.seek((resume.at-start)/60_000);
    clock.speed(resume.rate);
  }
  return {start,clock};
}
export function project(activity:Activity,at:number,horizon:number,baseline=-Infinity) {
  const start=activity.start_xt?Date.parse(activity.start_xt):null;
  const end=activity.end_xt?Date.parse(activity.end_xt):null;
  const planned=activity.planned_start_xt?Date.parse(activity.planned_start_xt):null;
  const actualEnd=activity.status==='completed' && start!==null && end!==null &&
    start>=baseline && end>=start && end<=horizon ? end:null;
  const finished=actualEnd!==null && at>=actualEnd;
  const started=activity.status!=='not_started' && start!==null && start>=baseline && start<horizon && at>=start;
  const delayed=at>=baseline && !started && !!activity.delay_cause && (planned===null || at>=planned);
  const state=finished?'Complete':at>=horizon?(started?'Incomplete at horizon':'Never started'):
    started?'In progress':delayed?'Delayed':'Waiting';
  const plannedEnd=activity.planned_end_xt?Date.parse(activity.planned_end_xt):null;
  const interval=start!==null && actualEnd!==null?actualEnd-start:
    activity.status==='incomplete' && planned!==null && plannedEnd!==null ? plannedEnd-planned:0;
  const elapsed=start===null?0:Math.max(0,Math.min(at,horizon,end??horizon)-start);
  // A delay can carry work past its planned duration without a recorded finish.
  // Only a verified completion can place the model at its destination.
  const progress=finished?1:started && interval>0?
    Math.min(actualEnd===null?.99:1,elapsed/interval):0;
  const percent=finished?100:started && interval>0?Math.min(99,Math.floor(100*elapsed/interval)):0;
  return {activity,state,started,finished,progress,percent,remaining:started&&!finished&&actualEnd!==null?Math.ceil((actualEnd-at)/60_000):null};
}
export type Projection=ReturnType<typeof project>;

export function rowsAt(run:Run,at:number){
  const baseline=Date.parse(run.baseline_xt),horizon=Date.parse(run.horizon_xt);
  return run.activities.map(a=>project(a,at,horizon,baseline));
}

export function activityStats(rows:readonly Projection[]){
  let working=0,assigned=0,complete=0,delayed=0;
  for(const row of rows){
    if(row.finished)complete++;
    if(row.state==='In progress'){working++;assigned+=row.activity.staff;}
    if(row.state==='Delayed')delayed++;
  }
  return {working,assigned,complete,delayed,total:rows.length};
}

/** Only saved milestones within the selected projection can become log entries. */
export function projectedEvents(run:Run){
  const baseline=Date.parse(run.baseline_xt),horizon=Date.parse(run.horizon_xt);
  const events:{at:number;text:string;code?:string}[]=[];
  const add=(stamp:string|null,text:string,code?:string)=>{
    const at=stamp?Date.parse(stamp):NaN;
    if(at>=baseline && at<=horizon)events.push({at,text,code});
  };
  add(run.baseline_xt,'Projection starts');
  add(injectedAt(run),'Prepared event');
  for(const a of run.activities){
    const row=project(a,horizon,horizon,baseline);
    if(a.planned_start_xt && (!row.started || a.planned_start_xt!==a.start_xt)){
      add(a.planned_start_xt,a.delay_cause?'Delayed · '+a.delay_cause:'Planned start',a.activity_code);
    }
    if(row.started)add(a.start_xt,'Started',a.activity_code);
    if(row.finished)add(a.end_xt,'Completed',a.activity_code);
  }
  add(run.completion_xt,'Plan finished');
  add(run.deadline_xt,'Objective deadline');
  add(run.horizon_xt,'Projection horizon');
  return events.sort((a,b)=>a.at-b.at);
}
