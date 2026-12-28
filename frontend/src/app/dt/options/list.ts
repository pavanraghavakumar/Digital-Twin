import { Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { LabelPipe, XtPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, effortChange, timeChange, formatAssumption } from '../planning/state';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { RunInputsComponent } from '../runs/inputs';
import { Catalog, DtSimulationService } from '../runs/service';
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

@Component({
  selector:'app-option-generator',imports:[RunInputsComponent,SubmitProblemComponent,InfeasibleResultComponent],
  template:`
    <section class="panel paper plan-stack">
      <h2>Generate alternatives</h2>
      <app-run-inputs #inputs purpose="generator" [initial]="initial()" [catalog]="catalog()" [problem]="action.problem()"/>
      <div class="actions">
        <button type="button" class="primary" [disabled]="action.busy()" (click)="generate()">{{action.busy()?'Evaluating…':'Generate options'}}</button>
        @if(result()){<button type="button" class="quiet" (click)="revise()">Revise limits</button>}
      </div>
      <app-submit-problem [problem]="action.problem()"/>
      @if(result();as generation){
        <div role="status" class="notice">
          <h3>{{generation.result==='inconclusive'?'Inconclusive':generation.result==='infeasible'?'Infeasible':generation.options.length+' alternatives found'}}</h3>
          <p>Tested {{generation.tested_count}} combinations · {{generation.search_exhaustive?'Exhaustive search':'Bounded search'}}</p>
          @if(generation.result==='inconclusive'){<p>The search stopped before it could establish feasibility. Revise the limits and try again.</p>}
          @if(generation.shortfall;as reason){<app-infeasible-result [shortfall]="reason"/>}
        </div>
      }
    </section>`,
})
export class OptionGeneratorComponent {
  readonly catalog=input.required<Catalog>();
  readonly initial=input('');
  readonly generated=output<Search>();
  readonly inputs=viewChild.required(RunInputsComponent);
  readonly action=new Action();
  readonly result=signal<Search|null>(null);
  private api=inject(DtOptionService);
  private ws=new Workspace();
  private element=inject<ElementRef<HTMLElement>>(ElementRef);
  revise(){this.element.nativeElement.querySelector<HTMLInputElement>('input[formControlName="effort"]')?.focus();}
  generate(){
    const body=this.inputs().read();
    if(!body || this.action.busy() || !this.ws.can('dt.option.edit'))return;
    this.result.set(null);
    this.action.run(this.api.generate(body),result=>{this.result.set(result);this.generated.emit(result);});
  }
}

@Component({
  selector:'app-option-card',imports:[RouterLink,EffortPipe,XtPipe,BasisLabelComponent],
  template:`
    @let item=option(); @let version=item.head; @let why=version.rationale;
    <article class="panel paper plan-stack option-card" [class.selected-card]="item.is_reference">
      <div>
        <div class="wide-link"><h2>{{item.name}} <span class="heading-tag">v{{version.version_no}}</span></h2>
          @if(item.is_reference){<span class="badge">Reference</span>}
          @if(item.status==='dismissed'){<span class="warning">Dismissed</span>}
        </div>
        <p>{{why.reason}}</p>
      </div>
      @if(why.completion_xt || why.staff_min!=null){
        <div class="paired">
          <div class="measure"><app-basis-label basis="projected"/><strong>{{why.completion_xt | xt}}</strong>Finish</div>
          <div class="measure"><span class="soft">Effort</span><strong>{{why.staff_min ?? 'Unknown'}}</strong>staff-minutes · {{why.staff_min|effort:true}}</div>
        </div>
      }
      <div>
        @if(version.evidence;as evidence){
          <p><a [routerLink]="ws.link('baselines')" [queryParams]="{generation:ws.scope.generation,baseline:evidence.baseline_id}">Frozen baseline</a>
            · Objective {{evidence.objective_id}}</p>
          <details><summary>Generation evidence</summary>
            <p>Search {{evidence.generation_id}}</p><p>Baseline SHA-256 {{evidence.baseline_sha256}}</p></details>
        }
        @if(why.reference_version_id){
          <p>{{time(why.delta_min)}} · {{effort(why.delta_staff_min)}}</p>
          <span class="small-code">Reference version {{why.reference_version_id}}</span>
        } @else if(!item.is_reference){<p class="muted">No reference was used for this explanation.</p>}
        @for(change of why.changes;track $index){<p>{{change}}</p>}
        @for(assumption of why.assumptions;track $index){<p><app-basis-label basis="assumed"/> {{formatAssumption(assumption)}}</p>}
      </div>
      <div class="task-sequence">
        @for(step of version.plan;track step.code){
          <p><strong>{{step.code}}</strong> · {{step.staff}} staff · {{step.duration_min ?? 'Mode duration'}} {{step.duration_min?'min':''}}
            @if(step.predecessors.length){ · After {{step.predecessors.join(', ')}}}
          </p>
        }
      </div>
      <div class="actions card-actions">
        <a [routerLink]="ws.link('options',item.id)" [queryParams]="ws.query">Inspect {{item.name}}</a>
        @if(ws.can('dt.run.execute')){
          <a class="cta" [routerLink]="ws.link('runs')" [queryParams]="{generation:ws.scope.generation,option:item.id,version:version.id,baseline:baseline() || null}">
            Evaluate {{item.name}} v{{version.version_no}}
          </a>
        }
      </div>
    </article>`,
})
export class OptionCardComponent {
  readonly formatAssumption=formatAssumption;
  readonly option=input.required<Option>();
  readonly baseline=input('');
  readonly ws=new Workspace();
  readonly time=timeChange;
  readonly effort=effortChange;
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
  imports:[RouterLink,OptionGeneratorComponent,OptionCardComponent,QueryStatusComponent,PlanTotalsComponent],
  template:`
    <div class="intro">
      <div><div class="eyebrow">Planning · Alternatives</div><h1>Plan options</h1>
        <p class="subtitle">Compare activities, staffing and timing against your reference plan.</p>
      </div>
      @if(ws.can('dt.option.edit')){<a class="minor" [routerLink]="ws.link('options','new')" [queryParams]="ws.query">Create option</a>}
    </div>
    @if(list.value()?.length){<app-plan-totals [items]="totals()"/>}
    <div class="plan-stack">
      @if(ws.can('dt.option.edit')){
        <app-query-status [view]="catalog" label="planning inputs"/>
        @if(catalog.value();as data){
          @if(data.baselines.length && data.objectives.length){
            <app-option-generator [catalog]="data" [initial]="initial" (generated)="generated($event)"/>
          } @else {
            <div class="notice">Generation needs a saved baseline and an objective.
              <a [routerLink]="ws.link('baselines')" [queryParams]="ws.query">Open baselines</a>
            </div>
          }
        }
      }
      <div><h2>Saved options @if(list.value();as values){<span class="view-count">{{values.length}}</span>}</h2><app-query-status [view]="list" label="options"/></div>
      @if(list.value();as values){
        @if(values.length && !hasReference(values)){
          <p class="warning">No current reference. Changes against a reference are unavailable.
            @if(ws.can('dt.option.edit')){Create or inspect a candidate and choose Set as reference.}
          </p>
        }
        <div class="plan-grid option-grid">
          @for(option of values;track option.id){<app-option-card [option]="option" [baseline]="baseline()"/>}
          @empty {
            <section class="panel plan-empty">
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
  readonly list=new View(()=>this.service.list(),()=>'',true);
  readonly totals=computed(()=>optionTotals(this.list.value() ?? []));
  hasReference(options:Option[]){return options.some(o=>o.is_reference);}
  generated(result:Search){
    if(result.options.length) this.baseline.set(this.generator()?.inputs().form.controls.baseline_id.value ?? '');
    this.list.refresh();
  }
}
