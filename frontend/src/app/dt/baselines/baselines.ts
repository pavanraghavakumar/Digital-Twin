import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { BasisLabelComponent } from '../../shared/primitives';
import { BaselineDialogComponent, type CaptureContext } from './capture';
import { BusinessBridgeComponent } from '../information/business-bridge';
import { LabelPipe, XtPipe } from '../api';
import { OriginalReportDialogComponent } from '../fusion/report';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import type { BaselineDetail } from '../../core/openapi';

@Component({
  selector:'app-baselines',host:{class:'planning'},
  imports:[DatePipe,RouterLink,XtPipe,LabelPipe,QueryStatusComponent,BasisLabelComponent,PlanTotalsComponent,
    BusinessBridgeComponent,SubmitProblemComponent],
  templateUrl:'./baselines.html',
})
export class BaselineListPageComponent {
  readonly ws=new Workspace();
  private readonly api=inject(DtSimulationService);
  private readonly params=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly selected=computed(()=>this.params().get('baseline') ?? '');
  readonly rows=new View(()=>this.api.baselines(),()=>'',true);
  readonly totals=computed<PlanTotal[]>(()=>{
    const rows=this.rows.value() ?? [];
    const flagged=rows.filter(row=>row.gaps.length>0).length;
    return [
      {label:'Saved baselines',count:rows.length,icon:'layers'},
      {label:'Without gaps',count:rows.length-flagged,icon:'checkCircle',tone:'green'},
      {label:'With gaps',count:flagged,icon:'alertCircle',tone:'amber'},
      {label:'Distinct packages',count:new Set(rows.map(row=>row.package_id)).size,icon:'package',tone:'violet'},
    ];
  });
  readonly detail=new View(()=>this.selected() ? this.api.baseline(this.selected()) : of(null),this.selected);
  readonly rerun=computed(()=>this.params().get('rerun') ?? '');
  readonly source=new View(()=>this.rerun() && this.ws.can('dt.run.execute')?this.api.run(this.rerun()):of(null),this.rerun);
  readonly submit=new Action();
  readonly revised=computed(()=>{
    const run=this.source.value(),next=this.detail.value();
    if(!run || !next || run.id!==this.rerun() || next.id!==this.selected() || next.id===run.baseline_id ||
       run.status!=='succeeded' || run.run_generation!==this.ws.scope.generation || run.package_id!==next.package_id ||
       run.conditions['injection_id'] || Date.parse(run.deadline_xt)<Date.parse(next.baseline_xt))return null;
    const duration=Date.parse(run.horizon_xt)-Date.parse(run.baseline_xt);
    const end=Date.parse(next.baseline_xt)+duration;
    if(!Number.isFinite(end) || duration<=0)return null;
    return {
      baseline_id:next.id,option_version_id:run.option_version_id,objective_id:run.objective_id,
      case_id:run.case_id,max_concurrent_staff:run.resources.max_concurrent_staff,max_staff_min:run.resources.max_staff_min,
      deadline_xt:run.deadline_xt,horizon_xt:new Date(end).toISOString(),
    };
  });
  readonly saved=signal('');
  queueRevision(){
    const body=this.revised();
    if(!body || !this.ws.can('dt.run.execute') || this.detail.state()!=='ready' || this.source.state()!=='ready')return;
    this.submit.run(this.api.queue(body),result=>{
      if(this.selected()===body.baseline_id)this.ws.go(['runs',result.id]);
    });
  }
  liveInput(evidence:Record<string,unknown>){
    return evidence['business_availability'] as {availability:string;receipt_sha256:string;confidence:number;
      quality:number;receipt_seq:number;mapping_seq:number;observed_at:string;received_at:string}|undefined;
  }
  report(id:unknown){
    if(typeof id!=='string')return;
    this.ws.dialogs.open(OriginalReportDialogComponent,{data:id,width:'42rem',maxWidth:'96vw'});
  }
  assumptions(evidence:Record<string,unknown>){
    const rows=evidence['assumptions'];
    return Array.isArray(rows)?(rows as {id:string;reason:string;adopted_by:string;value:string}[]):[];
  }
  // The list supplies duplicate-name hints only. Capture requests a new
  // preview and validates its committed sequence again before writing.
  readonly canCapture=computed(()=>this.ws.can('dt.baseline.create') &&
    (this.rows.state()==='ready' || this.rows.state()==='refreshing'));
  capture() {
    if (!this.canCapture()) return;
    this.ws.dialogs.open<BaselineDialogComponent,CaptureContext,BaselineDetail>(BaselineDialogComponent,{
      data:{existing:this.rows.value() ?? []},width:'740px',maxWidth:'96vw',restoreFocus:true,
    }).afterClosed().pipe(takeUntilDestroyed(this.ws.destroy)).subscribe(result=>{
      if (!result)return;
      this.saved.set('Saved '+result.name+'. Its evidence is frozen.');
      this.rows.refresh();
      this.ws.go(['baselines'],{baseline:result.id});
    });
  }
}
