import { Component, computed, effect, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { forkJoin, from, map, mergeMap, of, reduce, switchMap } from 'rxjs';
import { DtStreamService } from '../../core/stream';
import { IconComponent } from '../../shared/icon';
import { LabelPipe, XtPipe } from '../api';
import { DtDecisionService, Execution } from './service';
import { DtComparisonService } from '../comparisons/service';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';

@Component({
  selector:'app-decision-list',host:{class:'planning'},imports:[RouterLink,QueryStatusComponent,XtPipe,DatePipe,PlanTotalsComponent,IconComponent],
  styles:[`
    .decision-card .wide-link {display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    .decision-card h2 {margin:.45rem 0}
    .decision-card details {border-top:1px solid var(--line);padding-top:.6rem;margin-top:10px}
    .decision-card summary {cursor:pointer;font-weight:600;color:#095492}
    .decision-card .review {display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:9px;padding:10px 14px}
    .selected-card .review {background:#07568d;color:white}
    .recent {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:12px;padding:0;margin:12px 0 0;list-style:none}
    .recent li {min-width:0;container-type:inline-size}
    .recent a {
      display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-content:center;
      height:100%;padding:14px;border:1px solid var(--line);border-radius:12px;background:#fafcfe;color:var(--ink);
    }
    .recent .symbol {width:38px;height:38px;border-radius:10px;--icon-size:20px;background:#e3effd;color:#135c94}
    .recent .arrow {color:#22658c;--icon-size:18px}
    .recent strong {display:block;font-weight:650;font-size:15px;line-height:1.35}
    .recent .meta {display:flex;gap:5px 10px;align-items:center;flex-wrap:wrap;font-weight:450;color:var(--muted);font-size:13px;margin-top:6px}
    .recent .projections {background:#e0f4ee;color:#056151;font-weight:600;font-size:12px;border-radius:6px;padding:2px 7px}
    .recent a:is(:hover,:focus-visible) {background:#f1f9fa;border-color:#6aaca9;color:#045953}
    .recent a:is(:hover,:focus-visible) .symbol {background:#09695f;color:white}
    @container (max-width:360px) {
      .recent a {grid-template-columns:minmax(0,1fr) auto;gap:6px;padding:12px}
      .recent .symbol {display:none}
    }
  `],
  template:`<header class="intro"><div><div class="eyebrow">Planning · Approvals</div><h1>Decisions</h1></div>
    <a [routerLink]="ws.link('comparisons')" [queryParams]="ws.query">Open comparisons</a></header>
    <app-query-status [view]="data" label="decisions"/>
    @if(data.value();as rows){
    @if(totals().length){<app-plan-totals [items]="totals()"/>}
    <div class="plan-stack">
    @for(d of rows;track d.id){
      <article class="panel paper decision-card" [class.selected-card]="d.current">
        <div class="wide-link">
          <div>
            <div class="secondary"><strong class="state-pill" [class.neutral]="!d.current">{{d.current?'Current':'Superseded'}}</strong> · {{d.decided_xt|xt}} EX · {{d.decided_by}}</div>
            <h2><a [routerLink]="ws.link('decisions',d.id)" [queryParams]="ws.query">{{d.plan_name}}</a></h2>
          </div>
          <a class="review" [routerLink]="ws.link('review')" [queryParams]="{generation:ws.scope.generation,decision:d.id}">Review this decision</a>
        </div>
        <details>
          <summary>Rationale and conditions · {{d.run_ids.length}} {{d.run_ids.length===1?'run':'runs'}}</summary>
          <p class="narrative">{{d.rationale}}</p>
          <p class="reconsider"><strong>Reconsideration condition</strong> · {{d.reconsider_condition}}</p>
        </details>
      </article>
    } @empty {
      <section class="panel paper">
        <h2>No decision recorded</h2>
        @if(ws.can('dt.decision.record')){
          <p>Open a comparison to choose and approve a plan.</p>
        }@else{
          <p>Awaiting a decision owner. You can
            <a [routerLink]="ws.link('review')" [queryParams]="ws.query">inspect the exercise timeline</a> before approval.</p>
        }
        @if(comparisons.problem()){
          <app-query-status [view]="comparisons" label="comparisons"/>
        }@else if(!comparisons.value()){
          <p class="muted" role="status">Checking saved comparisons…</p>
        }
        @if(comparisons.value();as evidence){
          @if(evidence.length){
            <h3 class="section-rule" id="recent-heading">Recent comparisons</h3>
            <ul class="recent" aria-labelledby="recent-heading">
              @for(item of recent();track item.id){
                <li>
                  <a [routerLink]="ws.link('comparisons',item.id)" [queryParams]="ws.query"
                    [attr.aria-labelledby]="'comparison-name-'+$index" [attr.aria-describedby]="'comparison-meta-'+$index">
                    <app-icon class="symbol" name="panel"/>
                    <span>
                      <strong [id]="'comparison-name-'+$index">{{item.name}}</strong>
                      <span class="meta" [id]="'comparison-meta-'+$index">
                        <span class="projections">{{item.runs.length}} {{item.runs.length===1?'projection':'projections'}}</span>
                        <time [attr.datetime]="item.created_at">{{item.created_at|date:'medium'}} local</time>
                      </span>
                    </span>
                    <app-icon class="arrow" name="arrow"/>
                  </a>
                </li>
              }
            </ul>
          }@else{
            <h3 class="section-rule">Prepare a comparison</h3>
            <div class="task-sequence">
              <p>Check the <a [routerLink]="ws.link('baselines')" [queryParams]="ws.query">baseline</a> for gaps in the reports.</p>
              <p>Compare the current plan with an alternative using the same objective and
                <a [routerLink]="ws.link('runs')" [queryParams]="ws.query">simulation settings</a>.</p>
              <p>A planner can save the comparison once both runs finish.</p>
            </div>
          }
        }
      </section>
    }</div>}`
})
export class DecisionListPageComponent {
  readonly ws=new Workspace();
  private readonly service=inject(DtDecisionService);
  readonly data=new View(()=>this.service.list(),undefined,true);
  private readonly evidence=inject(DtComparisonService);
  private readonly preparing=computed(()=>this.data.value()?.length===0);
  // An unavailable comparison must never prevent the decision history from loading.
  readonly comparisons=new View(()=>this.preparing()?this.evidence.list():of(null),
    ()=>this.preparing()?'preparing':'',true);
  readonly recent=computed(()=>(this.comparisons.value()??[]).slice()
    .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)).slice(0,3));
  readonly totals=computed<PlanTotal[]>(()=>{
    const rows=this.data.value();
    if(rows?.length)return [
      {label:'Approvals',count:rows.length,icon:'checkCircle',tone:'green'},
      {label:'Superseded',count:rows.filter(row=>!row.current).length,icon:'history'},
      {label:'Linked projections',count:new Set(rows.flatMap(row=>row.run_ids)).size,icon:'flask',tone:'violet'},
      {label:'Current assumptions',count:rows.find(row=>row.current)?.outstanding_assumptions.length??0,icon:'alertCircle',tone:'amber'},
    ];
    const comparisons=this.comparisons.value();
    if(!comparisons?.length)return [];
    const runs=comparisons.flatMap(item=>item.runs);
    return [
      {label:'Saved comparisons',count:comparisons.length,icon:'panel'},
      {label:'Compared runs',count:new Set(runs.map(run=>run.run_id)).size,icon:'flask',tone:'green'},
      {label:'Plan versions',count:new Set(runs.map(run=>run.option_version_id)).size,icon:'layers',tone:'violet'},
      {label:'Approvals',count:rows?.length??0,icon:'checkCircle',tone:'amber'},
    ];
  });
}

@Component({
  selector:'app-decision-detail',host:{class:'planning'},
  imports:[RouterLink,ReactiveFormsModule,QueryStatusComponent,SubmitProblemComponent,XtPipe,LabelPipe],
  styles:`
    .linked-run {border-block-end:1px solid var(--line);padding-block:8px 12px;}
    .linked-run a {display:flex;align-items:flex-start;flex-direction:column;gap:2px;text-align:left;
      text-decoration:none;padding-block:4px;}
    .linked-run a > strong {font-weight:600;}
    .linked-run a .small-code {user-select:text;}
  `,
  template:`<a [routerLink]="ws.link('decisions')" [queryParams]="ws.query">All decisions</a>
    @if(!data.value()){<h1>Decision details</h1>}
    <app-query-status [view]="data" label="decision"/>
    @if(data.value();as result){
      @let d=result.decision;
      <header class="intro"><div><strong class="eyebrow">{{d.current?'Current decision':'Superseded decision'}}</strong>
      <h1>{{d.plan_name}}</h1><p>{{d.decided_by}} · {{d.decided_xt|xt:true}} EX · {{d.decided_at}} wall time</p></div>
      <a [routerLink]="ws.link('review')" [queryParams]="{generation:ws.scope.generation,decision:d.id}">Review decision</a></header>
      <div class="plan-grid">
        <section class="panel paper"><h2>Rationale</h2><p class="narrative">{{d.rationale}}</p>
          <h3>Outstanding assumptions</h3>
          @if(d.outstanding_assumptions.length>3){
            <details class="assumption-list">
              <summary>{{d.outstanding_assumptions.length}} outstanding assumptions</summary>
              <ol tabindex="0" aria-label="Outstanding assumptions">
                @for(item of d.outstanding_assumptions;track $index){<li>{{item}}</li>}
              </ol>
            </details>
          } @else {
            @for(item of d.outstanding_assumptions;track $index){<p>{{item}}</p>}@empty{<p>None recorded</p>}
          }
          <h3>Reconsider if</h3><p>{{d.reconsider_condition}}</p>
          @if(d.supersedes_decision_id){<p>{{d.revision_reason}}</p>
            <a [routerLink]="ws.link('decisions',d.supersedes_decision_id)" [queryParams]="ws.query">Previous decision</a>}
          @for(item of result.history;track item.id){@if(item.supersedes_decision_id===d.id){
            <a [routerLink]="ws.link('decisions',item.id)" [queryParams]="ws.query">Superseded by {{item.plan_name}} · {{item.decided_xt|xt}}</a>}}
        </section>
        <section class="panel paper"><h2>Approval evidence</h2>
          <div class="linked-run">
            <a [routerLink]="ws.link('runs',d.primary_run_id)" [queryParams]="ws.query">
              <strong>Primary projection · {{d.plan_name}}</strong><span class="small-code">{{d.primary_run_id}}</span>
            </a>
            <p class="small-code">Option version {{d.option_version_id}}</p>
          </div>
          @for(id of d.run_ids;track id){@if(id!==d.primary_run_id){
            <div class="linked-run"><a [routerLink]="ws.link('runs',id)" [queryParams]="ws.query">
              <strong>Supporting run</strong><span class="small-code">{{id}}</span>
            </a></div>
          }}
          <a [routerLink]="ws.link('comparisons',d.comparison_id)" [queryParams]="ws.query">View original comparison</a>
          @if(d.current && ws.can('dt.decision.record')){<p><a [routerLink]="ws.link('comparisons')" [queryParams]="ws.query">
            Revise decision from a comparison</a></p>}
        </section>
      </div>
      <section class="panel paper execution-history"><h2>Execution history</h2>
        @for(a of result.attempts;track a.id){
          <div class="attempt">
            <p><a [routerLink]="ws.link('review')" [queryParams]="{generation:ws.scope.generation,decision:d.id,execution:a.id}">
              Attempt {{a.attempt_no}} · {{a.state|label}}</a> · {{a.started_xt|xt}} → {{a.finished_xt|xt}} · {{a.started_by}}</p>
            <p>{{a.reason}}</p>
          </div>
        } @empty {
          <p>No execution for this revision yet.</p>
          @if(!result.all.length && d.current){<p>A planner can start the feed at the exercise checkpoint to run the approved option.</p>}
        }
        @if(active();as a){<p class="notice">Attempt {{a.attempt_no}} is active. Its approved run remains pinned.
          <a [routerLink]="ws.link('review')" [queryParams]="{generation:ws.scope.generation,decision:a.decision_id,execution:a.id}">Review active execution</a>
        </p>}
        @if(canStart()){
          <label>Reason for another attempt<input maxlength="500" [formControl]="reason"/></label>
          <button type="button" class="primary" [disabled]="!reason.value.trim() || action.busy()" (click)="start()">Start another attempt</button>
          <app-submit-problem [problem]="action.problem()"/>
        }
      </section>
    }`
})
export class DecisionDetailPageComponent {
  readonly ws=new Workspace();
  readonly action=new Action();
  readonly reason=new FormControl('',{nonNullable:true});
  private readonly service=inject(DtDecisionService);
  private readonly params=toSignal(inject(ActivatedRoute).paramMap,{requireSync:true});
  readonly id=computed(()=>this.params().get('id')!);
  private stream=inject(DtStreamService);
  // Execution is exclusive across revisions. A new head may have no attempts of its own yet.
  readonly data=new View(()=>forkJoin({decision:this.service.get(this.id()),history:this.service.list()}).pipe(
    switchMap(({decision,history})=>from(history).pipe(
      mergeMap(row=>this.service.attempts(row.id),3),
      reduce((all,rows)=>all.concat(rows),[] as Execution[]),
      map(all=>({decision,history,all,attempts:all.filter(row=>row.decision_id===decision.id)}))
    ))
  ),this.id,true);
  readonly active=computed(()=>this.data.value()?.all.find(a=>a.state==='active'));
  constructor(){
    effect(()=>{this.id();this.reason.reset();this.action.problem.set(null);});
  }
  canStart(){
    const d=this.data.value();
    const feed=this.stream.status.value()?.feed;
    return !!(d?.decision.current && d.all.length && !this.active() && this.ws.can('dt.feed.control') &&
      this.data.state()==='ready' && feed && feed.state!=='running' && !feed.pending_id);
  }
  start(){
    const decision_id=this.id(),reason=this.reason.value.trim();
    if (!reason || !this.canStart())return;
    this.ws.confirm('Start another attempt?',this.data.value()!.decision.plan_name+' · '+reason,'Start attempt',
      ()=>this.id()===decision_id && this.canStart(),()=>this.action.run(this.service.start({decision_id,reason}),()=>{
        if(this.id()===decision_id){this.reason.reset();this.data.refresh();}
        this.stream.refresh();
      }));
  }
}
