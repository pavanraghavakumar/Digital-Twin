import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Note, NoteInput } from '../../core/openapi';
import { DtReviewService } from './service';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';

export interface NoteTarget {label:string;decision_id?:string|null;event_entity_id?:string|null;prior?:Note;}
@Component({
  selector:'app-note-dialog',host:{class:'planning'},
  imports:[MatDialogModule,ReactiveFormsModule,SubmitProblemComponent,QueryStatusComponent],
  template:`<h2 mat-dialog-title>{{target.prior?'Correct review note':'Add review note'}}</h2>
    <form [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content><p>{{target.label}}</p>
      <div class="plan-form">
        @if(!target.prior){
          <label>Note type<select formControlName="kind"><option value="lesson">Lesson</option><option value="follow_up">Follow-up</option></select></label>
        }@else{<p>Previous entry remains in history. {{target.prior.body}}</p>}
        <label>Note text<textarea rows="4" required maxlength="2000" formControlName="body"></textarea></label>
        @if(form.controls.body.touched && !form.controls.body.value.trim()){<p class="field-error">Enter a note.</p>}
        @if(form.value.kind==='follow_up'){
          <app-query-status [view]="owners" label="owners"/>
          <label>Follow-up owner<select required formControlName="owner"><option value="">Select an assigned user</option>
          @for(o of owners.value();track o.id){<option [value]="o.id">{{o.username}}</option>}</select></label>
          <label>Due date<input required type="date" formControlName="due"/></label>
          @if(form.touched && (!form.value.owner || !form.value.due)){<p class="field-error">Choose an owner and a due date.</p>}
        }
        <app-submit-problem [problem]="action.problem()"/>
      </div></mat-dialog-content>
      <mat-dialog-actions align="end"><button type="button" class="quiet" [disabled]="action.busy()" (click)="cancel()">Cancel</button>
        <button type="submit" [disabled]="action.busy()">{{target.prior?'Save correction':'Save note'}}</button></mat-dialog-actions>
    </form>`
})
export class ReviewNoteDialogComponent {
  readonly target=inject<NoteTarget>(MAT_DIALOG_DATA);
  private ref=inject(MatDialogRef<ReviewNoteDialogComponent>);
  private ws=new Workspace();
  private svc=inject(DtReviewService);
  readonly action=new Action();
  readonly owners=new View(()=>this.svc.owners());
  readonly form=inject(FormBuilder).nonNullable.group({
    kind:inject(FormBuilder).nonNullable.control<NoteInput['kind']>(this.target.prior?.kind??'lesson'),
    body:[this.target.prior?.body??'',[Validators.required,Validators.maxLength(2000)]],
    owner:this.target.prior?.owner_user_id??'',due:this.target.prior?.due_date??'',
  });
  private forget=this.ws.draft('note-'+(this.target.prior?.id||this.target.decision_id||this.target.event_entity_id),this.form);
  cancel(){this.forget();this.ref.close();}
  save(){
    this.form.markAllAsTouched();
    const {kind,body,owner,due}=this.form.getRawValue(),follow=kind==='follow_up';
    if(!this.ws.can('dt.review.write') || this.form.invalid || !body.trim() || (follow && (!owner || !due))) return;
    this.action.run(this.svc.save({kind,body:body.trim(),decision_id:this.target.decision_id??null,
      event_entity_id:this.target.event_entity_id??null,owner_user_id:follow?owner:null,due_date:follow?due:null,
      supersedes_id:this.target.prior?.id??null}),()=>{this.forget();this.ref.close(true);});
  }
}
