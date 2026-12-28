import { Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { IconComponent } from '../../shared/icon';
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

@Component({
  selector:'app-option-card',imports:[RouterLink,EffortPipe,XtPipe,BasisLabelComponent,IconComponent],
  templateUrl:'./card.html',
  styleUrl:'./card.css',
})
export class OptionCardComponent {
  readonly formatAssumption=formatAssumption;
  readonly option=input.required<Option>();
  readonly baseline=input('');
  readonly ws=new Workspace();
  readonly time=timeChange;
  readonly effort=effortChange;
  readonly expanded=signal(false);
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
      <div class="wide-link">
        <h2>Saved options @if(list.value();as values){<span class="view-count">{{values.length}}</span>}</h2>
        <app-query-status [view]="list" label="options"/>
      </div>
      @if(list.value();as values){
        @if(values.length && !hasReference(values)){
          <p class="warning">No current reference. Changes against a reference are unavailable.
            @if(ws.can('dt.option.edit')){Create or inspect a candidate and choose Set as reference.}
          </p>
        }
        <div class="panel saved-options">
          @for(option of values;track option.id){<app-option-card [option]="option" [baseline]="baseline()"/>}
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
