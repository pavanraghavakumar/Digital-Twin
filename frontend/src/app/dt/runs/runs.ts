import { ObjectiveOutcomePipe } from './objective';
import { Component, ElementRef, OnInit, afterRenderEffect, computed, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { forkJoin, of } from 'rxjs';
import { LabelPipe,XtPipe } from '../api';
import { DtOptionService, Option, Version } from '../options/service';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { RunInputsComponent } from './inputs';
import { Catalog, DtSimulationService, type Run } from './service';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { RunHistoryPagerComponent } from './history-pager';
import { readRunPage, runPage, runPageSizes, type RunPageRequest } from './paging';

@Component({
  selector:'app-run-setup',
  imports:[ReactiveFormsModule,RunInputsComponent,QueryStatusComponent,SubmitProblemComponent],
  template:`
    <section class="panel paper plan-stack" (input)="cancelPending()">
      <h2>Set up a projection</h2>
      <div class="plan-form">
        <label>Option
          <select [formControl]="option" (change)="chooseHead()">
            <option value="">Choose an option</option>
            @for(item of options();track item.id){<option [value]="item.id">{{item.name}}{{item.status==='dismissed'?' · Dismissed':''}}</option>}
          </select>
        </label>
        <label>Option version
          <select [formControl]="version">
            <option value="">Choose a version</option>
            @for(item of versions.value();track item.id){
              <option [value]="item.id">v{{item.version_no}} · {{item.rationale.reason}}</option>
            }
          </select>
        </label>
      </div>
      <app-query-status [view]="versions" label="version history"/>
      @if(selected();as item){
        <div class="notice">
          <strong>{{chosen()?.name}} v{{item.version_no}}</strong> · {{item.plan.length}} activities
          <div class="small-code">{{item.id}}</div>
          @if(item.generated_inputs;as saved){
            <p>The original baseline, objective, time window and staffing limits are available. Check the inputs below before running.</p>
            <button type="button" class="quiet" (click)="inputs().restoreGeneration(saved,true)">Restore generated plan inputs</button>
          }
        </div>
      } @else if(versions.state()==='ready'){<p class="warning">Select a saved option and version. Unavailable choices cannot be submitted.</p>}
      <app-run-inputs purpose="run" [catalog]="catalog()" [initial]="initial" [problem]="submit.problem()"
        [preset]="chosen()?.head?.generated_inputs" [draftKey]="planKey"/>
      <app-submit-problem [problem]="submit.problem()"/>
      <div><button type="button" class="primary" [disabled]="submit.busy() || pending()!==null || (!ready() && !refreshing()) || versions.state()!=='ready' || !selected()" (click)="run()">
        {{submit.busy()?'Submitting…':pending()?'Checking inputs…':'Run projection'}}
      </button></div>
      @if(pending()){
        <div role="status">Waiting for the latest inputs. Changing the form cancels this request.
          <button type="button" class="quiet" (click)="cancelPending()">Cancel request</button>
        </div>
      }
      @if(cancelled()){<p class="warning" role="status">Projection not submitted. Check your inputs and run again.</p>}
    </section>`,
})
export class RunSetupComponent implements OnInit {
  readonly catalog=input.required<Catalog>();
  readonly options=input.required<Option[]>();
  readonly ready=input.required<boolean>();
  readonly refreshing=input(false);
  readonly pending=signal<string|null>(null);
  readonly cancelled=signal(false);
  private readonly params=inject(ActivatedRoute).snapshot.queryParamMap;
  readonly initial=this.params.get('baseline')??'';
  readonly planKey=this.params.has('version')?'/'+this.params.get('version'):'';
  private ws=new Workspace();
  private api=inject(DtSimulationService);
  private library=inject(DtOptionService);
  readonly submit=new Action();
  readonly option=new FormControl('',{nonNullable:true});
  readonly version=new FormControl('',{nonNullable:true});
  readonly inputs=viewChild.required(RunInputsComponent);
  private selectedOption=toSignal(this.option.valueChanges,{initialValue:''});
  readonly versions=new View(()=>this.selectedOption()?this.library.versions(this.selectedOption()):of([] as Version[]),this.selectedOption);
  constructor(){
    // A live update may arrive between pointer-down and click. Keep one
    // intent in this component only, then revalidate the exact selection.
    afterRenderEffect(()=>{
      const intent=this.pending();
      if(!intent || this.refreshing())return;
      untracked(()=>{
        this.cancelPending();
        if(this.ready())this.run(intent);
      });
    });
  }
  cancelPending(){
    if(this.pending()!==null){
      this.pending.set(null);
      this.cancelled.set(true);
    }
  }
  ngOnInit(){
    const saved=this.options().find(o=>o.is_reference) ?? this.options()[0];
    this.option.setValue(this.params.get('option') ?? saved?.id ?? '');
    this.version.setValue(this.params.get('version') ?? this.chosen()?.head.id ?? '');
  }
  chosen(){return this.options().find(item=>item.id===this.option.value);}
  chooseHead(){
    this.version.setValue(this.chosen()?.head.id ?? '');
    this.inputs().restoreGeneration(this.chosen()?.head.generated_inputs);
  }
  selected(){return this.chosen() && this.versions.value()?.find(v=>v.id===this.version.value && v.option_id===this.option.value);}
  run(expected?:string){
    if(this.pending()!==null || this.submit.busy() || !this.ws.can('dt.run.execute'))return;
    const inputs=this.inputs().read();
    const selected=this.selected();
    if(!inputs || !selected || this.versions.state()!=='ready')return;
    const request={...inputs,option_version_id:selected.id};
    const identity=JSON.stringify(request);
    if(expected && expected!==identity)return;
    this.cancelled.set(false);
    if(this.refreshing()){
      this.pending.set(identity);
      return;
    }
    if(!this.ready())return;
    this.submit.run(this.api.queue(request),run=>{
      this.inputs().forget();
      this.ws.go(['runs',run.id]);
    });
  }
}

export function runSummary(rows:readonly Pick<Run,'status'|'objective_met'>[]){
  const completed=rows.filter(row=>row.status==='succeeded');
  const totals:PlanTotal[]=[
    {label:'Successful runs',count:completed.length,icon:'flask'},
    {label:'Objective met',count:completed.filter(row=>row.objective_met===true).length,icon:'checkCircle',tone:'green'},
    {label:'Objective missed',count:completed.filter(row=>row.objective_met===false).length,icon:'clock',tone:'violet'},
    {label:'Failed runs',count:rows.filter(row=>row.status==='failed').length,icon:'alertCircle',tone:'amber'},
  ];
  return {
    totals,
    queued:rows.filter(row=>row.status==='queued').length,
    running:rows.filter(row=>row.status==='running').length,
    unevaluated:completed.filter(row=>row.objective_met==null).length,
  };
}

@Component({
  selector:'app-runs',host:{class:'planning'},
  imports:[RunSetupComponent,ObjectiveOutcomePipe,DatePipe,XtPipe,LabelPipe,EffortPipe,BasisLabelComponent,QueryStatusComponent,RouterLink,PlanTotalsComponent,RunHistoryPagerComponent],
  styles:`
    .history-heading {scroll-margin-block-start:96px;}
    .history-heading h2 {display:flex;align-items:center;gap:9px;}
    app-run-history-pager:first-child {border-bottom:1px solid var(--line);}
    app-run-history-pager:last-child {border-top:1px solid var(--line);}
  `,
  template:`
    <div class="intro"><div><div class="eyebrow">Planning · Simulations</div><h1>Simulation runs</h1>
      <p class="subtitle">Track each run from submission to completion and check its outcome against the objective.</p>
    </div>
      @if((runs.value()?.length ?? 0)>1){<a [routerLink]="ws.link('comparisons')" [queryParams]="ws.query">Compare plans</a>}
    </div>
    @if(ws.can('dt.run.execute')){
      @if(inputs.value();as data) {
        @if(data.catalog.baselines.length && data.options.length && data.catalog.objectives.length) {
          <app-run-setup [catalog]="data.catalog" [options]="data.options" [ready]="inputs.state()==='ready'"
            [refreshing]="inputs.state()==='refreshing'"/>
        } @else {
          <p class="notice">A run needs a saved baseline, an objective and a saved option.
            <a [routerLink]="ws.link('baselines')" [queryParams]="ws.query">Open baselines</a>
            <a [routerLink]="ws.link('options')" [queryParams]="ws.query">Open options</a>
          </p>
        }
      }
      <app-query-status [view]="inputs" label="run setup"/>
    }
    <app-query-status [view]="runs" label="runs"/>
    @if(runs.value()?.length){
      @let stats=summary();
      <app-plan-totals [items]="stats.totals"/>
      @if(stats.queued || stats.running || stats.unevaluated){
        <p class="notice" role="status">{{stats.queued}} queued · {{stats.running}} running · {{stats.unevaluated}} completed without an objective evaluation</p>
      }
    }
    <div class="intro history-heading" #historyHeading>
      <h2 id="history-title" tabindex="-1">Run history @if(runs.value();as list){<span class="view-count">{{list.length}}</span>}</h2>
      <button class="quiet" type="button" [disabled]="runs.busy()" (click)="runs.refresh()">Refresh runs</button>
    </div>
    @if(runs.value();as list){
      @let p=history();
      <section class="panel" aria-labelledby="history-title">
        @if(p.total>smallestSize){
          <app-run-history-pager [state]="p" (pageChange)="navigate($event)"/>
        }
        @for(r of list.slice(p.start,p.end);track r.id){
          <div class="run-row">
            <div class="wide-link"><a [routerLink]="ws.link('runs',r.id)"
              [queryParams]="{generation:ws.scope.generation,page:p.page,pageSize:p.pageSize}">{{r.option_name}} v{{r.version_no}} · {{r.baseline_name}}</a>
              <span><span class="state-pill" [class.attention]="r.status==='failed'" [class.neutral]="r.status!=='succeeded' && r.status!=='failed'">{{r.status | label}}</span> · {{r.created_at | date:'medium'}} local</span></div>
            <app-basis-label basis="projected"/>
            @if(r.status==='succeeded'){ {{r.completion_xt ? (r.completion_xt|xt) : 'No finish'}} · {{r.staff_min|effort}} · {{r.objective_met | objectiveOutcome}} }
            @else { {{r.error_code || r.progress}} }
            <span class="small-code">{{r.id}}</span>
          </div>
        } @empty {
          <div class="plan-empty empty">
            <h3>No runs have been submitted.</h3>
            @if(ws.can('dt.run.execute')){
              <p>Choose a plan version and a baseline, check the objective and time limits, then select Run projection.</p>
            } @else {
              <p>When a planner runs a projection, its status, finish time and objective result appear here.</p>
            }
            <a [routerLink]="ws.link('options')" [queryParams]="ws.query">Review plan options</a>
          </div>
        }
        @if(p.pages>1){
          <app-run-history-pager [state]="p" [footer]="true" (pageChange)="navigate($event,true)"/>
        }
      </section>
    }`,
})
export class RunListPageComponent {
  readonly ws=new Workspace();
  private api=inject(DtSimulationService);
  private options=inject(DtOptionService);
  readonly runs=new View(()=>this.api.runs(),()=>'',true);
  readonly summary=computed(()=>runSummary(this.runs.value() ?? []));
  readonly inputs=new View(()=>this.ws.can('dt.run.execute')?
    forkJoin({catalog:this.api.catalog(),options:this.options.list()}):of(null),()=>'',true);
  private readonly route=inject(ActivatedRoute);
  private readonly router=inject(Router);
  private readonly query=toSignal(this.route.queryParamMap,{requireSync:true});
  private readonly heading=viewChild.required<ElementRef<HTMLElement>>('historyHeading');
  readonly smallestSize=runPageSizes[0]!;
  readonly history=computed(()=>runPage(this.runs.value()?.length??0,readRunPage(this.query())));

  constructor(){
    // Restore the history viewport once when coming back from a result. A live
    // refresh must never pull the user out of the projection setup form.
    let restored=!this.query().has('page');
    afterRenderEffect(()=>{
      if(restored || !this.runs.value() || this.inputs.busy())return;
      restored=true;
      this.scrollToHistory();
    });
  }
  navigate(request:RunPageRequest,fromFooter=false){
    void this.router.navigate([],{
      relativeTo:this.route,queryParams:request,queryParamsHandling:'merge',replaceUrl:true,
    }).then(changed=>{
      if(changed && fromFooter){
        this.heading().nativeElement.querySelector('h2')?.focus({preventScroll:true});
        this.scrollToHistory();
      }
    });
  }
  private scrollToHistory(){
    this.heading().nativeElement.scrollIntoView({block:'start',behavior:'instant'});
  }
}
