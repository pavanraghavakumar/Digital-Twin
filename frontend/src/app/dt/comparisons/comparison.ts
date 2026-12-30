import { ExerciseArenaComponent } from '../run-playback/exercise-arena';
import { ObjectiveOutcomePipe } from '../runs/objective';
import { Component, ElementRef, computed, inject, viewChild } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { LabelPipe, XtPipe } from '../api';
import { DecisionFormComponent } from '../decisions/form';
import { DtDecisionService } from '../decisions/service';
import { QueryStatusComponent, View, Workspace, duration, effortChange, exerciseElapsed, margin, timeChange } from '../planning/state';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { DtSimulationService } from '../runs/service';
import { DtComparisonService, Member } from './service';
import { DeadlineAxisComponent } from './deadline-axis';
import { axisEnd, axisOffset } from './timeline';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { AutoStudyComponent } from '../analysis/auto-study';

export function tradeoff(rows:Member[]){
  const comparable=rows.filter(r=>r.matched && r.status==='succeeded' && r.finish_xt && r.staff_min!=null);
  const ranked=comparable.sort((a,b)=>Date.parse(a.finish_xt!)-Date.parse(b.finish_xt!) || a.staff_min!-b.staff_min!);
  const first=ranked[0];
  const second=first && ranked.find(r=>r.finish_xt!==first.finish_xt && r.staff_min!<first.staff_min!);
  if(!first || !second)return '';
  return first.plan_name+' saves '+duration(first.finish_xt!,second.finish_xt!)+' minutes for '+
    (first.staff_min!-second.staff_min!)+' extra staff-minutes compared with '+second.plan_name+'.';
}

@Component({
  selector:'app-comparison',host:{class:'planning'},
  imports:[ExerciseArenaComponent,RouterLink,JsonPipe,ObjectiveOutcomePipe,XtPipe,LabelPipe,EffortPipe,QueryStatusComponent,BasisLabelComponent,PlaybackLauncherComponent,DecisionFormComponent,DeadlineAxisComponent,PlanTotalsComponent,AutoStudyComponent],
  templateUrl:'./comparison.html',styleUrl:'./comparison.css',
})
export class ComparisonPageComponent {
  private choice=viewChild('choice',{read:ElementRef<HTMLElement>});
  goToChoice(){
    const form=this.choice()?.nativeElement;
    form?.scrollIntoView({block:'start',behavior:'instant'});
    form?.focus({preventScroll:true});
  }
  readonly ws=new Workspace();
  private params=toSignal(inject(ActivatedRoute).paramMap,{requireSync:true});
  readonly id=computed(()=>this.params().get('id')!);
  private service=inject(DtComparisonService);
  private simulation=inject(DtSimulationService);
  private decisions=inject(DtDecisionService);
  readonly data=new View(()=>forkJoin({comparison:this.service.get(this.id()),runs:this.simulation.runs(),
    decisions:this.decisions.list(),baselines:this.simulation.baselines()}),this.id,'explicit-retry');
  readonly rows=computed(()=>this.data.value()?.comparison.runs??[]);
  readonly totals=computed<PlanTotal[]>(()=>{
    const rows=this.rows();
    const matched=rows.filter(row=>row.matched).length;
    return [
      {label:'Saved projections',count:rows.length,icon:'layers'},
      {label:'Matched conditions',count:matched,icon:'checkCircle',tone:'green'},
      {label:'Different conditions',count:rows.length-matched,icon:'alertCircle',tone:'amber'},
      {label:'Ranked runs',count:rows.filter(row=>row.rank!=null).length,icon:'sort',tone:'violet'},
    ];
  });
  readonly replayIds=computed(()=>this.rows().filter(r=>r.status==='succeeded').map(r=>r.run_id));
  readonly studyIds=computed(()=>this.rows().filter(r=>r.matched && r.status==='succeeded').map(r=>r.run_id));
  readonly head=computed(()=>this.data.value()?.decisions.find(d=>d.current)??null);
  readonly headline=computed(()=>tradeoff(this.rows()));
  readonly start=computed(()=>Math.min(...this.rows().map(r=>Date.parse(
    this.run(r.run_id)?.baseline_xt??this.baseline(r.baseline_id)?.baseline_xt??r.deadline_xt))));
  readonly end=computed(()=>axisEnd(...this.rows().flatMap(r=>[r.horizon_xt,r.deadline_xt,r.finish_xt])));
  readonly time=timeChange;
  readonly effort=effortChange;
  readonly margin=margin;
  readonly elapsed=exerciseElapsed;
  run(id:string){return this.data.value()?.runs.find(run=>run.id===id);}
  baseline(id:string){return this.data.value()?.baselines.find(row=>row.id===id);}
  offset(time:string){
    return axisOffset(this.start(),this.end(),time);
  }
}
