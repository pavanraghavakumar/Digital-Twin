import { AfterViewInit, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { IconComponent } from '../../shared/icon';
import { LabelPipe, XtPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, effortChange, exerciseElapsed, timeChange, formatAssumption } from '../planning/state';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { RunInputsComponent } from '../runs/inputs';
import { Catalog, DtSimulationService, type Inputs, type Objective } from '../runs/service';
import { type Evaluations, VersionActionsComponent, versionKey, watchEvaluations } from './evaluation';
import { sequence, simulationChart } from './activity-chart';
import { DtOptionService, Option, Search, Shortfall } from './service';

@Component({
  selector:'app-infeasible-result',imports:[LabelPipe],
  template:`@if(shortfall();as reason){
    <div class="measure">
      <h3>{{reason.constraint | label}}</h3>
      <p>{{reason.message}}</p>
      <p>Required {{reason.need ?? 'undetermined'}} · Available {{reason.available ?? 'unknown'}} · Shortfall {{reason.difference ?? 'undetermined'}}</p>
      @if(reason.blocked_records.length){<p>Blocked by {{reason.blocked_records.join(', ')}}</p>}
      <p>{{reason.minimum_verified?'Verified minimum':'Minimum relaxation undetermined'}}</p>
      @if(reason.example?.length) {
        <details><summary>Feasible example after relaxation</summary>
          @for(step of reason.example;track step.code){<p>{{step.code}} · {{step.staff}} staff · After {{step.predecessors.join(', ') || 'none'}}</p>}
        </details>
      }
    </div>
  }`,
})
export class InfeasibleResultComponent {readonly shortfall=input.required<Shortfall>();}

// Saved generator inputs use the effective deadline and staff limits. An
// omitted limit in the form resolves to its objective's current default.
export function alreadyGenerated(options:readonly Option[],inputs:Inputs,objective:Objective){
  const reference=options.find(option=>option.is_reference)?.head.id ?? null;
  return options.some(option=>{
    const {generated_inputs:saved,evidence}=option.head;
    return saved && evidence && evidence.reference_version_id===reference &&
      saved.baseline_id===inputs.baseline_id && saved.objective_id===inputs.objective_id &&
      Date.parse(saved.horizon_xt)===Date.parse(inputs.horizon_xt) &&
      Date.parse(saved.deadline_xt??objective.deadline_xt)===Date.parse(inputs.deadline_xt??objective.deadline_xt) &&
      saved.max_staff_min===(inputs.max_staff_min??objective.max_staff_min) &&
      saved.max_concurrent_staff===(inputs.max_concurrent_staff??objective.max_concurrent_staff);
  });
}

@Component({
  selector:'app-option-generator',imports:[RunInputsComponent,SubmitProblemComponent,InfeasibleResultComponent],
  styles:`
    fieldset.inputs {margin:0;padding:0;border:0;}
    .result {display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;}
    .result p {margin:0;font-size:14px;color:var(--muted);}
  `,
  template:`
    <section class="panel paper plan-stack">
      <h2>Generate alternatives</h2>
      <fieldset class="inputs" [disabled]="action.busy()">
        <legend class="sr-only">Generation settings</legend>
        <app-run-inputs purpose="generator" [initial]="initial()" [catalog]="catalog()" [problem]="action.problem()"/>
      </fieldset>
      <app-submit-problem [problem]="action.problem()"/>
      @let existing=alreadySaved();
      @if(result();as generation){
        <div role="status" class="notice">
          <div class="result">
            @if(generation.result==='feasible'){
              <h3 class="good">Generated and saved {{generation.options.length}} {{generation.options.length===1?'option':'options'}}</h3>
            } @else {<h3>{{generation.result==='inconclusive'?'Inconclusive':'Infeasible'}}</h3>}
            <p>Tested {{generation.tested_count}} combinations · {{generation.search_exhaustive?'Exhaustive search':'Bounded search'}}</p>
          </div>
          @if(generation.result==='inconclusive'){<p>The search stopped before it could establish feasibility. Revise the limits and try again.</p>}
          @if(generation.shortfall;as reason){<app-infeasible-result [shortfall]="reason"/>}
        </div>
      } @else if(existing){
        <p class="secondary" role="status">Options were already generated with these settings. Regenerating saves another set.</p>
      }
      <div class="actions">
        @if(result();as generation){
          @if(generation.options.length){<button type="button" class="primary" (click)="review.emit()">View saved options</button>}
          <button type="button" class="quiet" (click)="revise()">Revise limits</button>
        } @else if(existing){
          <button type="button" class="primary" (click)="review.emit()">View saved options</button>
          <button type="button" class="quiet" [disabled]="action.busy()" (click)="revise()">Revise limits</button>
          <button type="button" class="quiet" [disabled]="action.busy() || !ready()" (click)="generate(true)">{{action.busy()?'Generating…':'Regenerate options'}}</button>
        } @else {
          <button type="button" class="primary" [disabled]="action.busy() || !ready()" (click)="generate()">{{action.busy()?'Generating…':'Generate options'}}</button>
        }
      </div>
    </section>`,
})
export class OptionGeneratorComponent implements AfterViewInit {
  readonly catalog=input.required<Catalog>();
  readonly options=input<readonly Option[]>([]);
  readonly ready=input(true);
  readonly initial=input('');
  readonly generated=output<Search>();
  readonly review=output<void>();
  readonly inputs=viewChild(RunInputsComponent);
  readonly action=new Action();
  readonly result=signal<Search|null>(null);
  private api=inject(DtOptionService);
  private ws=new Workspace();
  private element=inject<ElementRef<HTMLElement>>(ElementRef);
  ngAfterViewInit(){
    this.inputs()?.form.valueChanges.pipe(takeUntilDestroyed(this.ws.destroy)).subscribe(()=>{
      this.result.set(null);
      this.action.problem.set(null);
    });
  }
  focus(){this.element.nativeElement.querySelector<HTMLSelectElement>('select')?.focus();}
  revise(){this.element.nativeElement.querySelector<HTMLInputElement>('input[formControlName="effort"]')?.focus();}
  alreadySaved(){
    const form=this.inputs(),body=form?.preview(),objective=form?.objective();
    return !!body && !!objective && alreadyGenerated(this.options(),body,objective);
  }
  generate(regenerate=false){
    if(!this.ready() || this.result() || this.action.busy() || !this.ws.can('dt.option.edit') || this.alreadySaved()!==regenerate)return;
    const body=this.inputs()?.read();
    if(!body)return;
    this.action.run(this.api.generate(body),result=>{this.result.set(result);this.generated.emit(result);});
  }
}

// These are per-activity ranges from the saved version. They never imply
// a completion time or an effort projection for an unevaluated plan.
export function activityRange(values:readonly (number|null|undefined)[]):string|null {
  if(!values.length)return null;
  let min=Infinity,max=-Infinity;
  for(const value of values){
    if(value==null)return null;
    min=Math.min(min,value);
    max=Math.max(max,value);
  }
  return min===max?String(min):min+'–'+max;
}

function planTimeline({id,head}:Option,history?:Evaluations,selected='',starts?:ReadonlyMap<string,string>){
  const latest=history?.state==='ready' && head.option_id===id
    ?history.versions.get(versionKey(id,head.id,head.version_no))?.latest:undefined;
  const baseline=head.evidence?.baseline_id || selected;
  if(latest && (!baseline || latest.baseline_id===baseline)){
    const saved=simulationChart(head.plan,latest);
    if(saved)return {...saved,start:latest.baseline_xt,finish:latest.completion_xt,simulated:true};
  }
  const planned=sequence(head.plan);
  if(!planned)return null;
  const start=head.evidence && starts?.get(head.evidence.baseline_id);
  return {...planned,start,finish:head.rationale.completion_xt,simulated:false};
}

@Component({
  selector:'app-option-card',imports:[RouterLink,EffortPipe,XtPipe,BasisLabelComponent,IconComponent,VersionActionsComponent],
  templateUrl:'./card.html',
  styleUrl:'./card.css',
})
export class OptionCardComponent {
  readonly formatAssumption=formatAssumption;
  readonly option=input.required<Option>();
  readonly baseline=input('');
  readonly history=input<Evaluations>();
  readonly names=input<ReadonlyMap<string,string>>();
  readonly timelines=input<ReadonlyMap<string,ReturnType<typeof planTimeline>>>();
  readonly scale=input(0);
  readonly ws=new Workspace();
  readonly time=timeChange;
  readonly effort=effortChange;
  readonly expanded=signal(false);
  readonly chart=computed(()=>this.timelines()?.has(this.option().id)
    ?this.timelines()!.get(this.option().id)
    :planTimeline(this.option(),this.ws.can('dt.exercise.read')?this.history():undefined,this.baseline()));
  readonly factor=computed(()=>{
    const total=this.chart()?.total??0;
    return total && this.scale()>total ? total/this.scale() : 1;
  });
  readonly elapsed=exerciseElapsed;
  readonly durations=computed(()=>activityRange(this.option().head.plan.map(step=>step.duration_min)));
  readonly staffing=computed(()=>activityRange(this.option().head.plan.map(step=>step.staff)));
}

export function optionTotals(rows:readonly Option[]):PlanTotal[]{
  return [
    {label:'Candidate plans',count:rows.filter(row=>row.status==='candidate').length,icon:'layers'},
    {label:'Generated plans',count:rows.filter(row=>row.generation_id!=null).length,icon:'sliders',tone:'green'},
    {label:'Revised plans',count:rows.filter(row=>row.head.version_no>1).length,icon:'edit',tone:'violet'},
    {label:'Dismissed plans',count:rows.filter(row=>row.status==='dismissed').length,icon:'disabled',tone:'amber'},
  ];
}

@Component({
  selector:'app-option-list',host:{class:'planning'},
  imports:[RouterLink,OptionGeneratorComponent,OptionCardComponent,QueryStatusComponent,IconComponent,PlanTotalsComponent],
  styles:`
    .saved {display:grid;gap:12px;margin-bottom:14px;container-type:inline-size;}
    .saved h2 {scroll-margin-top:120px;margin:0;}
    .saved-title,.scale {display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;}
    .scale {gap:6px;padding:5px 10px;border-radius:8px;color:#415d74;background:#eaf0f6;font-size:13px;--icon-size:16px;}
    .scale strong {font-weight:650;color:var(--ink);font-variant-numeric:tabular-nums;}
    .saved button {padding-inline:12px;--icon-size:17px;}
    .saved app-query-status {margin:0;}
    @container (max-width:740px){
      .saved .actions {width:100%;justify-content:space-between;}
    }
  `,
  template:`
    <div class="intro">
      <div><div class="eyebrow">Planning · Alternatives</div><h1>Plan options</h1>
      </div>
      @if(ws.can('dt.option.edit')){
        <div class="actions">
          @if(generator();as form){
            <button type="button" class="quiet" (click)="form.focus()"><app-icon name="sliders"/> Generate alternatives</button>
          }
          <a class="cta" [routerLink]="ws.link('options','new')" [queryParams]="ws.query">Create option</a>
        </div>
      }
    </div>
    <div class="saved">
      <div class="wide-link">
        <div class="saved-title">
          <h2 #heading tabindex="-1">Saved options @if(list.value();as values){<span class="view-count">{{values.length}}</span>}</h2>
          @if(scale()>0){<span class="scale"><app-icon name="clock"/> Timeline scale <strong>0–{{scale()}} min</strong></span>}
        </div>
        <div class="actions">
          <app-query-status [view]="list" label="options"/>
          <button type="button" class="outline" (click)="evaluations.view.refresh()" [disabled]="evaluations.view.busy()">
            <app-icon name="refresh"/> Refresh runs
          </button>
        </div>
      </div>
      @if(evaluations.view.problem()){<app-query-status [view]="evaluations.view" label="run status"/>}
    </div>
    @if(list.value()?.length){<app-plan-totals [items]="totals()"/>}
    <div class="plan-stack">
      @if(list.value();as values){
        @if(values.length && !hasReference(values)){
          <p class="warning">No current reference. Changes against a reference are unavailable.
            @if(ws.can('dt.option.edit')){Create or inspect a candidate and choose Set as reference.}
          </p>
        }
        <div class="panel saved-options">
          @for(option of values;track option.id){
            <app-option-card [option]="option" [baseline]="option.head.evidence?.baseline_id || baseline()" [history]="evaluations.snapshot()"
              [names]="activityNames()" [timelines]="timelines()" [scale]="scale()"/>
          }
          @empty {
            <section class="plan-empty">
              <h2>No options have been saved.</h2>
              @if(ws.can('dt.option.edit')){
                <p>Choose Create option to set staffing and activity order, or generate alternatives from a baseline.</p>
              } @else {
                <p>When a planner saves an option, you can inspect its activities, staffing and supporting evidence here.</p>
              }
              <a [routerLink]="ws.link('baselines')" [queryParams]="ws.query">Review baseline evidence</a>
            </section>
          }
        </div>
      }
      @if(ws.can('dt.option.edit')){
        @if(catalog.value();as data){
          @if(data.baselines.length && data.objectives.length){
            <app-option-generator [catalog]="data" [initial]="initial" [options]="list.value()??[]"
              [ready]="list.state()==='ready' && catalog.state()==='ready'" (generated)="generated($event)" (review)="heading.focus()"/>
          } @else {
            <div class="notice">Generation needs a saved baseline and an objective.
              <a [routerLink]="ws.link('baselines')" [queryParams]="ws.query">Open baselines</a>
            </div>
          }
        }
        <app-query-status [view]="catalog" label="planning inputs"/>
      }
    </div>`,
})
export class OptionListPageComponent {
  readonly ws=new Workspace();
  readonly initial=inject(ActivatedRoute).snapshot.queryParamMap.get('baseline') ?? '';
  readonly baseline=signal(this.initial);
  private service=inject(DtOptionService);
  private simulation=inject(DtSimulationService);
  readonly generator=viewChild(OptionGeneratorComponent);
  readonly catalog=new View(()=>this.simulation.catalog(),()=>'',true);
  readonly starts=computed(()=>new Map(this.catalog.value()?.baselines.map(row=>[row.id,row.baseline_xt])));
  readonly activityNames=computed(()=>new Map(this.catalog.value()?.templates.map(row=>[row.code,row.name])));
  readonly list=new View(()=>this.service.list(),()=>'',true);
  readonly evaluations=watchEvaluations(this.ws);
  readonly timelines=computed(()=>{
    const history=this.ws.can('dt.exercise.read')?this.evaluations.snapshot():undefined;
    return new Map((this.list.value()??[]).map(item=>[item.id,planTimeline(item,history,this.baseline(),this.starts())]));
  });
  readonly scale=computed(()=>{
    let longest=0;
    for(const chart of this.timelines().values())longest=Math.max(longest,chart?.total??0);
    return Math.ceil(longest);
  });
  readonly totals=computed(()=>optionTotals(this.list.value() ?? []));
  hasReference(options:Option[]){return options.some(o=>o.is_reference);}
  generated(result:Search){
    if(result.options.length) this.baseline.set(this.generator()?.inputs()?.form.controls.baseline_id.value ?? '');
    this.list.refresh();
  }
}
