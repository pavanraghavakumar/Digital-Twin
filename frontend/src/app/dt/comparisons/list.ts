import { ExerciseArenaComponent } from '../run-playback/exercise-arena';
import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { SelectionPickerComponent, type PickerSettings } from '../planning/selection-picker';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IconComponent } from '../../shared/icon';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { LabelPipe,XtPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, toggle } from '../planning/state';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { DtComparisonService, type Comparison } from './service';
import { DtSimulationService, Run } from '../runs/service';
import { matchingPlans } from '../runs/selection';

// A study link pins specific projections. A later run of the same version
// must not silently replace the evidence selected in the study.
export function pairedRuns(rows:Run[],anchor:Run|undefined,peers:string|null){
  if(peers===null)return matchingPlans(rows,anchor);
  const ids=peers.split(',');
  if(!anchor||ids.length>99||ids.includes(anchor.id)||new Set(ids).size!==ids.length||ids.includes(''))return [];
  const requested=new Set(ids);
  const selected=matchingPlans(rows.filter(row=>requested.has(row.id)),anchor);
  return selected.length===ids.length+1?selected:[];
}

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
  styleUrls:['./list.css','../planning/picker-choice.css'],
  imports:[ExerciseArenaComponent,DatePipe,NgTemplateOutlet,RouterLink,SelectionPickerComponent,IconComponent,XtPipe,LabelPipe,ReactiveFormsModule,
    QueryStatusComponent,SubmitProblemComponent,FieldErrorComponent,PlanTotalsComponent],
  template:`
    <div class="intro">
      <div><div class="eyebrow">Planning · Saved evidence</div><h1>Compare results</h1>
      </div>
      <a [routerLink]="ws.link('runs')" [queryParams]="ws.query">All runs</a>
    </div>
    @if(initial && ws.can('dt.run.execute')){<ng-container [ngTemplateOutlet]="composer"/>}
    @if(!initial){<app-exercise-arena/>}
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
    @if(!initial && ws.can('dt.run.execute')){<ng-container [ngTemplateOutlet]="composer"/>}
    <ng-template #composer>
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
          @if(prefill() && !form.dirty){<p class="notice" role="status">{{prefill()}}</p>}
          @if(initial && form.controls.run_ids.value.length && form.controls.run_ids.value.length<=6){
            <div class="pair-preview" aria-label="Selected plans">
              @for(r of values;track r.id){
                @if(selected(r)){
                  <div [class.reference]="r.id===form.controls.reference_run_id.value">
                    <strong>{{r.option_name}} v{{r.version_no}}</strong>
                    @if(r.id===form.controls.reference_run_id.value){<span class="badge">Reference</span>}
                    <span>{{r.completion_xt?(r.completion_xt|xt):'No finish'}} · {{r.staff_min??'—'}} staff-min</span>
                  </div>
                }
              }
            </div>
          }
          <div class="run-fields">
          <app-selection-picker #picker [settings]="runSettings" [items]="values"
            [selected]="form.controls.run_ids.value" [nextControl]="reference" (clear)="clearSelection()"
            [hint]="values.length?'Select 2–100 completed runs.':'Submit at least two runs before saving a comparison.'">
            <ng-template>
              @for(r of picker.visible();track r.id){
                <label class="picker-choice">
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
              }
            </ng-template>
          </app-selection-picker>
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
          <div><button type="submit" class="primary" [disabled]="!canCheckSelection()">{{submit.busy()?'Saving…':'Save comparison'}}</button></div>
        </form>
      }
    </ng-template>`,
})
export class ComparisonListPageComponent {
  readonly ws=new Workspace();
  private host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly picker=viewChild(SelectionPickerComponent);
  private readonly reference=viewChild<ElementRef<HTMLSelectElement>>('reference');
  readonly runSettings:PickerSettings<Run>={
    noun:'run',label:'Include runs',dialog:'Choose comparison runs',region:'Available projections',
    placeholder:'Plan, baseline, status or ID',limit:100,idFor:run=>run.id,search:searchRuns,
  };
  private api=inject(DtComparisonService);
  private simulation=inject(DtSimulationService);
  private params=inject(ActivatedRoute).snapshot.queryParamMap;
  readonly initial=this.params.get('run');
  private peers=this.params.get('peers');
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
  private forget=this.ws.draft('comparison-'+(this.match?'plans-':'')+(this.initial??'')+(this.peers?'-'+this.peers:''),this.form);
  constructor(){
    // Seed only on first load. Subsequent feed updates must preserve manual edits and drafts.
    let seeded=false;
    effect(()=>{
      const rows=this.runs.value();
      if(!this.match || !rows || seeded)return;
      seeded=true;
      if(this.form.dirty)return;
      const anchor=rows.find(row=>row.id===this.initial);
      const matched=pairedRuns(rows,anchor,this.peers);
      if(!anchor || matched.length<2){
        this.prefill.set('No matching alternative was found. Check the available runs before comparing.');
        return;
      }
      const selected=matched.slice(0,100);
      this.form.patchValue({run_ids:selected.map(row=>row.id),reference_run_id:anchor.id,
        ...(this.peers?{name:(anchor.baseline_name+' · '+selected.map(row=>row.option_name).join(' / ')).slice(0,128)}:{})},{emitEvent:false});
      this.prefill.set('Started with '+selected.length+' of '+matched.length+' matching plan versions.');
    });
  }
  selected(run:Run){return this.form.controls.run_ids.value.includes(run.id);}
  canToggle(run:Run){
    return (run.status==='failed'||run.status==='succeeded') &&
      (this.selected(run)||this.form.controls.run_ids.value.length<100);
  }
  clearSelection(){
    this.form.patchValue({run_ids:[],reference_run_id:''});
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
  // A live refresh can start between pointer down and submit. Keep local
  // validation accessible while a list refreshes, but never send stale data.
  canCheckSelection(){
    return this.hasReferencePair() && !this.submit.busy() && (this.runs.state()==='ready' ||
      (this.runs.state()==='refreshing' && (this.form.invalid || !this.valid())));
  }
  save(){
    this.form.markAllAsTouched();
    if(!this.ws.can('dt.run.execute') || !this.canCheckSelection())return;
    if(this.form.invalid || !this.valid()){
      if(this.form.controls.name.invalid)this.host.nativeElement.querySelector<HTMLInputElement>('[formControlName="name"]')?.focus();
      else if(this.form.controls.run_ids.value.length<2){
        // The save button is outside the CDK overlay. Finish its activating
        // event before attaching the outside-click listener.
        const current=this.picker();
        setTimeout(()=>{
          if(current && current===this.picker() && this.host.nativeElement.isConnected &&
            this.form.controls.run_ids.value.length<2 && this.canCheckSelection())current.openPicker();
        },0);
      }
      else this.reference()?.nativeElement.focus();
      return;
    }
    if(this.runs.state()!=='ready')return;
    const body=this.form.getRawValue();
    this.submit.run(this.api.create({...body,name:body.name.trim()}),result=>{
      this.forget();
      this.ws.go(['comparisons',result.id]);
    });
  }
}
