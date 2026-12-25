import { Component, DestroyRef, Signal, computed, inject, input, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionStore } from '../../core/session';
import { ProblemHandler, Problem } from '../../core/api';
import { BasisLabelComponent, ProblemPanelComponent } from '../../shared/primitives';
import { FieldErrorComponent } from '../../shared/validation';
import { LabelPipe, XtPipe } from '../api';
import { Conflict, DtFusionService, Evidence, Field, latest } from './service';

export interface AssumptionReview {
  evidence:Signal<Evidence|null>; field:Field; target:string; refresh:()=>void; ready:Signal<boolean>;
  refreshProblem:Signal<Problem|null>;
}

function evidenceHead(view:Evidence|null, field:string) {
  if (!view) return '';
  return JSON.stringify([view.record.id,latest(view.evidence.assumptions,field)?.id,
    view.record.fields.find(f=>f.field_code===field)?.report_id,
    view.evidence.conflicts.filter(c=>c.field_code===field && !c.closed_xt)
      .map(c=>[c.id,c.evidence.map(e=>e.report_id)])]);
}

@Component({
  selector:'app-conflict-panel', imports:[XtPipe,LabelPipe],
  template:`
    <section class="conflict">
      <h3>{{ conflict().field_code | label }} · {{conflict().closed_xt ? 'Resolved' : 'Open conflict'}}</h3>
      <div class="sources">
        @for (report of conflict().evidence; track report.report_id) {
          <div>
            <strong>{{report.source}}</strong><span class="secondary">{{report.value | label}} {{report.unit}}</span>
            <span>Observed <time>{{report.observed_xt | xt}}</time></span>
            <span>Received <time>{{report.received_xt | xt}}</time></span>
            @if (report.winner) { <span class="status">Displayed</span> }
          </div>
        }
      </div>
      @if (conflict().closed_xt) {<small>Closed {{conflict().closed_xt | xt}} · Report {{conflict().closed_by_report_id}}</small>}
    </section>`,
})
export class ConflictPanelComponent { readonly conflict = input.required<Conflict>(); }

@Component({
  selector:'app-assumption-dialog',
  imports:[MatDialogModule,ReactiveFormsModule,BasisLabelComponent,FieldErrorComponent,ProblemPanelComponent,LabelPipe,ConflictPanelComponent],
  template:`
    <h2 mat-dialog-title>Record a working assumption</h2>
    <form [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content>
        <div class="stack">
          <app-basis-label basis="assumed" />
          <strong>{{data.target}} · {{code | label}}</strong>
          @if (open(); as conflict) {<app-conflict-panel [conflict]="conflict"/>}
          @if (prior(); as previous) {
            <p>This replaces the active assumption of {{previous.value | label}}. Its history is preserved.</p>
          }
          <p>Recorded reports and the displayed source value will remain unchanged.</p>
          <label>Assumed value
            <select formControlName="value" required>
              <option value="">Choose a permitted value</option>
              @for (value of choices();track value) {<option [value]="value">{{value | label}}</option>}
            </select>
            <app-field-error name="value" [problem]="problem()" [control]="form.controls.value" hint="Choose a permitted value."/>
          </label>
          <label>Reason (10–1,000 characters)
            <textarea rows="3" formControlName="reason" required></textarea>
            <app-field-error name="reason" [problem]="problem()" [control]="form.controls.reason" hint="Enter 10 to 1,000 characters after trimming spaces."/>
          </label>
          @if (problem(); as p) {<app-problem-panel [problem]="p"/>}
          @if (data.refreshProblem(); as error) {
            <app-problem-panel [problem]="error" />
            <button type="button" class="quiet" [disabled]="!authorised() || busy()" (click)="data.refresh()">Retry evidence</button>
          }
          @if (changed()) {
            <div class="warning" role="alert">The evidence changed. Your entry is preserved. Review the latest values before continuing.
              <button type="button" class="quiet" [disabled]="!canReview()" (click)="review()">Use reviewed evidence</button>
            </div>
          }
        </div>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button type="button" class="quiet" mat-dialog-close [disabled]="busy()">Cancel</button>
        <button class="primary" type="submit" [disabled]="changed() || !canReview()">Record assumption</button>
      </mat-dialog-actions>
    </form>`,
})
export class AssumptionDialogComponent {
  readonly data=inject<AssumptionReview>(MAT_DIALOG_DATA);
  private readonly service=inject(DtFusionService);
  private readonly ref=inject(MatDialogRef<AssumptionDialogComponent,boolean>);
  private readonly destroy=inject(DestroyRef);
  private readonly errors=inject(ProblemHandler);
  private readonly session=inject(SessionStore);
  private readonly scope=this.session.scope()!;
  private readonly owner=this.session.revision;
  readonly authorised=computed(()=>{
    const scope=this.session.scope();
    return !!scope && !this.session.session()?.forced && this.owner===this.session.revision &&
      this.scope.exercise===scope.exercise && this.scope.generation===scope.generation &&
      scope.permissions.includes('dt.assumption.record');
  });
  private readonly record=this.data.evidence()!.record.id;
  readonly code=this.data.field.field_code;
  readonly prior=computed(()=>latest(this.data.evidence()?.evidence.assumptions ?? [],this.code));
  readonly open=computed(()=>this.data.evidence()?.evidence.conflicts.find(c=>c.field_code===this.code && !c.closed_xt));
  readonly choices=computed(()=>this.data.evidence()?.record.fields.find(f=>f.field_code===this.code)?.allowed_values ?? []);
  private readonly accepted=signal(evidenceHead(this.data.evidence(),this.code));
  readonly changed=computed(()=>this.accepted()!==evidenceHead(this.data.evidence(),this.code));
  readonly busy=signal(false);
  readonly canReview=computed(()=>this.authorised() && !this.busy() && this.data.ready() &&
    !this.data.refreshProblem() && this.data.evidence()?.record.id===this.record &&
    this.data.evidence()?.record.generation===this.scope.generation);
  readonly problem=signal<Problem|null>(null);
  readonly form=inject(FormBuilder).nonNullable.group({
    value:['',[Validators.required, control=>this.choices().includes(control.value) ? null : {value:true}]],
    reason:['',[Validators.required, control=>{
      const length=Array.from(String(control.value).trim()).length;
      return length>=10 && length<=1000 ? null : {length:true};
    }]],
  });
  private readonly key=JSON.stringify(['assumption',this.scope.exercise,this.scope.generation,this.record,this.code]);

  constructor() {
    const note=this.session.recall(this.key);
    if (note) {
      const recovered=JSON.parse(note.text) as {value:string;reason:string;head:string};
      this.form.setValue({value:recovered.value,reason:recovered.reason});
      this.accepted.set(recovered.head);
    }
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroy)).subscribe(()=>this.remember());
    this.ref.beforeClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(()=>{
      if (this.session.session()) this.session.forget(this.key);
    });
  }
  private remember() {
    if (this.session.revision!==this.owner || !this.authorised()) return;
    this.session.remember({key:this.key,version:1,exercise:this.scope.exercise,generation:this.scope.generation,
      text:JSON.stringify({...this.form.getRawValue(),head:this.accepted()})});
  }
  review() {
    if (!this.canReview()) return;
    this.accepted.set(evidenceHead(this.data.evidence(),this.code));
    this.problem.set(null);
    this.form.controls.value.updateValueAndValidity();
  }
  save() {
    this.form.markAllAsTouched();
    if (this.session.revision!==this.owner || !this.canReview() || this.changed() || this.form.invalid) return;
    const {value,reason}=this.form.getRawValue();
    if (!this.choices().includes(value)) return;
    this.busy.set(true);
    this.ref.disableClose=true;
    this.service.assume(this.record,{field_code:this.code,value,reason:reason.trim(),
      supersedes_id:this.prior()?.id ?? null, conflict_id:this.open()?.id ?? null})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next:()=>this.ref.close(true),
        error:(err:unknown)=>{
          this.busy.set(false);
          this.ref.disableClose=false;
          this.problem.set(this.errors.explain(err));
          if (err instanceof HttpErrorResponse && err.status===409) {this.accepted.set('');this.data.refresh();}
        },
      });
  }
}
