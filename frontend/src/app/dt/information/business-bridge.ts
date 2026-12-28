import { Component, computed, inject, input } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import type { BaselineDetail } from '../../core/openapi';
import { LabelPipe } from '../api';
import { BaselineDialogComponent, type CaptureContext } from '../baselines/capture';
import { Action, QueryStatusComponent, SubmitProblemComponent } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import { LiveMappings } from './mapping';
import { InformationApi } from './service';

@Component({
  selector:'app-business-bridge',providers:[InformationApi],
  imports:[RouterLink,LabelPipe,QueryStatusComponent,SubmitProblemComponent],
  template:`
    @if(api.active()){
      <section class="bridge" [class.changed]="affected()" aria-label="Live availability">
        <header>
          <b>Live availability</b>
          @if(links.value();as data){
            <span>{{data.items.length}} linked · {{links.channel.state()|label}}</span>
          }
          <a [routerLink]="ws.link('information')" [queryParams]="{generation:ws.scope.generation,forRun:runId()}">Review live records</a>
        </header>
        @if(links.problem() || !links.value()){
          <app-query-status [view]="links" label="linked availability"/>
        }
        @if(links.interrupted() && links.value()){
          <p role="status">Reconnecting to Live records. These are the last verified statuses. Wait for a fresh read before revising.</p>
        }
        @if(links.value();as data){
          @if(affected()){
            <p role="status"><b>Live evidence changed for {{affected()}} frozen {{affected()===1?'input':'inputs'}}.</b>
              Review the differences below. Saved results and decisions are unchanged.</p>
            @if(api.canManage()){
              <button type="button" class="primary" (click)="revise()" [disabled]="action.busy() || links.state()!=='ready' || links.interrupted()">
                {{canRerun()?'Revise baseline and rerun':'Revise baseline'}}
              </button>
            }
          }
          @if(data.detached.length){
            <p>Link removed or unavailable for {{data.detached.join(', ')}}. A revised baseline needs a new source or the exercise value.</p>
          }
          @if(data.items.length){
            <details [open]="affected()>0">
              <summary>Review linked statuses and source quality</summary>
              <p>Use a fresh, undisputed status at capture. All other exercise fields keep their recorded values.</p>
              @for(row of data.items;track row.exercise_ref){
                <article>
                  <b>{{row.exercise_ref}} · {{row.source}}</b>
                  @if(row.captured){ · Frozen {{row.captured|label}}} @else if(baselineId()){ · Not used in this baseline}
                  @if(row.status;as field){
                    · Live {{field.value|label}} · {{field.freshness|label}}
                    <p>Confidence {{field.confidence}}/100 · Quality {{field.quality}}/100 · Observed {{field.observed_at}}</p>
                  }
                  @if(row.changed){<strong>Evidence changed</strong>}
                  @if(row.blocked){<p>{{row.blocked}}</p>}
                  <a [routerLink]="ws.link('information')" [queryParams]="{generation:ws.scope.generation,record:row.record_id,forRun:runId()}">
                    Inspect {{row.business_key}} history
                  </a>
                </article>
              }
            </details>
          } @else if(!data.detached.length && api.canManage() && !baselineId()){
            <p>Open a live record to link its status to an exercise record. Choose the links to use at baseline capture.</p>
          }
        }
        <app-submit-problem [problem]="action.problem()"/>
      </section>
    }`,
  styles:`
    :host{display:block;min-width:0}
    .bridge{display:grid;gap:.6rem;padding:.9rem 1rem;background:#f4f9ff;color:#183550;border:1px solid #c7dbf1;border-radius:12px;overflow-wrap:anywhere;font-size:.9rem;line-height:1.5}
    .bridge.changed{background:#fffbeb;border-color:#dba835}
    header{display:flex;gap:.4rem 1rem;align-items:center;flex-wrap:wrap}
    header span{color:#37536d} header a{margin-inline-start:auto}
    article{border-top:1px solid #c7d5e1;padding:.6rem 0}
    summary,a{color:#005c96;cursor:pointer;font-weight:600}
    p{margin:0} strong{margin-right:.5em;color:#914109}
    button{justify-self:start}
  `,
})
export class BusinessBridgeComponent {
  readonly api=inject(InformationApi);
  readonly ws=this.api.ws;
  private readonly simulation=inject(DtSimulationService);
  readonly baselineId=input<string|null|undefined>();
  readonly runId=input<string|null|undefined>();
  readonly links=new LiveMappings(this.api,()=>this.baselineId());
  readonly action=new Action();
  readonly affected=computed(()=>{
    const data=this.links.value();
    return data?data.items.filter(row=>row.changed).length+data.detached.length:0;
  });
  readonly canRerun=computed(()=>!!this.runId() && this.ws.can('dt.run.execute'));
  revise(){
    const id=this.baselineId(),run=this.canRerun()?this.runId():null;
    if(!id || !this.api.canManage() || !this.affected() || this.links.state()!=='ready' || this.links.interrupted())return;
    this.action.run(forkJoin({revision:this.simulation.baseline(id),existing:this.simulation.baselines()}),data=>{
      if(id!==this.baselineId() || (run && run!==this.runId()))return;
      this.ws.dialogs.open<BaselineDialogComponent,CaptureContext,BaselineDetail>(BaselineDialogComponent,{
        data,width:'740px',maxWidth:'96vw',restoreFocus:true,
      }).afterClosed().pipe(takeUntilDestroyed(this.ws.destroy)).subscribe(saved=>{
        if(saved)this.ws.go(['baselines'],{baseline:saved.id,...(run?{rerun:run}:{})});
      });
    });
  }
}
