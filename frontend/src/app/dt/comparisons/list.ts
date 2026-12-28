import { Component, ElementRef, afterRenderEffect, computed, effect, inject, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IconComponent } from '../../shared/icon';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { LabelPipe,XtPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, toggle } from '../planning/state';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { DtComparisonService, type Comparison } from './service';
import { DtSimulationService, Run } from '../runs/service';
import { matchingPlans } from '../runs/selection';

export function searchRuns(rows:Run[],term:string){
  const q=term.trim().toLowerCase();
  if(!q)return rows;
  return rows.filter(r=>[r.option_name,r.baseline_name,r.objective_name,r.id,r.status,'v'+r.version_no]
    .some(value=>value?.toLowerCase().includes(q)));
}

export function comparisonSummary(rows:readonly Comparison[]){
  const runs=new Set<string>();
  const cards=rows.map(row=>{
    for(const item of row.runs)runs.add(item.run_id);
    return {
      row,
      reference:row.runs.find(item=>item.run_id===row.reference_run_id)?.plan_name,
      mixed:row.runs.some(item=>!item.matched),
    };
  });
  // Conditions are relative to each comparison's own reference. A projection can
  // legitimately appear in several comparisons, but counts once in Distinct runs.
  const mixed=cards.filter(card=>card.mixed).length;
  const totals:PlanTotal[]=[
    {label:'Saved comparisons',count:rows.length,icon:'panel'},
    {label:'Distinct runs',count:runs.size,icon:'flask',tone:'violet'},
    {label:'All inputs matched',count:rows.length-mixed,icon:'checkCircle',tone:'green'},
    {label:'Mixed inputs',count:mixed,icon:'alertCircle',tone:'amber'},
  ];
  return {cards,totals};
}

@Component({
  selector:'app-comparison-list',host:{class:'planning'},
  styleUrl:'./list.css',
  imports:[DatePipe,RouterLink,CdkConnectedOverlay,CdkOverlayOrigin,IconComponent,XtPipe,LabelPipe,ReactiveFormsModule,
    QueryStatusComponent,SubmitProblemComponent,FieldErrorComponent,PlanTotalsComponent],
  template:`
    <div class="intro">
      <div><div class="eyebrow">Planning · Saved evidence</div><h1>Compare results</h1>
        <p class="subtitle">Compare completion times, staff effort and objective results across saved runs.</p>
      </div>
      <a [routerLink]="ws.link('runs')" [queryParams]="ws.query">All runs</a>
    </div>
    <app-query-status [view]="list" label="comparisons"/>
    @if(list.value();as rows){
      @if(rows.length){<app-plan-totals [items]="summary().totals"/>}
      <div class="plan-grid">
        @for(card of summary().cards;track card.row.id){
          @let row=card.row;
          <article class="panel paper comparison-card">
            <h2>
              <a [routerLink]="ws.link('comparisons',row.id)" [queryParams]="ws.query">
                <span>{{row.name}}</span><app-icon name="arrow"/>
              </a>
            </h2>
            <div class="wide-link">
              @if(card.reference){<span>Reference · <strong>{{card.reference}}</strong></span>}
              <span class="state-pill" [class.attention]="card.mixed">{{card.mixed?'Mixed inputs':'Inputs matched'}}</span>
            </div>
            <p class="soft">
              <span class="badge">{{row.runs.length}} {{row.runs.length===1?'projection':'projections'}}</span>
              <span>{{row.created_by}}</span>
              <time [attr.datetime]="row.created_at">{{row.created_at|date:'medium'}} local</time>
            </p>
          </article>
        } @empty {
          <section class="panel plan-empty">
            <h2>No comparisons have been saved.</h2>
            @if(ws.can('dt.run.execute')){
              <p>Use the same baseline, objective and limits for each plan to compare ranked results. Runs with different inputs stay unranked.</p>
            } @else {
              <p>A planner can save a comparison. Open All runs to review individual projections and their assumptions.</p>
            }
          </section>
        }
      </div>
    }
    @if(ws.can('dt.run.execute')){
      <div class="intro"><h2>Compare saved runs</h2></div>
      <app-query-status [view]="runs" label="runs"/>
      @if(runs.value();as values){
        @if(!hasReferencePair()){
          <p class="notice" role="status">A comparison needs two completed runs, including a successful reference.
            <a [routerLink]="ws.link('runs')" [queryParams]="ws.query">Review simulation runs</a>
          </p>
        }
        <form class="panel paper plan-stack" [formGroup]="form" (ngSubmit)="save()">
          <label>Comparison name<input formControlName="name" maxlength="128" required/>
            <app-field-error [control]="form.controls.name" name="name" [problem]="submit.problem()" hint="Name this comparison."/>
          </label>
          @if(unavailable().length){
            <div class="notice" role="alert">
              These selected runs cannot be compared. Remove them or wait for the results to finish.
              @for(id of unavailable();track id){<span class="small-code">{{id}}</span>}
              <button type="button" class="quiet" (click)="removeUnavailable()" [disabled]="runs.state()!=='ready'">Remove unavailable runs</button>
            </div>
          }
          @if(prefill()){<p class="notice" role="status">{{prefill()}}</p>}
          <div class="run-fields">
          <div class="run-picker">
            <div class="run-label">
              <label id="include-runs" for="choose-runs">Include runs</label>
              <span class="total" id="run-total">{{values.length}} total</span>
            </div>
            @let count=form.controls.run_ids.value.length;
            <button #trigger cdkOverlayOrigin #origin="cdkOverlayOrigin" type="button" id="choose-runs"
              [disabled]="!values.length" class="choose-runs" aria-haspopup="dialog"
              [attr.aria-expanded]="pickerOpen()" [attr.aria-controls]="pickerOpen()?'run-picker-panel':null"
              aria-labelledby="include-runs chosen-count" aria-describedby="run-total run-hint"
              (click)="pickerOpen()?closePicker():openPicker()" (keydown.arrowdown)="$event.preventDefault();openPicker()">
              <app-icon name="layers"/>
              <span id="chosen-count">{{count ? count+(count===1?' run selected':' runs selected') : values.length?'Choose runs':'No runs yet'}}</span>
              <app-icon name="up" class="chevron"/>
            </button>
            <p class="soft" id="run-hint">{{values.length?'Select 2–100 completed runs.':'Submit at least two runs before saving a comparison.'}}</p>
            @if(values.length){
              <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="origin"
                [cdkConnectedOverlayOpen]="pickerOpen()" [cdkConnectedOverlayPositions]="positions"
                [cdkConnectedOverlayWidth]="pickerOpen()?trigger.offsetWidth:0"
                [cdkConnectedOverlayPush]="true" [cdkConnectedOverlayViewportMargin]="10"
                [cdkConnectedOverlayDisableClose]="true" (overlayOutsideClick)="closePicker(false)"
                (overlayKeydown)="pickerKey($event)" (detach)="closePicker(false)">
                @let shown=visibleRuns(values);
                <div class="picker-panel" id="run-picker-panel" role="dialog" aria-label="Choose comparison runs">
                  <div class="find-run">
                    <app-icon name="search"/>
                    <input #search type="search" aria-label="Find a run" placeholder="Plan, baseline, status or ID"
                      autocomplete="off" [value]="term()" (input)="term.set(search.value);choices.scrollTop=0"/>
                    @if(term()){
                      <button type="button" aria-label="Clear search" (click)="term.set('');search.focus();choices.scrollTop=0"><app-icon name="close"/></button>
                    }
                  </div>
                  <div class="picker-tools">
                    <span role="status">{{shown.length}} of {{values.length}} shown · {{count}} selected</span>
                    <button type="button" [attr.aria-pressed]="selectedOnly()" (click)="selectedOnly.set(!selectedOnly());choices.scrollTop=0">Selected only</button>
                  </div>
                  @if(count>=100){<p class="limit" role="status">100 runs selected. Remove a run to add another.</p>}
                  <div #choices class="run-choices" role="region" aria-label="Available projections" tabindex="0">
                    @for(r of shown;track r.id){
                      <label class="run-choice">
                        <input type="checkbox" [checked]="selected(r)" [disabled]="!canToggle(r)" (change)="choose(r)"/>
                        <span class="choice-info">
                          <span class="choice-heading">
                            <strong>{{r.option_name}} v{{r.version_no}}</strong>
                            <span [class.success]="r.status==='succeeded'">{{r.status|label}}@if(r.completion_xt){ · {{r.completion_xt|xt}}}</span>
                          </span>
                          <span>{{r.baseline_name}} · {{r.created_at|date:'medium'}} local</span>
                          <span class="run-id">{{r.id}}</span>
                        </span>
                      </label>
                    } @empty {
                      <p class="no-matches">{{selectedOnly() && !count?'No runs selected. Turn off Selected only to see all runs.':'No runs match this search.'}}</p>
                    }
                  </div>
                  <div class="picker-footer">
                    <button type="button" class="quiet" [disabled]="!count" (click)="clearSelection();search.focus()">Clear selection</button>
                    <button #done type="button" class="primary" (click)="closePicker()">Done</button>
                  </div>
                </div>
              </ng-template>
            }
          </div>
          <label>Reference run
            <select #reference formControlName="reference_run_id" required>
              <option value="">Choose a successful included run</option>
              @for(r of values;track r.id){
                @if(selected(r) && r.status==='succeeded'){
                  <option [value]="r.id">{{r.option_name}} v{{r.version_no}} · {{r.baseline_name}} · {{r.id}}</option>
                }
              }
            </select>
            <app-field-error [control]="form.controls.reference_run_id" name="reference_run_id" [problem]="submit.problem()" hint="Select a successful run as the reference."/>
          </label>
          </div>
          @if(form.controls.run_ids.touched && !valid()){<p role="alert" class="field-error">Select 2–100 completed runs and choose a successful reference.</p>}
          <app-submit-problem [problem]="submit.problem()"/>
          <div><button type="submit" class="primary" [disabled]="!hasReferencePair() || submit.busy() || runs.state()!=='ready'">Save comparison</button></div>
        </form>
      }
    }`,
})
export class ComparisonListPageComponent {
  readonly ws=new Workspace();
  private host=inject<ElementRef<HTMLElement>>(ElementRef);
  readonly term=signal('');
  readonly pickerOpen=signal(false);
  readonly selectedOnly=signal(false);
  private readonly search=viewChild<ElementRef<HTMLInputElement>>('search');
  private readonly trigger=viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly overlay=viewChild(CdkConnectedOverlay);
  private readonly reference=viewChild<ElementRef<HTMLSelectElement>>('reference');
  private readonly done=viewChild<ElementRef<HTMLButtonElement>>('done');
  private readonly choices=viewChild<ElementRef<HTMLElement>>('choices');
  readonly positions:ConnectedPosition[]=[
    {originX:'start',originY:'bottom',overlayX:'start',overlayY:'top',offsetY:6},
    {originX:'start',originY:'top',overlayX:'start',overlayY:'bottom',offsetY:-6},
  ];
  private api=inject(DtComparisonService);
  private simulation=inject(DtSimulationService);
  private params=inject(ActivatedRoute).snapshot.queryParamMap;
  private initial=this.params.get('run');
  private match=this.params.get('match')==='plans' && !!this.initial;
  readonly prefill=signal('');
  readonly list=new View(()=>this.api.list(),()=>'',true);
  readonly summary=computed(()=>comparisonSummary(this.list.value() ?? []));
  readonly runs=new View(()=>this.simulation.runs(),()=>'',true);
  readonly hasReferencePair=computed(()=>{
    const rows=this.runs.value()??[];
    return rows.some(row=>row.status==='succeeded') &&
      rows.filter(row=>row.status==='succeeded'||row.status==='failed').length>=2;
  });
  readonly submit=new Action();
  readonly form=inject(FormBuilder).nonNullable.group({
    name:['',[...requiredText,Validators.maxLength(128)]],
    reference_run_id:['',Validators.required],
    run_ids:[this.initial?[this.initial]:[] as string[]],
  });
  private forget=this.ws.draft('comparison-'+(this.match?'plans-':'')+(this.initial??''),this.form);
  constructor(){
    afterRenderEffect(cleanup=>{
      const search=this.search()?.nativeElement;
      const trigger=this.trigger()?.nativeElement;
      const panel=this.overlay()?.overlayRef;
      if(!search || !trigger || !panel)return;
      search.focus({preventScroll:true});
      // The form can change columns while the panel is open, including on sidebar resize.
      const sizing=new ResizeObserver(()=>{
        if(!panel.hasAttached())return;
        panel.updateSize({width:trigger.offsetWidth});
        panel.updatePosition();
      });
      sizing.observe(trigger);
      cleanup(()=>sizing.disconnect());
    });
    // Seed only on first load. Subsequent feed updates must preserve manual edits and drafts.
    let seeded=false;
    effect(()=>{
      const rows=this.runs.value();
      if(!this.match || !rows || seeded)return;
      seeded=true;
      if(this.form.dirty)return;
      const anchor=rows.find(row=>row.id===this.initial);
      const matched=matchingPlans(rows,anchor);
      if(!anchor || matched.length<2){
        this.prefill.set('No matching alternative was found. Check the available runs before comparing.');
        return;
      }
      const selected=matched.slice(0,100);
      this.form.patchValue({run_ids:selected.map(row=>row.id),reference_run_id:anchor.id},{emitEvent:false});
      this.prefill.set('Started with '+selected.length+' of '+matched.length+' matching plan versions. Review the selection and reference before saving.');
    });
  }
  openPicker(){
    if(this.runs.value()?.length)this.pickerOpen.set(true);
  }
  closePicker(restoreFocus=true){
    this.pickerOpen.set(false);
    this.term.set('');
    this.selectedOnly.set(false);
    if(restoreFocus)this.trigger()?.nativeElement.focus();
  }
  pickerKey(event:KeyboardEvent){
    const search=this.search()?.nativeElement;
    if(event.key==='Escape'||(event.key==='Tab' && event.shiftKey && event.target===search)){
      event.preventDefault();
      this.closePicker();
    }else if(event.key==='Tab' && !event.shiftKey && event.target===this.done()?.nativeElement){
      event.preventDefault();
      this.closePicker(false);
      this.reference()?.nativeElement.focus();
    }else if(event.key==='ArrowDown' || event.key==='ArrowUp'){
      const inputs=this.choices()?.nativeElement.querySelectorAll<HTMLInputElement>('input:enabled');
      if(!inputs?.length)return;
      const index=Array.from(inputs).findIndex(input=>input===event.target);
      if(index<0 && event.target!==search)return;
      event.preventDefault();
      const next=index+(event.key==='ArrowDown'?1:-1);
      if(next<0)search?.focus();
      else inputs[Math.min(next,inputs.length-1)]?.focus();
    }
  }
  visibleRuns(values:Run[]){
    const rows=searchRuns(values,this.term());
    return this.selectedOnly()?rows.filter(run=>this.selected(run)):rows;
  }
  selected(run:Run){return this.form.controls.run_ids.value.includes(run.id);}
  canToggle(run:Run){
    return (run.status==='failed'||run.status==='succeeded') &&
      (this.selected(run)||this.form.controls.run_ids.value.length<100);
  }
  clearSelection(){
    this.form.patchValue({run_ids:[],reference_run_id:''});
    this.selectedOnly.set(false);
  }
  choose(run:Run){
    if(!this.canToggle(run))return;
    const control=this.form.controls.run_ids;
    control.setValue(toggle(control.value,run.id));
    if(!this.selected(run) && run.id===this.form.controls.reference_run_id.value)this.form.controls.reference_run_id.reset();
  }
  unavailable(){
    return this.form.controls.run_ids.value.filter(id=>!this.runs.value()?.some(r=>r.id===id &&
      (r.status==='succeeded' || r.status==='failed')));
  }
  removeUnavailable(){
    const unavailable=new Set(this.unavailable());
    const {run_ids,reference_run_id}=this.form.getRawValue();
    this.form.patchValue({run_ids:run_ids.filter(id=>!unavailable.has(id)),
      reference_run_id:unavailable.has(reference_run_id)?'':reference_run_id});
    this.host.nativeElement.querySelector<HTMLSelectElement>('[formControlName="reference_run_id"]')?.focus();
  }
  valid(){
    const {run_ids,reference_run_id}=this.form.getRawValue();
    return run_ids.length>=2 && run_ids.length<=100 && new Set(run_ids).size===run_ids.length &&
      run_ids.includes(reference_run_id) && !this.unavailable().length &&
      this.runs.value()?.some(r=>r.id===reference_run_id && r.status==='succeeded');
  }
  save(){
    this.form.markAllAsTouched();
    if(!this.ws.can('dt.run.execute') || this.runs.state()!=='ready' || this.submit.busy())return;
    if(this.form.invalid || !this.valid()){
      if(this.form.controls.name.invalid)this.host.nativeElement.querySelector<HTMLInputElement>('[formControlName="name"]')?.focus();
      else if(this.form.controls.run_ids.value.length<2)this.openPicker();
      else this.reference()?.nativeElement.focus();
      return;
    }
    const body=this.form.getRawValue();
    this.submit.run(this.api.create({...body,name:body.name.trim()}),result=>{
      this.forget();
      this.ws.go(['comparisons',result.id]);
    });
  }
}
