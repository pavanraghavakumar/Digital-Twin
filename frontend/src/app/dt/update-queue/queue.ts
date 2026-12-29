import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import type { Observable } from 'rxjs';
import type { ApplyUpdateResponse, PreparedUpdate } from '../../core/openapi';
import { DtStreamService } from '../../core/stream';
import { XtPipe, part } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, collect } from '../planning/state';

@Component({
  selector:'app-update-queue',host:{class:'planning'},imports:[XtPipe,DatePipe,QueryStatusComponent,SubmitProblemComponent],
  template:`
    @if (queue.value()?.length || queue.problem()) {
      <details class="section-rule">
        <summary>Prepared updates · {{pending().length}} remaining</summary>
        <app-query-status [view]="queue" label="updates"/>
        @if (stream.status.value(); as x) {
          <p>{{x.name}} · Package {{x.package_version}} · Exercise time {{x.clock_xt | xt}}</p>
          @if (x.feed.pending || x.feed.state!=='paused') {
            <p class="warning">Pause the feed and wait for every pending part to be confirmed or cancelled before applying an update.</p>
          }
        }
        @if (message()){<p role="status" class="good">{{message()}}</p>}
        @if (invalidated()){<p role="alert" class="warning">Update not submitted. Check the connection, feed and latest pending update before confirming again.</p>}
        <app-submit-problem [problem]="submit.problem()"/>
        @for (item of queue.value();track item.id) {
          <div class="run-row">
            <div class="wide-link"><strong>Update {{item.sequence_no}} · {{item.name}}</strong>
              @if (item.applied_at) {<span>Applied {{item.applied_at | date:'medium'}} local</span>}
              @else if (canApply()) {
                <button type="button" class="quiet" [disabled]="submit.busy() || !ready(item)" (click)="apply(item)">Apply update {{item.sequence_no}}</button>
              } @else { <span>Pending</span> }
            </div>
            <p>{{item.summary}} · {{item.report_count}} reports · {{item.validation_status}}</p>
            <span class="muted">Effective {{item.effective_xt | xt:true}} · Version {{item.version}}</span>
            @if (!item.applied_at && pending()[0]?.id!==item.id) {<p class="muted">Apply earlier updates first.</p>}
          </div>
        }
      </details>
    }`,
})
export class UpdateQueueComponent {
  readonly ws=new Workspace();
  readonly stream=inject(DtStreamService);
  readonly submit=new Action();
  readonly message=signal('');
  readonly invalidated=signal(false);
  readonly queue=new View(()=>collect<PreparedUpdate>(this.ws.api,'/updates'),()=>'',true);
  readonly pending=computed(()=>(this.queue.value() ?? []).filter(i=>!i.applied_at).sort((a,b)=>a.sequence_no-b.sequence_no));
  private retry?:{id:string;version:number;request:Observable<ApplyUpdateResponse>};
  canApply(){return this.ws.can('dt.update.apply');}
  ready(item:PreparedUpdate,confirming=false){
    const status=this.stream.status.value();
    const head=this.pending()[0];
    // Only a previously opened confirmation can survive a background read. A stale or
    // failed read, a different head, or a changed session still invalidates it.
    const verified=(state:string)=>state==='ready' || (confirming && state==='refreshing');
    return this.canApply() && this.stream.connection()==='online' &&
      verified(this.stream.status.state()) && verified(this.queue.state()) &&
      status?.id===this.ws.scope.exercise && status.generation===this.ws.scope.generation &&
      status.status==='open' && status.feed.state==='paused' && !status.feed.pending_id &&
      !status.feed.pending && head?.id===item.id && head.version===item.version &&
      head.validation_status==='verified' && item.validation_status==='verified';
  }
  apply(item:PreparedUpdate){
    const status=this.stream.status.value();
    if(!status || !this.ready(item) || this.submit.busy())return;
    this.invalidated.set(false);
    this.ws.confirm('Apply update '+item.sequence_no+' to '+status.name+'?',
      [status.code+' · Package '+status.package_version+' · Generation '+status.generation,
        item.name+' · Version '+item.version+' · '+item.report_count+' reports',item.summary,
        'Effective '+item.effective_xt+'. Saved baselines and runs stay unchanged.'].join('\n'),
      'Apply update '+item.sequence_no,()=>this.ready(item,true) && !this.submit.busy(),()=>{
        this.message.set('');
        // Reuse the cold HTTP request (including its idempotency key) after a lost response.
        if(this.retry?.id!==item.id || this.retry.version!==item.version){
          this.retry={id:item.id,version:item.version,request:this.ws.api.post<ApplyUpdateResponse>('/updates/'+part(item.id)+'/apply',null,item.version)};
        }
        this.submit.run(this.retry.request,result=>{
          this.retry=undefined;
          this.message.set('Update '+result.sequence_no+' applied. '+result.imported_count+' reports imported.');
          this.stream.refresh();
        },()=>this.stream.refresh());
      },()=>{this.message.set('');this.invalidated.set(true);});
  }
}
