import { DatePipe } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import type { BaselineDetail } from '../../core/openapi';
import { IconComponent } from '../../shared/icon';
import { LabelPipe } from '../api';
import { BaselineDialogComponent, type CaptureContext } from '../baselines/capture';
import { Action, QueryStatusComponent, SubmitProblemComponent } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import { LiveMappings } from './mapping';
import { InformationApi } from './service';

@Component({
  selector:'app-business-bridge',providers:[InformationApi],
  imports:[DatePipe,RouterLink,LabelPipe,IconComponent,QueryStatusComponent,SubmitProblemComponent],
  template:`
    @if(api.active()){
      <section class="bridge" [class.changed]="affected()" aria-label="Live availability">
        <header>
          <app-icon class="signal" name="pulse"/>
          <div class="intro-copy">
            <div class="status-line">
              <h2>Live availability</h2>
              @if(links.value();as data){
                <span class="connection" [class.connected]="data.items.length>0 && links.channel.state()==='live' && links.state()==='ready'">
                  @if(!data.items.length && baselineId()){
                    No business records linked @if(links.channel.state()!=='live'){ · {{links.channel.state()|label}}}
                  }@else{ {{data.items.length}} linked · {{links.channel.state()|label}} }
                </span>
              }
            </div>
            @if(links.value();as data){
              @if(!data.items.length && !data.detached.length && api.canManage() && !baselineId()){
                <p>Link a live status to an exercise record. Choose which links to include when you capture a baseline.</p>
              }
            }
          </div>
          <a class="review" [routerLink]="ws.link('information')" [queryParams]="{generation:ws.scope.generation,forRun:runId()}">
            Review live records <app-icon name="arrow"/>
          </a>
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
                    <div class="quality">
                      <span>Confidence <b>{{field.confidence}}/100</b></span>
                      <span>Quality <b>{{field.quality}}/100</b></span>
                      <span>Observed <time [attr.datetime]="field.observed_at">{{field.observed_at|date:'yyyy-MM-dd HH:mm:ss.SSS':'UTC'}} UTC</time></span>
                    </div>
                  }
                  @if(row.changed){<strong>Evidence changed</strong>}
                  @if(row.blocked){<p>{{row.blocked}}</p>}
                  <a [routerLink]="ws.link('information')" [queryParams]="{generation:ws.scope.generation,record:row.record_id,forRun:runId()}">
                    Inspect {{row.business_key}} history
                  </a>
                </article>
              }
            </details>
          }
        }
        <app-submit-problem [problem]="action.problem()"/>
      </section>
    }`,
  styles:`
    :host{display:block;min-width:0;container:availability / inline-size}
    .bridge{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:16px 18px;
      background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:13px;
      box-shadow:var(--panel-shadow);overflow-wrap:anywhere;font-size:.9rem;line-height:1.5}
    .bridge.changed{background:var(--warning-bg);border-color:#dba835}
    header{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center}
    .signal{width:40px;height:40px;border-radius:12px;background:var(--selected);color:var(--blue);--icon-size:22px}
    .status-line,.connection,.review,.quality{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap}
    h2{font-size:1rem;line-height:1.35;font-weight:650;margin:0}
    .connection{gap:6px;background:var(--field);color:var(--muted);font-size:.79rem;font-weight:600;
      line-height:1.4;padding:3px 9px;border-radius:20px}
    .connection::before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor}
    .connection.connected{background:#e2f6ef;color:#076756}
    .intro-copy p,.quality{color:var(--muted);font-size:.86rem;margin:5px 0 0}
    .review{justify-content:center;gap:8px;padding:8px 13px;min-height:40px;--icon-size:17px;
      background:var(--field);border:1px solid var(--line);border-radius:9px;font-size:.86rem}
    .review:hover{background:var(--selected);border-color:var(--control)}
    details{border-top:1px solid var(--line);padding-top:10px}
    details>p{color:var(--muted);margin:6px 0 10px}
    article{border-top:1px solid var(--line);padding:10px 0 0}
    article+article{margin-top:10px}
    .quality{margin-bottom:5px;font-variant-numeric:tabular-nums}
    .quality b,.quality time{color:var(--ink)}
    summary,a{color:var(--blue);cursor:pointer;font-weight:600}
    p{margin:0} strong{margin-right:.5em;color:#914109}
    app-submit-problem:empty{display:none}
    button{justify-self:start}
    @container availability (max-width:40rem){
      .bridge{padding:14px}
      header{grid-template-columns:auto minmax(0,1fr);align-items:start}
      .review{grid-column:1/-1;min-height:44px}
    }
    @container availability (max-width:25rem){
      header{gap:10px}
      .signal{width:34px;height:34px;--icon-size:19px}
      .intro-copy{display:contents}
      .intro-copy p{grid-column:1/-1;margin:0}
      .status-line{align-self:center}
    }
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
