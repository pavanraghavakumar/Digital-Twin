import { ObjectiveOutcomePipe } from './objective';
import { Component, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { InvalidPayload } from '../../core/identity';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { LabelPipe, XtPipe } from '../api';
import { ExerciseCalendar, wallStamp } from '../exercise-time';
import { DtOptionService, type Option } from '../options/service';
import { QueryStatusComponent, SubmitProblemComponent, View, Workspace, duration, exerciseElapsed, margin } from '../planning/state';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { DtSimulationService, existingProjection, RunSubmission, type Run } from './service';
import { readRunPage } from './paging';
import { AutoStudyComponent } from '../analysis/auto-study';
import { BusinessBridgeComponent } from '../information/business-bridge';
import { matchingPlans } from './selection';
import { alternativePlans, matchingAttempt, matchingRequest, waitingForPlan } from './projection';
import { map, of } from 'rxjs';

@Component({
  selector:'app-run-result',host:{class:'planning'},
  imports:[DatePipe,DecimalPipe,FormsModule,RouterLink,ObjectiveOutcomePipe,XtPipe,LabelPipe,EffortPipe,QueryStatusComponent,SubmitProblemComponent,BasisLabelComponent,PlaybackLauncherComponent,AutoStudyComponent,BusinessBridgeComponent],
  templateUrl:'./result.html',
  styleUrl:'./result.css',
})
export class RunResultPageComponent {
  private readonly calendar=inject(ExerciseCalendar);
  readonly ws=new Workspace();
  readonly api=inject(DtSimulationService);
  private readonly library=inject(DtOptionService);
  private params=toSignal(inject(ActivatedRoute).paramMap,{requireSync:true});
  private query=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly historyQuery=computed(()=>this.query().has('page')?{...this.ws.query,...readRunPage(this.query())}:this.ws.query);
  readonly repeatReview=computed(()=>this.query().get('repeat')==='1');
  readonly id=computed(()=>this.params().get('id')!);
  readonly result=new View(()=>this.api.run(this.id()),this.id,true);
  private readonly historyKey=computed(()=>{
    const run=this.result.value();
    return run && (run.status==='succeeded' || (this.repeatReview() && run.can_repeat))?
      JSON.stringify([run.id,this.repeatReview()]):'';
  });
  readonly alternatives=new View(()=>this.historyKey()?this.api.runs():of([] as Run[]),this.historyKey);
  readonly repeating=computed(()=>{
    const source=this.result.value();
    if(!source?.can_repeat || !source.input_sha256)return;
    return this.alternatives.value()?.find(row=>row.input_sha256===source.input_sha256 &&
      row.option_version_id===source.option_version_id && row.run_generation===source.run_generation &&
      (row.status==='queued' || row.status==='running'));
  });
  readonly replayIds=computed(()=>matchingPlans(this.alternatives.value()??[],this.result.value()??undefined)
    .slice(0,100).map(row=>row.id));
  readonly submit=new RunSubmission();
  readonly action=signal<'repeat'|'match'|null>(null);
  readonly study=viewChild(AutoStudyComponent);
  readonly waiting=computed(()=>{
    const run=this.result.value(),study=this.study();
    return run && run.id===this.id() && !this.repeatReview() && study?.canManage() &&
      waitingForPlan(run,study.progress.value(),this.ws.scope.generation)?run.id:'';
  });
  readonly plans=new View(()=>this.waiting()?this.library.list():of([] as Option[]),this.waiting,'explicit-retry');
  readonly choices=computed(()=>{
    const run=this.result.value();
    return run && this.waiting()?alternativePlans(this.plans.value()??[],run):[];
  });
  // Preserve the displayed version through refresh. If it disappears, the
  // planner must select a new version before an action can be submitted.
  readonly selected=linkedSignal<{id:string;first:string},string>({
    source:()=>({id:this.waiting(),first:this.choices()[0]?.head.id??''}),
    computation:({id,first},previous)=>previous?.source.id===id && previous.value?previous.value:first,
  });
  readonly choice=computed(()=>this.choices().find(plan=>plan.head.id===this.selected()));
  readonly existing=existingProjection(()=>{
    const run=this.result.value();
    return run && this.waiting()?matchingAttempt(this.alternatives.value()??[],run):undefined;
  });
  readonly canMatch=computed(()=>!!this.waiting() && !!this.choice() && !this.existing() && !this.submit.locked() &&
    this.result.state()==='ready' && this.alternatives.state()==='ready' &&
    this.plans.state()==='ready' && this.study()?.progress.state()==='ready');
  readonly margin=margin;
  readonly elapsed=exerciseElapsed;
  readonly duration=duration;
  instant(value:string,baseline?:string){
    if(!Number.isFinite(Date.parse(value)))return 'Unknown';
    const stamp=(input:string)=>new Date(wallStamp(Date.parse(input),this.calendar.offset())).toISOString();
    const iso=stamp(value);
    const sameDay=baseline && Number.isFinite(Date.parse(baseline)) && iso.slice(0,10)===stamp(baseline).slice(0,10);
    return iso.slice(sameDay?11:0,iso.endsWith('.000Z')?19:23).replace('T',' ');
  }
  constructor(){
    effect(()=>{
      this.id();this.repeatReview();
      this.action.set(null);
      this.submit.clear();
    });
    // Waiting studies already poll through outages. Keep the in-progress
    // shortcut in sync if a second plan was queued in another browser.
    let observed:number|undefined;
    effect(()=>{
      const seq=this.waiting()?this.study()?.progress.value()?.seq:undefined;
      if(seq!=null && observed!=null && seq!==observed)
        untracked(()=>this.alternatives.refresh());
      observed=seq;
    });
    // A worker transition may land during a stream outage. Poll only unfinished runs.
    effect(cleanup=>{
      const status=this.result.value()?.status;
      if(status!=='queued' && status!=='running')return;
      const timer=setInterval(()=>{if(!this.result.busy())this.result.refresh();},2500);
      cleanup(()=>clearInterval(timer));
    });
  }
  match(){
    const plan=this.choice(),run=this.result.value();
    if(!plan || !run || !this.canMatch() || !this.ws.can('dt.run.execute') || !this.ws.can('dt.option.edit'))return;
    const request=matchingRequest(run,plan.head.id);
    this.action.set('match');
    this.submit.start(JSON.stringify(request),()=>this.api.queue(request).pipe(map(next=>{
      if(!next.id || next.id===run.id || next.run_generation!==run.run_generation ||
        next.option_id!==plan.id || next.option_version_id!==plan.head.id ||
        next.baseline_id!==run.baseline_id || next.objective_id!==run.objective_id ||
        next.conditions_sha256!==run.conditions_sha256)throw new InvalidPayload();
      return next;
    })),next=>{if(this.id()===run.id)this.ws.go(['runs',next.id]);});
  }
  repeat(run:Run){
    const current=this.result.value();
    if(!this.repeatReview() || !current?.can_repeat || !this.ws.can('dt.run.execute') || this.submit.locked() ||
      this.repeating() || this.alternatives.state()!=='ready' || this.result.state()!=='ready' ||
      run.run_generation!==this.ws.scope.generation || run.id!==this.id() ||
      run.id!==current.id || run.input_sha256!==current.input_sha256)return;
    this.action.set('repeat');
    this.submit.start('repeat/'+run.id,()=>this.api.repeat(run.id),result=>{
      if(this.id()===run.id)this.ws.go(['runs',result.id]);
    });
  }
}
