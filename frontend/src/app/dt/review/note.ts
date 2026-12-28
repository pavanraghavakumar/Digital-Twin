import { Component, ElementRef, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Note, NoteInput } from '../../core/openapi';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { DtReviewService } from './service';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';

export interface NoteTarget {label:string;decision_id?:string|null;event_entity_id?:string|null;prior?:Note;}
@Component({
  selector:'app-note-dialog',host:{class:'planning'},
  imports:[MatDialogModule,ReactiveFormsModule,SubmitProblemComponent,QueryStatusComponent,FieldErrorComponent],
  template:`<h2 mat-dialog-title>{{target.prior?'Correct review note':'Add review note'}}</h2>
    <form [formGroup]="form" (ngSubmit)="save()">
      <mat-dialog-content><p>{{target.label}}</p>
      @if(!validTarget){<p class="field-error" role="alert">Choose one decision or event before recording a note.</p>}
      <div class="plan-form">
        @if(!target.prior){
          <label class="full">Note type<select formControlName="kind"><option value="lesson">Lesson</option><option value="follow_up">Follow-up</option></select></label>
        }@else{<p class="full notice">Previous entry remains in history. {{target.prior.body}}</p>}
        <label class="full">Note text<textarea rows="4" required maxlength="2000" formControlName="body"></textarea>
          <app-field-error name="body" [control]="form.controls.body" [problem]="action.problem()" hint="Enter a note."/>
        </label>
        @if(form.value.kind==='follow_up'){
          <app-query-status class="full" [view]="owners" label="owners"/>
          <label>Follow-up owner<select required formControlName="owner"><option value="">Select an assigned user</option>
          @for(o of owners.value();track o.id){<option [value]="o.id">{{o.username}}</option>}</select>
            <app-field-error name="owner_user_id" [control]="form.controls.owner" [problem]="action.problem()" hint="Choose an owner and a due date."/>
            @if(form.controls.owner.value && owners.state()==='ready' && !assigned()){
              <span class="field-error" role="alert">The previous owner is unavailable. Choose an assigned user.</span>
            }
          </label>
          <label>Due date<input required type="date" formControlName="due"/>
            <app-field-error name="due_date" [control]="form.controls.due" [problem]="action.problem()" hint="Enter a due date."/>
          </label>
        }
        <app-submit-problem class="full" [problem]="action.problem()"/>
      </div></mat-dialog-content>
      <mat-dialog-actions align="end"><button type="button" class="quiet" [disabled]="action.busy()" (click)="cancel()">Cancel</button>
        <button class="primary" type="submit" [disabled]="action.busy() || !validTarget || waitingForOwners()">{{target.prior?'Save correction':'Save note'}}</button></mat-dialog-actions>
    </form>`
})
export class ReviewNoteDialogComponent {
  readonly target=inject<NoteTarget>(MAT_DIALOG_DATA);
  readonly validTarget=!!this.target.decision_id!==!!this.target.event_entity_id;
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private ref=inject(MatDialogRef<ReviewNoteDialogComponent>);
  private ws=new Workspace();
  private svc=inject(DtReviewService);
  readonly action=new Action();
  readonly owners=new View(()=>this.svc.owners());
  readonly form=inject(FormBuilder).nonNullable.group({
    kind:inject(FormBuilder).nonNullable.control<NoteInput['kind']>(this.target.prior?.kind??'lesson'),
    body:[this.target.prior?.body??'',[...requiredText,Validators.maxLength(2000)]],
    owner:this.target.prior?.owner_user_id??'',due:this.target.prior?.due_date??'',
  });
  private forget=this.ws.draft('note-'+(this.target.prior?.id||this.target.decision_id||this.target.event_entity_id),this.form);
  assigned(){return this.owners.value()?.some(o=>o.id===this.form.controls.owner.value);}
  waitingForOwners(){return this.form.controls.kind.value==='follow_up' && this.owners.state()!=='ready';}
  cancel(){this.forget();this.ref.close();}
  save(){
    this.form.markAllAsTouched();
    const {kind,body,owner,due}=this.form.getRawValue(),follow=kind==='follow_up';
    if(!this.validTarget || !this.ws.can('dt.review.write') || this.action.busy() || this.waitingForOwners())return;
    const invalid=this.form.controls.body.invalid?'body':follow && !this.assigned()?'owner':follow && !due?'due':null;
    if(invalid){
      this.host.nativeElement.querySelector<HTMLElement>('[formControlName="'+invalid+'"]')?.focus();
      return;
    }
    if(this.form.invalid)return;
    this.action.run(this.svc.save({kind,body:body.trim(),decision_id:this.target.decision_id??null,
      event_entity_id:this.target.event_entity_id??null,owner_user_id:follow?owner:null,due_date:follow?due:null,
      supersedes_id:this.target.prior?.id??null}),()=>{this.forget();this.ref.close(true);});
  }
}
