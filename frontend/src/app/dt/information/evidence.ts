import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { map } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { GetInformationEvidenceResponse, Report, Resolve, ResolveInformationFieldResponse, Winner } from '../../core/openapi';
import { LabelPipe, part } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent } from '../planning/state';
import { InformationApi, LiveView, params } from './service';
import { AvailabilityMappingComponent } from './mapping';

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
  selector:'app-info-evidence',imports:[FormsModule,DatePipe,LabelPipe,QueryStatusComponent,SubmitProblemComponent,ReportComponent,AvailabilityMappingComponent],
  templateUrl:'./evidence.html',
})
export class EvidenceComponent {
  readonly api=inject(InformationApi);
  readonly recordId=input.required<string>();
  readonly receipt=input.required<number|null>();
  readonly dismiss=output<void>();
  readonly cursor=linkedSignal<string>(()=>{this.recordId();this.receipt();return '';});
  readonly view=new LiveView(()=>{
    const id=this.recordId(),receipt=this.receipt();
    return this.api.read<GetInformationEvidenceResponse>('/records/'+part(id)+'/evidence',
      params({cursor:this.cursor(),as_of_seq:receipt,limit:50})).pipe(map(data=>{
        if(data.record?.id!==id || data.as_of_seq!==(receipt??data.seq) ||
          !Array.isArray(data.items) || data.items.some(row=>row.record_id!==id||row.seq>data.as_of_seq))throw new InvalidPayload();
        return data;
      }));
  },
    ()=>JSON.stringify([this.recordId(),this.receipt(),this.cursor()]));
  readonly save=new Action();
  readonly choice=signal<{record:string;version:number;field:Winner}|null>(null);
  readonly message=signal('');
  reason='';reportId='';
  constructor(){
    effect(()=>{
      const id=this.recordId();
      this.receipt();
      untracked(()=>{this.clear();this.message.set('');});
      if(!id)throw new Error('Missing record.');
    });
    this.api.changes.pipe(takeUntilDestroyed()).subscribe(event=>{
      if(this.receipt()!=null)return;
      // Cursors are bound to the whole journal sequence. An unrelated receipt
      // can leave this record intact but invalidate the next page token.
      if(event && event.topic!=='freshness' && !this.cursor() && !this.view.value()?.next_cursor &&
        Array.isArray(event.record_ids) && !event.record_ids.includes(this.recordId()))return;
      if(this.cursor())this.cursor.set('');
      else this.view.reconcile();
    });
  }
  clear(){this.reason=this.reportId='';this.choice.set(null);this.save.problem.set(null);}
  begin(field:Winner){
    const record=this.view.value()?.record;
    this.clear();
    if(record?.id===this.recordId() && this.receipt()==null && this.api.canResolve())
      this.choice.set({record:record.id,version:record.version,field});
    this.message.set('');
  }
  resolve(){
    const selected=this.choice();
    const evidence=this.view.value();
    if(this.save.busy() || !this.api.canResolve() || this.receipt()!=null || !selected || selected.record!==this.recordId() ||
       !evidence || selected.version!==evidence.record.version || selected.record!==evidence.record.id ||
       this.reason.trim().length<10 || !evidence.items.some(item=>item.id===this.reportId && item.values[selected.field.field]!=null))return;
    const body:Resolve={field:selected.field.field,reason:this.reason.trim(),report_id:this.reportId,
      supersedes_id:selected.field.head_resolution_id};
    this.save.run(this.api.write<ResolveInformationFieldResponse>('/records/'+part(selected.record)+'/resolutions',body,selected.version),result=>{
      if(selected===this.choice() && selected.record===this.recordId() && this.reason.trim()===body.reason && this.reportId===body.report_id){
        this.clear();this.message.set('Resolution recorded at receipt '+result.seq+'. All claims are retained.');
      }
      this.api.changed();
    },problem=>{
      if(selected!==this.choice() || selected.record!==this.recordId())this.save.problem.set(null);
      else if(problem.version!=null)this.view.reconcile();
    });
  }
}
