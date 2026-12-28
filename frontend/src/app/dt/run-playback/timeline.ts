import { Component, computed, input, output } from '@angular/core';
import { XtPipe } from '../api';
import type { Run } from '../runs/service';
import { project, projectedEvents, type Projection } from './projection';

export function timelineBars(run:Run,start:number,end:number){
  const baseline=Date.parse(run.baseline_xt),horizon=Date.parse(run.horizon_xt);
  const scale=100/Math.max(1,end-start);
  return run.activities.map(a=>{
    const row=project(a,horizon,horizon,baseline);
    if(!row.started || !a.start_xt)return null;
    const from=Date.parse(a.start_xt);
    const to=row.finished?Date.parse(a.end_xt!):horizon;
    return {from,left:(from-start)*scale,width:Math.max(0,to-from)*scale,partial:!row.finished};
  });
}

@Component({
  selector:'app-replay-timeline',
  imports:[XtPipe],
  templateUrl:'./timeline.html',styleUrl:'./timeline.css',
})
export class ReplayTimelineComponent {
  readonly run=input.required<Run>();
  readonly rows=input.required<Projection[]>();
  readonly now=input.required<number>();
  readonly start=input.required<number>();
  readonly end=input.required<number>();
  readonly jump=output<{at:number;code?:string}>();
  readonly bars=computed(()=>timelineBars(this.run(),this.start(),this.end()));
  readonly cursor=computed(()=>100*(this.now()-this.start())/Math.max(1,this.end()-this.start()));
  readonly events=computed(()=>projectedEvents(this.run()));
  private readonly boundary=computed(()=>{
    const events=this.events(),now=this.now(),index=events.findIndex(e=>e.at>now);
    return index<0?events.length:index;
  });
  readonly latest=computed(()=>this.events()[this.boundary()-1]?.at);
  readonly next=computed(()=>this.events()[this.boundary()]);
}
