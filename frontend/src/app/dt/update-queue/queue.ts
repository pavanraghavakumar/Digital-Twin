import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { from, map, mergeMap, of, reduce, switchMap, type Observable } from 'rxjs';
import type { ApplyUpdateResponse, PreparedUpdate } from '../../core/openapi';
import { DtStreamService } from '../../core/stream';
import { XtPipe, part } from '../api';
import { DtDecisionService, type Execution } from '../decisions/service';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, collect } from '../planning/state';

@Component({
  selector:'app-update-queue',host:{class:'planning'},imports:[XtPipe,DatePipe,RouterLink,QueryStatusComponent,SubmitProblemComponent],
  styles:`
    .next-step{display:flex;align-items:center;gap:8px 16px;flex-wrap:wrap;margin-top:8px;
      padding:10px 14px;border-left:3px solid var(--blue);background:var(--surface-soft,#f1f7fc)}
    .next-step a{font-weight:600}
  `,
  template:`
    @if (queue.value()?.length || queue.problem()) {
      <details class="section-rule">
        <summary>Prepared updates · {{pending().length}} remaining@if(canApply() && pending()[0]?.apply_blocker;as hold){ · {{holds[hold]}}}</summary>
        <app-query-status [view]="queue" label="updates"/>
        @if (stream.status.value(); as x) {
          <p class="muted">{{x.name}} · Package {{x.package_version}} · Exercise time {{x.clock_xt | xt}}</p>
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
              @else if (accepted()===item.id) {<span class="good">Applied</span>}
              @else if (canApply() && pending()[0]?.id===item.id && !item.apply_blocker) {
                <button type="button" class="primary" [disabled]="submit.busy() || !ready(item)"
                  [attr.aria-busy]="submit.busy()" (click)="apply(item)">@if(submit.busy()){Applying…}@else{Apply update {{item.sequence_no}}}</button>
              } @else { <span>Pending</span> }
            </div>
            <span class="muted">{{item.report_count}} {{item.report_count===1?'report':'reports'}} · {{item.validation_status}} · Effective {{item.effective_xt | xt:true}} · Version {{item.version}}</span>
            @if(canApply() && pending()[0]?.id===item.id && item.apply_blocker;as hold) {
              <div class="next-step" role="status">
                @switch(hold){
                  @case('approval_required'){
                    <span>Keep the feed paused. A decision owner must approve a plan from a saved comparison.</span>
                    <a [routerLink]="ws.link('comparisons')" [queryParams]="ws.query">Compare results →</a>
                  }
                  @case('execution_required'){
                    <span>Plan approved. The planner can resume the feed once to start execution, then pause before applying these reports.</span>
                  }
                  @case('new_attempt_required'){
                    <span>The previous attempt ended. A planner can start another attempt from the current decision.</span>
                    <a [routerLink]="ws.link('decisions')" [queryParams]="ws.query">Decisions →</a>
                  }
                  @case('window_passed'){
                    <span>These reports are earlier than the attempt can accept. Check the recorded times with the exercise owner.</span>
                    <a [routerLink]="ws.link('review')" [queryParams]="ws.query">Decision review →</a>
                  }
                }
              </div>
            } @else if(!item.applied_at && item.execution_id && canApply()){
              <span> · Execution {{item.execution_id.slice(0,8)}}</span>
            }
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
  readonly accepted=signal('');
  readonly holds={
    approval_required:'Awaiting approval',execution_required:'Ready for execution',
    new_attempt_required:'New attempt needed',window_passed:'Check report times',
  };
  private readonly decisions=inject(DtDecisionService);
  readonly queue=new View(()=>this.readUpdates(),()=>this.stream.status.value()?.code??'',true);
  readonly pending=computed(()=>(this.queue.value() ?? []).filter(i=>!i.applied_at).sort((a,b)=>a.sequence_no-b.sequence_no));
  private retry?:{id:string;version:number;execution?:string|null;request:Observable<ApplyUpdateResponse>};
  canApply(){return this.ws.can('dt.update.apply');}
  private readUpdates(){
    const code=this.stream.status.value()?.code;
    return collect<PreparedUpdate>(this.ws.api,'/updates').pipe(switchMap(rows=>{
      // During a rolling upgrade the old API omits both binding fields. In
      // generated packages update 2 contains the active attempt's receipts.
      // A server-provided null is authoritative and requires no extra reads.
      if(!code?.startsWith('EX-AI-') || !this.canApply())return of(rows);
      const field=rows.find(row=>row.sequence_no===2 && !row.applied_at &&
        row.apply_blocker===undefined && row.execution_id===undefined);
      if(!field)return of(rows);
      const held=(apply_blocker:PreparedUpdate['apply_blocker'],execution_id:string|null=null)=>
        rows.map(row=>row===field?{...row,apply_blocker,execution_id}:row);
      return this.decisions.list().pipe(switchMap(history=>{
        if(!history.length)return of(held('approval_required'));
        return from(history).pipe(
          mergeMap(row=>this.decisions.attempts(row.id),3),
          reduce((all,attempts)=>all.concat(attempts),[] as Execution[]),
          map(attempts=>{
            const active=attempts.find(a=>a.state==='active');
            return active?held(null,active.id):held(attempts.length?'new_attempt_required':'execution_required');
          })
        );
      }));
    }));
  }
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
      !status.feed.pending && head?.id===item.id && head.version===item.version && this.accepted()!==item.id &&
      !head.apply_blocker && !item.apply_blocker && head.execution_id===item.execution_id &&
      head.validation_status==='verified' && item.validation_status==='verified';
  }
  apply(item:PreparedUpdate){
    const status=this.stream.status.value();
    if(!status || !this.ready(item) || this.submit.busy())return;
    this.invalidated.set(false);
    this.ws.confirm('Apply update '+item.sequence_no+' to '+status.name+'?',
      [status.code+' · Package '+status.package_version+' · Generation '+status.generation,
        item.name+' · Version '+item.version+' · '+item.report_count+' reports',item.summary,
        ...(item.execution_id?['Active execution '+item.execution_id]:[]),
        'Effective '+item.effective_xt+'. Saved baselines and runs stay unchanged.'].join('\n'),
      'Apply update '+item.sequence_no,()=>this.ready(item,true) && !this.submit.busy(),()=>{
        this.message.set('');
        // Reuse the cold HTTP request (including its idempotency key) after a lost response.
        if(this.retry?.id!==item.id || this.retry.version!==item.version || this.retry.execution!==item.execution_id){
          const body=item.execution_id?{execution_id:item.execution_id}:null;
          this.retry={id:item.id,version:item.version,execution:item.execution_id,
            request:this.ws.api.post<ApplyUpdateResponse>('/updates/'+part(item.id)+'/apply',body,item.version)};
        }
        this.submit.run(this.retry.request,result=>{
          this.retry=undefined;
          this.accepted.set(item.id);
          this.message.set('Update '+result.sequence_no+' applied. '+result.imported_count+' reports imported.');
          this.stream.refresh();
        },()=>this.stream.refresh());
      },()=>{this.message.set('');this.invalidated.set(true);});
  }
}
