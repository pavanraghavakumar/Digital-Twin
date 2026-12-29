import { Component, computed, inject, input, output } from '@angular/core';
import { of } from 'rxjs';
import type { ReviewDecisionResponse } from '../../core/openapi';
import { EffortPipe } from '../../shared/primitives';
import { XtPipe } from '../api';
import { QueryStatusComponent, View, effortChange, timeChange } from '../planning/state';
import { DtReviewService } from './service';

/** The current approval stays pinned above the cursor. Never substitute a different
 *  execution when the selected one had not yet started at the historical instant. */
@Component({
  selector:'app-receipt-variance',
  imports:[XtPipe,EffortPipe,QueryStatusComponent],
  template:`
    <section aria-label="Historical variance">
      <h3>Selected plan at {{at()|xt:true}} EX</h3>
      @if(beforeApproval()){
        <p>The selected decision had not been approved at this time.</p>
      }@else if(!started()){
        <p>The selected execution had not started at this time.</p>
      }@else{
        @if(history.problem()){<app-query-status [view]="history" label="historical outcome"/>}
        @if(result();as row){
          <p><strong>{{row.decision.plan_name}} · Attempt {{row.execution!.attempt_no}}</strong>
            · {{received()}} of {{row.activities.length}} activities reported</p>
          @if(row.actual_finish_xt){
            <p>Projected {{row.projected_finish_xt|xt}} · Recorded {{row.actual_finish_xt|xt}}
              · {{time(row.delta_min)}} · {{effort(row.delta_staff_min)}}</p>
          }@else{
            <p>Waiting for completion evidence.</p>
          }
          @if(row.unlinked_count){
            <p class="warning">Unlinked observations excluded for this decision · {{row.unlinked_count}}</p>
          }
          <details>
            <summary>Activity changes and receipts</summary>
            @for(item of row.activities;track item.activity_code){
              <div class="activity">
                <strong>{{item.activity_code}}</strong>
                @if(item.outcome_id){
                  <div>Recorded {{item.actual_finish_xt|xt}} · {{item.actual_staff_min|effort}}
                    <br>{{time(item.delta_min)}} · {{effort(item.delta_staff_min)}}
                    @if(corrected().has(item.outcome_id)){<span class="change"> · Corrected</span>}
                  </div>
                  @if(item.source_report_id;as id){
                    <button type="button" class="quiet" (click)="source.emit(id)"
                      [attr.aria-label]="'Receipt · '+(item.received_xt|xt:true)+' · '+item.activity_code">
                      Receipt · {{item.received_xt|xt:true}}
                    </button>
                  }
                }@else{<span>No outcome observed</span>}
              </div>
            }
          </details>
        }@else if(!history.problem()){<p role="status">Loading outcomes at the selected time…</p>}
      }
    </section>
  `,
  styles:`
    section{margin-top:14px;padding:14px 16px;background:var(--field);border:1px solid var(--line);
      border-radius:12px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    h3{font-size:16px;margin:0}p{margin:.35rem 0}summary,.change{color:var(--blue);font-weight:600}
    .activity{display:grid;align-items:center;grid-template-columns:minmax(6rem,1fr) 3fr auto;
      gap:6px 12px;border-top:1px solid var(--line);padding-block:10px}
    details{margin-top:8px}summary{cursor:pointer;padding-block:6px}
    @media(max-width:780px){.activity{grid-template-columns:minmax(0,1fr);justify-items:start}}
  `,
})
export class ReceiptVarianceComponent {
  readonly latest=input.required<ReviewDecisionResponse>();
  readonly at=input.required<string>();
  readonly source=output<string>();
  private readonly service=inject(DtReviewService);
  readonly beforeApproval=computed(()=>Date.parse(this.at())<Date.parse(this.latest().decision.decided_xt));
  readonly started=computed(()=>{
    const execution=this.latest().execution;
    return !this.beforeApproval() && !!execution && Date.parse(this.at())>=Date.parse(execution.started_xt);
  });
  readonly history=new View(()=>{
    const selected=this.latest();
    if(!this.started() || !selected.execution)return of(null);
    if(Date.parse(selected.at)===Date.parse(this.at()))return of(selected);
    return this.service.review(selected.decision.id,selected.execution.id,this.at());
  },()=>{
    const selected=this.latest();
    return JSON.stringify([selected.decision.id,selected.execution?.id,this.at(),selected.committed_seq]);
  });
  readonly result=computed(()=>{
    const row=this.history.value(),current=this.latest();
    return row && this.started() && row.execution?.id===current.execution?.id &&
      row.decision.id===current.decision.id && Date.parse(row.at)===Date.parse(this.at()) ? row : null;
  });
  readonly received=computed(()=>this.result()?.activities.filter(r=>r.outcome_id).length??0);
  readonly corrected=computed(()=>new Set(this.result()?.sources.filter(r=>r['supersedes_id']).map(r=>r['id'])));
  readonly time=timeChange;
  readonly effort=effortChange;
}
