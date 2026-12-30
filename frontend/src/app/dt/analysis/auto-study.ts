import { DecimalPipe, NgTemplateOutlet, PercentPipe } from '@angular/common';
import { Component, TemplateRef, computed, contentChild, effect, inject, input, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { auditTime, map, of, skip } from 'rxjs';
import type { Alternative, GetAutomaticStudyResponse, GetBatchAnalysisResponse, GetRecommendationResponse } from '../../core/openapi';
import { InvalidPayload } from '../../core/identity';
import { DtStreamService } from '../../core/stream';
import { IconComponent } from '../../shared/icon';
import { LabelPipe, part } from '../api';
import { Action, exact, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';
import { SampleReplayComponent } from './sample-replay';
import { describeSuggestion } from './suggestion';

type Progress=GetAutomaticStudyResponse;
type Ordered=Pick<Alternative,'total'|'evaluated'|'met'|'effort_staff_min'>;

function checkedProgress(ref:string,selected:readonly string[],key?:string){
  return map((value:Progress)=>{
    if(value.run_id!==ref || (key && value.study_key!==key) || (value.study_key && selected.length &&
      (value.run_ids.length!==selected.length || !selected.every(id=>value.run_ids.includes(id)))))throw new InvalidPayload();
    return value;
  });
}

/** Compare like-for-like only. A partial sample must never outrank fully evaluated plans. */
export function rankStudies<T extends Ordered>(rows:readonly T[]) {
  const complete=rows.length>1 && rows.every(v=>v.total>0 && v.total===rows[0]?.total && v.total===v.evaluated);
  const compare=(a:T,b:T)=>b.met-a.met ||
    (a.effort_staff_min.median??Infinity)-(b.effort_staff_min.median??Infinity);
  const sorted=complete?[...rows].sort(compare):rows;
  return sorted.map(plan=>({plan,rank:complete?1+sorted.findIndex(other=>!compare(plan,other)):null}));
}

@Component({
  selector:'app-auto-study',
  imports:[DecimalPipe,NgTemplateOutlet,PercentPipe,IconComponent,LabelPipe,RouterLink,QueryStatusComponent,SubmitProblemComponent,SampleReplayComponent],
  templateUrl:'./auto-study.html',
  styleUrl:'./auto-study.css',
})
export class AutoStudyComponent {
  readonly runId=input.required<string>();
  readonly runIds=input<readonly string[]>([]);
  readonly autoStart=input(false);
  readonly offerComparison=input(false);
  readonly matchingPlan=contentChild(TemplateRef);
  readonly ws=new Workspace();
  readonly submit=new Action();
  private readonly stream=inject(DtStreamService,{optional:true});
  private readonly attempted=new Set<string>();
  private readonly identity=computed(()=>JSON.stringify([this.runId(),[...this.runIds()].sort()]));
  private readonly path=computed(()=>'/runs/'+part(this.runId())+'/automatic-study');
  readonly canManage=computed(()=>this.ws.can('dt.run.execute') && this.ws.can('dt.option.edit'));
  readonly progress=new View(()=>{
    const ref=this.runId(),selected=this.runIds();
    return this.ws.api.get<Progress>(this.path(),selected.length?{members:selected.join(',')}:{}).pipe(checkedProgress(ref,selected));
  },this.identity);
  readonly canSubmit=computed(()=>this.canManage() && !this.submit.busy() && this.progress.state()==='ready');
  readonly waitingForPlan=computed(()=>{
    const p=this.progress.value();
    return p?.state==='waiting' && !this.runIds().length && p.run_id===this.runId() &&
      p.run_ids.length===1 && p.run_ids[0]===p.run_id;
  });
  // Carry the exact saved runs into the comparison, even if newer plans arrive.
  readonly comparisonQuery=computed(()=>{
    const p=this.progress.value();
    if(!this.offerComparison() || this.runIds().length || !this.ws.can('dt.run.execute') ||
       !p?.study_key || p.run_id!==this.runId() || p.run_ids.length<2 || !p.run_ids.includes(p.run_id))return null;
    return {...this.ws.query,run:p.run_id,match:'plans',peers:p.run_ids.filter(id=>id!==p.run_id).join(',')};
  });
  private readonly batchId=computed(()=>{
    const p=this.progress.value();
    return p?.batch_id && !p.pending && p.evaluated?p.batch_id:'';
  });
  // Another session can retry a failed cell and finish it between two polls.
  // Re-read that batch even if we never saw the intermediate pending state.
  private readonly evidenceKey=computed(()=>{
    const p=this.progress.value();
    return this.batchId()?JSON.stringify([this.batchId(),p?.evaluated,p?.failed,p?.cancelled]):'';
  });
  private readonly adviceId=computed(()=>this.progress.value()?.recommendation_id??'');
  readonly analysis=new View(()=>this.batchId()?
    this.ws.api.get<GetBatchAnalysisResponse>('/batches/'+part(this.batchId())+'/analysis')
      .pipe(exact<GetBatchAnalysisResponse>(this.batchId())):of(null),this.evidenceKey);
  readonly advice=new View(()=>this.adviceId()?
    this.ws.api.get<GetRecommendationResponse>('/recommendations/'+part(this.adviceId()))
      .pipe(exact<GetRecommendationResponse>(this.adviceId())):of(null),this.adviceId);
  readonly report=computed(()=>{
    const p=this.progress.value(),report=this.analysis.value();
    return report && report.id===this.batchId() && report.case_set_id===p?.case_set_id &&
      report.evaluated===p?.evaluated && report.failed===p?.failed && report.cancelled===p?.cancelled?report:null;
  });
  readonly model=computed(()=>{
    const p=this.progress.value(),model=this.advice.value();
    return model && model.id===this.adviceId() && model.case_set_id===p?.case_set_id?model:null;
  });
  readonly suggestion=computed(()=>{
    const r=this.model();
    return r?describeSuggestion(r.recommended_option_version_id,r.candidates):null;
  });
  readonly sharedLimit=computed(()=>{
    const plans=this.model()?.candidates ?? [];
    return plans[0]?.limitations.find(reason=>plans.every(plan=>plan.limitations.includes(reason)));
  });
  readonly outlook=computed(()=>{
    const report=this.report(),candidates=this.model()?.candidates;
    const first=candidates?.[0]?.outlook;
    if(!report || !first || !candidates || report.total!==report.evaluated ||
       candidates.length!==report.alternatives.length || first.seed!==report.case_set.seed ||
       first.generator_version!==report.case_set.generator_version)return null;
    const values=new Map(candidates.map(c=>[c.option_version_id,c.outlook]));
    return report.alternatives.every(plan=>{
      const item=values.get(plan.option_version_id);
      return item?.sample_sha256===first.sample_sha256 && item.attainment.evaluated===first.attainment.evaluated;
    })?{first,values}:null;
  });
  readonly rankings=computed(()=>rankStudies((this.report()?.alternatives??[]).map(plan=>{
    const estimate=this.outlook()?.values.get(plan.option_version_id);
    if(!estimate)return plan;
    const attainment=estimate.attainment;
    return {...plan,attainment,total:attainment.evaluated,met:attainment.met,evaluated:attainment.evaluated,
      effort_staff_min:{...plan.effort_staff_min,median:estimate.median_effort}};
  })).map(row=>({
    ...row,prediction:this.model()?.candidates.find(v=>v.option_version_id===row.plan.option_version_id),
  })));

  constructor(){
    effect(()=>{
      this.identity();
      this.submit.problem.set(null);
    });
    if(this.stream){
      toObservable(this.stream.changed).pipe(skip(1),auditTime(1000),takeUntilDestroyed()).subscribe(()=>{
        const p=this.progress.value();
        if(p && p.state!=='running' && p.state!=='unsupported' && !this.progress.busy() && !this.submit.busy())
          this.progress.refresh();
      });
    }
    effect(cleanup=>{
      const p=this.progress.value();
      // One periodic read also recovers missed events when the network reconnects.
      if(p?.state!=='running' && p?.state!=='waiting')return;
      const timer=setInterval(()=>{
        if(!this.progress.busy() && !this.submit.busy())this.progress.refresh();
      },p.state==='running'?1500:8000);
      cleanup(()=>clearInterval(timer));
    });
    effect(()=>{
      const p=this.progress.value();
      // Existing API clients may have saved a comparison before automatic analysis
      // was introduced. Only an authorised planner viewing that exact set may start it.
      if(this.autoStart() && this.runIds().length>=2 && p?.study_key && p.state==='ready' &&
        this.canSubmit() && !this.attempted.has(p.study_key)){
        this.attempted.add(p.study_key);
        untracked(()=>this.start(p));
      }
    });
  }

  start(p:Progress,action:'start'|'retry_advice'='start'){
    if(!this.canSubmit() || !p.study_key || this.progress.value()!==p || p.run_id!==this.runId() ||
       (action==='start'?p.state!=='ready':p.advice_status!=='failed'))return;
    const identity=this.identity();
    const refresh=(saved?:Progress)=>{
      if(identity!==this.identity()){this.submit.problem.set(null);return;}
      // Keep the accepted status visible while the follow-up read checks for newer results.
      if(saved)this.progress.load(of(saved));
      this.progress.refresh();
    };
    this.submit.run(this.ws.api.post<Progress>(this.path(),{
      action,study_key:p.study_key,run_ids:p.run_ids,
    }).pipe(checkedProgress(p.run_id,p.run_ids,p.study_key)),refresh,()=>refresh());
  }
}
