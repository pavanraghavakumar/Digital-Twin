import { LiveTime } from '../../shared/live-time';
import { StepControls } from '../../shared/step-controls';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { map, of } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { AdversaryCatalogue, AdversaryInput, AdversaryResult, AdversaryRun, AdversaryStatus } from '../../core/openapi';
import { LabelPipe, part, XtPipe } from '../api';
import { Action, collect, exact, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { actionNames, checkedHistoricalReview, checkedModel, checkedStatus, checkedTrace } from './checks';

const runs='/adversary/runs';
const path=(id:string)=>runs+'/'+part(id);
const positive=(min:number,max:number)=>[Validators.required,Validators.min(min),Validators.max(max),Validators.pattern(/^\d+$/)];

@Component({
  selector:'app-adversary',host:{class:'planning'},
  imports:[LiveTime, StepControls,ReactiveFormsModule, RouterLink, LabelPipe, XtPipe, QueryStatusComponent, SubmitProblemComponent, PlanTotalsComponent, DatePipe, DecimalPipe, PercentPipe],
  templateUrl:'./adversary.html',styleUrl:'./adversary.css'
})
export class AdversaryPageComponent {
  readonly ws=new Workspace();
  private readonly api=this.ws.api;
  private readonly baselines=inject(DtSimulationService);
  private readonly fb=inject(FormBuilder).nonNullable;
  readonly action=new Action();
  readonly controls=this.fb.group({
    baseline_id:['',Validators.required],waiting:[5,positive(0,1000)],
    arrivals_per_minute:[1,positive(0,100)],duration_min:[8,positive(1,60)]
  });
  readonly names=actionNames;

  // Keep the signed package intact. Other rights statements are shown verbatim.
  usageRights(statement:string) {
    return statement==='Local synthetic demonstration. Independent rights review pending.'
      ? 'Local synthetic preview only. Independent rights review pending.' : statement;
  }
  readonly selected=signal('');
  readonly cancelling=signal('');
  readonly replaying=signal(false);
  readonly minute=signal(0);
  readonly canPlan=computed(()=>this.ws.can('dt.run.execute'));
  readonly catalogue=new View(()=>this.api.get<AdversaryCatalogue>('/adversary/model').pipe(
    map(data=>({...data,model:data.model?checkedModel(data.model):null}))));
  private readonly reviewClock=signal(0);
  readonly historicalReview=computed(()=>{
    this.reviewClock();
    const info=this.catalogue.value();
    if(this.catalogue.state()!=='ready'||!info?.model)return null;
    return checkedHistoricalReview(info.historical_review,info.model);
  });
  readonly library=new View(()=>this.baselines.baselines());
  readonly history=new View(()=>collect<AdversaryStatus>(this.api,runs).pipe(map(items=>items.map(checkedStatus))),()=>'',true);
  readonly totals=computed<PlanTotal[]>(()=>{
    const rows=this.history.value();
    if(!rows?.length)return [];
    const completed=rows.filter(r=>r.status==='succeeded').length;
    const pending=rows.filter(r=>r.status==='running'||r.status==='queued').length;
    return [
      {label:'Saved simulations',count:rows.length,icon:'flask'},
      {label:'Completed',count:completed,icon:'checkCircle',tone:'green'},
      {label:'Queued or running',count:pending,icon:'clock',tone:'violet'},
      {label:'Failed or cancelled',count:rows.length-completed-pending,icon:'alertCircle',tone:'amber'},
    ];
  });
  readonly current=new View(()=>{
    const id=this.selected();
    return id?this.api.get<AdversaryRun>(path(id)).pipe(exact<AdversaryRun>(id),map(checkedStatus)):of(null);
  },this.selected);
  readonly row=computed(()=>{
    const current=this.current.value();
    return current?.id===this.selected()&&!this.current.problem()?current:null;
  });
  private readonly evidenceKey=computed(()=>{
    const row=this.row();
    return row?.status==='succeeded'?row.id+'/'+(this.replaying()?'replay':'result'):'';
  });
  readonly result=new View(()=>{
    const key=this.evidenceKey(),row=this.row();
    return key&&row?this.api.get<AdversaryResult>(path(row.id)+(this.replaying()?'/replay':'/result'))
      .pipe(map(data=>checkedTrace(data,row))):of(null);
  },this.evidenceKey);
  readonly trace=computed(()=>{
    const trace=this.result.value();
    return trace?.id===this.row()?.id&&this.result.state()==='ready'?trace:null;
  });
  readonly frame=computed(()=>this.trace()?.trace[this.minute()]);
  constructor(){
    // Stop displaying expired evidence even when this tab is left open.
    effect(cleanup=>{
      const summary=this.historicalReview()?.summary;
      if(!summary)return;
      const remaining=Date.parse(summary.expires_at)-Date.now()+1;
      const timer=window.setTimeout(()=>this.reviewClock.update(n=>n+1),Math.min(2_147_483_647,Math.max(0,remaining)));
      cleanup(()=>clearTimeout(timer));
    });
    // History is newest first. Open a verified, read-only replay without starting another job.
    // Polling must never replace the operator's selection or reset an active replay.
    effect(()=>{
      if(this.selected() || this.history.state()!=='ready')return;
      const saved=this.history.value()?.find(row=>row.status==='succeeded');
      if(saved)untracked(()=>this.open(saved.id));
    });
    effect(onCleanup=>{
      const row=this.row();
      if(!row||!['queued','running'].includes(row.status))return;
      const poll=window.setTimeout(()=>this.current.refresh(),900);
      onCleanup(()=>clearTimeout(poll));
    });
    effect(()=>{
      const row=this.row();
      if(row&&['succeeded','failed','cancelled'].includes(row.status))untracked(()=>this.history.refresh());
    });
  }
  refresh(){
    this.catalogue.refresh();this.library.refresh();this.history.refresh();
    if(this.selected())this.current.refresh();
    if(this.evidenceKey())this.result.refresh();
  }
  private queued(row:AdversaryRun){
    this.history.refresh();this.open(row.id,false);
  }
  submit(){
    const model=this.catalogue.value()?.model;
    this.controls.markAllAsTouched();
    if(!model||!this.canPlan()||this.controls.invalid||this.catalogue.state()!=='ready'||this.library.state()!=='ready')return;
    const {baseline_id,...config}=this.controls.getRawValue();
    if(!this.library.value()?.some(b=>b.id===baseline_id))return;
    const data:AdversaryInput={baseline_id,model_version:model.model_version,model_sha256:model.model_sha256,config};
    this.action.run(this.api.post<AdversaryRun>(runs,data).pipe(map(checkedStatus)),row=>this.queued(row));
  }
  open(id:string,replay=true){
    if(id===this.selected()){
      this.current.refresh();
      if(this.replaying()===replay&&this.evidenceKey())this.result.refresh();
    }
    this.replaying.set(replay);this.selected.set(id);this.minute.set(0);
  }
  cancel(row:AdversaryRun){
    if(!this.canPlan() || this.action.busy() || this.current.state()!=='ready' || this.row()!==row ||
       (row.status!=='queued' && row.status!=='running'))return;
    this.cancelling.set(row.id);
    const request=this.api.post<AdversaryRun>(path(row.id)+'/cancel',{version:row.version},row.version)
      .pipe(exact<AdversaryRun>(row.id),map(saved=>{
        if(saved.status!=='cancelled' || saved.version<=row.version)throw new InvalidPayload();
        return checkedStatus(saved);
      }));
    this.action.run(request,saved=>{
      this.cancelling.set('');
      // A terminal response supersedes any outstanding poll for this run.
      if(this.selected()===row.id)this.current.load(of(saved));
      else this.history.refresh();
    },()=>{
      this.cancelling.set('');
      if(this.selected()===row.id)this.current.refresh();
    });
  }
  repeat(row:AdversaryRun){
    if(!this.canPlan()||this.row()?.id!==row.id)return;
    this.action.run(this.api.post<AdversaryRun>(path(row.id)+'/repeat',{}),next=>this.queued(next));
  }
  move(to:number){
    if(Number.isInteger(to)&&to>=0&&to<(this.trace()?.trace.length??0))this.minute.set(to);
  }
}
