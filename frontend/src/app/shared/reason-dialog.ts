import { Component, computed, inject, signal, type Signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { ReactiveFormsModule, FormControl, Validators } from '@angular/forms';
import type { Fixture } from '../core/openapi';
import { BasisLabelComponent, EffortPipe } from './primitives';

export interface Review {
  original: Fixture;
  current: Signal<Fixture | undefined>;
  action?: string;
  summary?: string;
}

@Component({
  selector: 'app-reason-dialog',
  imports: [MatDialogModule, ReactiveFormsModule, BasisLabelComponent, EffortPipe],
  template: `
  <h2 mat-dialog-title>{{ review.original.label }}</h2>
  <mat-dialog-content>
    <app-basis-label [basis]="review.original.basis" />
    <p>{{ review.original.staff_minutes | effort }} · {{ review.original.staff_minutes | effort:true }}</p>
    <p class="muted">Version {{ review.original.version }} · {{ review.original.id }}</p>
    @if (review.action && review.summary) {
      <p>{{ review.summary }}</p>
      <label>Reason<textarea [formControl]="reason" rows="3" maxlength="500"></textarea></label>
      @if (reason.touched && reason.invalid) { <p role="alert">Enter a reason to continue.</p> }
    }
    @if (changed()) { <p class="warning" role="status">The record changed. Review the latest version before continuing. Your text is still here.</p> }
  </mat-dialog-content>
  <mat-dialog-actions align="end">
    <button type="button" class="quiet" mat-dialog-close>{{ review.action ? 'Cancel' : 'Close' }}</button>
    @if (review.action && review.summary) {
      <button type="button" class="primary" (click)="confirm()" [disabled]="changed()">{{ review.action }}</button>
    }
  </mat-dialog-actions>`,
})
export class ReasonDialogComponent {
  readonly review = inject<Review>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<ReasonDialogComponent, string>);
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/)] });
  readonly changed = computed(() => this.review.current()?.version !== this.review.original.version);

  confirm() {
    this.reason.markAsTouched();
    if (!this.changed() && this.reason.valid && this.review.action && this.review.summary)
      this.ref.close(this.reason.value.trim());
  }
}
