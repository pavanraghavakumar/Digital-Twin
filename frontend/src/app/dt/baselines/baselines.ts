import { Component, ElementRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { BasisLabelComponent } from '../../shared/primitives';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { LabelPipe, XtPipe } from '../api';
import { OriginalReportDialogComponent } from '../fusion/report';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, toggle } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import type { BaselineHeader, BaselineDetail } from '../../core/openapi';

@Component({
  selector:'app-baselines',host:{class:'planning'},
  imports:[DatePipe,RouterLink,XtPipe,LabelPipe,QueryStatusComponent,BasisLabelComponent,PlanTotalsComponent],
  templateUrl:'./baselines.html',
})
export class BaselineListPageComponent {
  readonly ws=new Workspace();
  private readonly api=inject(DtSimulationService);
  private readonly params=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly selected=computed(()=>this.params().get('baseline') ?? '');
  readonly rows=new View(()=>this.api.baselines(),()=>'',true);
  readonly totals=computed<PlanTotal[]>(()=>{
    const rows=this.rows.value() ?? [];
    const flagged=rows.filter(row=>row.gaps.length>0).length;
    return [
      {label:'Saved baselines',count:rows.length,icon:'layers'},
      {label:'Without gaps',count:rows.length-flagged,icon:'checkCircle',tone:'green'},
      {label:'With gaps',count:flagged,icon:'alertCircle',tone:'amber'},
      {label:'Distinct packages',count:new Set(rows.map(row=>row.package_id)).size,icon:'package',tone:'violet'},
    ];
  });
  readonly detail=new View(()=>this.selected() ? this.api.baseline(this.selected()) : of(null),this.selected);
  readonly saved=signal('');
  report(id:unknown){
    if(typeof id!=='string')return;
    this.ws.dialogs.open(OriginalReportDialogComponent,{data:id,width:'42rem',maxWidth:'96vw'});
  }
  assumptions(evidence:Record<string,unknown>){
    const rows=evidence['assumptions'];
    return Array.isArray(rows)?(rows as {id:string;reason:string;adopted_by:string;value:string}[]):[];
  }
  // The list supplies duplicate-name hints only. Capture requests a new
  // preview and validates its committed sequence again before writing.
  readonly canCapture=computed(()=>this.ws.can('dt.baseline.create') &&
    (this.rows.state()==='ready' || this.rows.state()==='refreshing'));
  capture() {
    if (!this.canCapture()) return;
    this.ws.dialogs.open<BaselineDialogComponent, BaselineHeader[], BaselineDetail>(BaselineDialogComponent,{
      data:this.rows.value() ?? [],width:'740px',maxWidth:'96vw',restoreFocus:true,
    }).afterClosed().pipe(takeUntilDestroyed(this.ws.destroy)).subscribe(result=>{
      if (!result)return;
      this.saved.set('Saved '+result.name+'. Its evidence is frozen.');
      this.rows.refresh();
      this.ws.go(['baselines'],{baseline:result.id});
    });
  }
}

@Component({
  selector:'app-baseline-dialog',host:{class:'planning'},
  imports:[MatDialogModule,ReactiveFormsModule,QueryStatusComponent,SubmitProblemComponent,FieldErrorComponent,XtPipe,LabelPipe,BasisLabelComponent],
  templateUrl:'./dialog.html',
})
export class BaselineDialogComponent {
  readonly ws=new Workspace();
  private readonly api=inject(DtSimulationService);
  private readonly ref=inject(MatDialogRef<BaselineDialogComponent,BaselineDetail>);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly existing=inject<BaselineHeader[]>(MAT_DIALOG_DATA);
  readonly preview=new View(()=>this.api.preview());
  readonly submit=new Action();
  readonly form=inject(FormBuilder).nonNullable.group({
    name:['',[...requiredText,Validators.maxLength(120),control=>this.existing.some(row=>
      row.name.toLowerCase()===String(control.value).trim().toLowerCase()) ? {taken:true} : null]],
    assumption_ids:[[] as string[]],
  });
  private readonly forget=this.ws.draft('baseline',this.form);
  readonly include=this.form.controls.assumption_ids;
  readonly confirmed=signal(false);
  constructor(){
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(()=>this.confirmed.set(false));
    this.ref.beforeClosed().pipe(takeUntilDestroyed()).subscribe(()=>this.forget());
  }
  choose(id:string){this.include.setValue(toggle(this.include.value,id));}
  validSelection() {
    return this.include.value.every(id=>this.preview.value()?.assumptions.some(item=>item.id===id));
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
    this.submit.run(this.api.capture({...body,name:body.name.trim(),committed_seq:data.committed_seq}),
      result=>this.ref.close(result),problem=>{
        this.ref.disableClose=false;
        this.confirmed.set(false);
        if(['VERSION_CONFLICT','BASELINE_CHANGED','STALE_SNAPSHOT'].includes(problem.code)) this.preview.refresh();
      });
  }
}
