import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { GetInformationEvidenceResponse, Report, Resolve, ResolveInformationFieldResponse, Winner } from '../../core/openapi';
import { LabelPipe, part } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent } from '../planning/state';
import { InformationApi, LiveView, params } from './service';

@Component({
  selector:'app-info-report',imports:[DatePipe,LabelPipe],
  template:`@let r=report();
    <article class="section-rule">
      <div class="wide-link"><b>{{r.source_code}} · {{r.native_id}}</b>
        <span>{{r.business_key}} · Receipt {{r.seq}} · Quality {{r.quality}}/100 · Trust {{r.trust}}/100</span></div>
      <p class="soft">Observed {{r.observed_at|date:'yyyy-MM-dd HH:mm:ss.SSS':'UTC'}} UTC · Received {{r.received_at|date:'yyyy-MM-dd HH:mm:ss.SSS':'UTC'}} UTC</p>
      @if(r.reason){<p class="miss">Quarantined · {{r.reason|label}}</p>}
      @for(item of values();track item[0]){<span class="info-value">{{item[0]|label}} · {{item[1]}}</span>}
      <p class="small-code">Report {{r.id}} · {{r.adapter}} v{{r.source_version}} · Submitted by {{r.actor_id}}</p>
      @if(r.aliases.length){<p>Explicit aliases · {{r.aliases.join(', ')}}</p>}
      @if(r.corrects_id){<p>Corrects report {{r.corrects_id}}</p>}
    </article>`,
})
export class ReportComponent {
  readonly report=input.required<Report>();
  readonly values=computed(()=>Object.entries(this.report().values).filter(([,v])=>v!=null));
}

@Component({
  selector:'app-info-evidence',imports:[FormsModule,DatePipe,LabelPipe,QueryStatusComponent,SubmitProblemComponent,ReportComponent],
  templateUrl:'./evidence.html',
})
export class EvidenceComponent {
  readonly api=inject(InformationApi);
  readonly recordId=input.required<string>();
  readonly receipt=input.required<number|null>();
  readonly dismiss=output<void>();
  readonly cursor=signal('');
  readonly view=new LiveView(()=>this.api.read<GetInformationEvidenceResponse>('/records/'+part(this.recordId())+'/evidence',
    params({cursor:this.cursor(),as_of_seq:this.receipt(),limit:50})),
    ()=>JSON.stringify([this.recordId(),this.receipt(),this.cursor()]));
  readonly save=new Action();
  readonly choice=signal<{record:string;version:number;field:Winner}|null>(null);
  readonly message=signal('');
  reason='';reportId='';
  constructor(){
    effect(()=>{
      const id=this.recordId();
      untracked(()=>{this.cursor.set('');this.clear();this.message.set('');});
      if(!id)throw new Error('Missing record.');
    });
    effect(()=>{if(this.api.refresh() && this.receipt()==null)untracked(()=>{
      const event=this.api.last;
      if(event && event.topic!=='freshness' && Array.isArray(event.record_ids) && !event.record_ids.includes(this.recordId()))return;
      if(this.cursor())this.cursor.set('');
      else this.view.reconcile();
    });});
  }
  clear(){this.reason=this.reportId='';this.choice.set(null);this.save.problem.set(null);}
  begin(field:Winner){
    const record=this.view.value()?.record;
    this.clear();
    if(record)this.choice.set({record:record.id,version:record.version,field});
    this.message.set('');
  }
  resolve(){
    const selected=this.choice();
    if(!this.api.canResolve() || this.receipt()!=null || !selected || selected.record!==this.recordId() ||
       selected.version!==this.view.value()?.record.version || this.reason.trim().length<10 || !this.reportId)return;
    const body:Resolve={field:selected.field.field,reason:this.reason.trim(),report_id:this.reportId,
      supersedes_id:selected.field.head_resolution_id};
    this.save.run(this.api.write<ResolveInformationFieldResponse>('/records/'+part(selected.record)+'/resolutions',body,selected.version),result=>{
      if(selected.record===this.recordId()){
        this.clear();this.message.set('Resolution recorded at receipt '+result.seq+'. All claims are retained.');
      }
      this.api.changed();
    },problem=>{if(problem.version!=null)this.view.refresh();});
  }
}
