import { duration } from '../planning/state';
import type { Run } from '../runs/service';
import type { Step } from './service';

interface Slot {code:string; staff:number; start:number; end:number}

// Show dependencies only until the simulator has resolved availability, start
// constraints and contention. In particular, parallel activities don't add up.
export function sequence(plan:readonly Step[]){
  const steps=new Map(plan.map(step=>[step.code,step]));
  if(!plan.length || steps.size!==plan.length)return null;
  const waiting=new Map<string,number>(),next=new Map<string,string[]>(),starts=new Map<string,number>();
  const ready:string[]=[],slots:Slot[]=[];
  for(const step of plan){
    waiting.set(step.code,step.predecessors.length);
    if(!step.predecessors.length)ready.push(step.code);
    for(const code of step.predecessors){
      if(!next.has(code))next.set(code,[]);
      next.get(code)!.push(step.code);
    }
  }
  for(const code of ready){
    const step=steps.get(code)!;
    if(step.duration_min==null || !Number.isFinite(step.duration_min) || step.duration_min<=0)return null;
    const start=starts.get(code)??0,end=start+step.duration_min;
    slots.push({code,staff:step.staff,start,end});
    for(const child of next.get(code)??[]){
      starts.set(child,Math.max(starts.get(child)??0,end));
      const left=waiting.get(child)!-1;
      waiting.set(child,left);
      if(!left)ready.push(child);
    }
  }
  if(slots.length!==plan.length)return null;
  return chart(slots,Math.max(...slots.map(row=>row.end)));
}

// A partial result must never look like a finished schedule.
export function simulationChart(plan:readonly Step[],run:Run){
  if(run.status!=='succeeded' || !run.completion_xt || !plan.length || plan.length!==run.activities?.length)return null;
  const total=duration(run.baseline_xt,run.completion_xt);
  if(!Number.isFinite(total) || total<=0)return null;
  const activities=new Map(run.activities.map(row=>[row.activity_code,row]));
  const slots:Slot[]=[];
  for(const {code} of plan){
    const row=activities.get(code);
    if(row?.status!=='completed' || !row.start_xt || !row.end_xt)return null;
    const start=duration(run.baseline_xt,row.start_xt),end=duration(run.baseline_xt,row.end_xt);
    if(!(start>=0 && end>start && end<=total))return null;
    slots.push({code,start,end,staff:row.staff});
  }
  return chart(slots,total);
}

function chart(slots:Slot[],total:number){
  return {total,rows:slots.sort((a,b)=>a.start-b.start).map(row=>({
    ...row,left:100*row.start/total,width:100*(row.end-row.start)/total,
    minutes:Math.round((row.end-row.start)*1000)/1000,
  }))};
}
