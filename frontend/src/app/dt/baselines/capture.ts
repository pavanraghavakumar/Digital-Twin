import { Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BasisLabelComponent } from '../../shared/primitives';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { LabelPipe, XtPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, toggle } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import { InformationApi } from '../information/service';
import { LiveMappings } from '../information/mapping';
import type { BaselineHeader, BaselineDetail, MappedAvailability } from '../../core/openapi';

export interface CaptureContext {existing:BaselineHeader[]; revision?:BaselineDetail}

@Component({
  providers:[InformationApi],
  selector:'app-baseline-dialog',host:{class:'planning'},
  imports:[MatDialogModule,ReactiveFormsModule,QueryStatusComponent,SubmitProblemComponent,FieldErrorComponent,XtPipe,LabelPipe,BasisLabelComponent],
  templateUrl:'./dialog.html',
})
export class BaselineDialogComponent {
  readonly ws=new Workspace();
  private readonly api=inject(DtSimulationService);
  private readonly ref=inject(MatDialogRef<BaselineDialogComponent,BaselineDetail>);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly context=inject<CaptureContext>(MAT_DIALOG_DATA);
  readonly revision=this.context.revision;
  readonly preview=new View(()=>this.api.preview());
  readonly mappings=new LiveMappings(inject(InformationApi),()=>this.revision?.id);
  readonly business=signal<MappedAvailability[]>([]);
  readonly submit=new Action();
  readonly form=inject(FormBuilder).nonNullable.group({
    name:['',[...requiredText,Validators.maxLength(120),control=>this.context.existing.some(row=>
      row.name.toLowerCase()===String(control.value).trim().toLowerCase()) ? {taken:true} : null]],
    assumption_ids:[[] as string[]],
  });
  private readonly forget=this.ws.draft(this.revision?'revise-'+this.revision.id:'baseline',this.form);
  readonly include=this.form.controls.assumption_ids;
  readonly confirmed=signal(false);
  constructor(){
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(()=>this.confirmed.set(false));
    this.ref.beforeClosed().pipe(takeUntilDestroyed()).subscribe(()=>this.forget());
    const prior=this.revision;
    if(prior && this.form.pristine){
      const names=new Set(this.context.existing.map(row=>row.name.toLowerCase()));
      let n=1;
      const name=()=>prior.name.slice(0,100)+' · Revision '+n;
      while(names.has(name().toLowerCase()))n++;
      this.form.controls.name.setValue(name());
      let seeded=false;
      effect(()=>{
        const preview=this.preview.value();
        if(!preview || seeded || this.include.dirty)return;
        seeded=true;
        const active=new Set(preview.assumptions.map(choice=>choice.id));
        const ids=prior.records.flatMap(row=>row.fields.flatMap(f=>
          f.adopted_id && active.has(f.adopted_id)?[f.adopted_id]:[]));
        untracked(()=>this.include.setValue(ids));
      });
    }
    effect(()=>{
      if(!this.currentBusiness())untracked(()=>this.confirmed.set(false));
    });
  }
  choose(id:string){
    this.include.markAsDirty();
    this.include.setValue(toggle(this.include.value,id));
  }
  selected(row:MappedAvailability){
    return this.business().some(link=>link.fingerprint===row.fingerprint);
  }
  toggleInput(row:MappedAvailability){
    this.confirmed.set(false);
    const other=this.business().filter(link=>link.exercise_ref!==row.exercise_ref);
    this.business.set(this.selected(row)?other:[...other,row]);
  }
  assumptionConflict(){
    return this.preview.value()?.assumptions.some(a=>a.field_code==='availability' &&
      this.include.value.includes(a.id) && this.business().some(link=>link.exercise_ref===a.exercise_ref));
  }
  currentBusiness(){
    return this.business().every(link=>this.mappings.value()?.items.some(row=>
      link.fingerprint===row.fingerprint && !row.blocked));
  }
  validAssumptions(){
    return this.include.value.every(id=>this.preview.value()?.assumptions.some(item=>item.id===id));
  }
  validSelection() {
    return this.validAssumptions() && !this.assumptionConflict() && this.currentBusiness() &&
      (!this.business().length || (this.mappings.state()==='ready' && !this.mappings.interrupted()));
  }
  save(){
    this.form.markAllAsTouched();
    if(this.form.controls.name.invalid){
      this.host.nativeElement.querySelector<HTMLInputElement>('[formControlName="name"]')?.focus();
      return;
    }
    const data=this.preview.value();
    if(!data || !this.validSelection() || this.form.invalid || !this.ws.can('dt.baseline.create') ||
        this.submit.busy() || this.preview.state()!=='ready')return;
    if(!this.confirmed()){this.confirmed.set(true);return;}
    this.ref.disableClose=true;
    const body=this.form.getRawValue();
    const business_inputs=this.business().map(({exercise_ref,fingerprint})=>({exercise_ref,fingerprint}));
    this.submit.run(this.api.capture({...body,name:body.name.trim(),committed_seq:data.committed_seq,
        ...(business_inputs.length?{business_inputs}:{})}),
      result=>this.ref.close(result),problem=>{
        this.ref.disableClose=false;
        this.confirmed.set(false);
        if(['VERSION_CONFLICT','BASELINE_CHANGED','STALE_SNAPSHOT','PICTURE_CHANGED'].includes(problem.code)) this.preview.refresh();
        if(problem.code==='BUSINESS_CHANGED')this.mappings.refresh();
      });
  }
}
