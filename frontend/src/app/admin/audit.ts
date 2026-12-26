import { IconComponent } from '../shared/icon';
import { Component, inject } from '@angular/core';
import { DatePipe, JsonPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { AdminApi, AuditEvent, Filters } from './api';
import { LoadStatusComponent, PagerComponent, Results } from './results';
import { FieldErrorComponent } from '../shared/validation';

@Component({
  selector: 'app-audit-event', imports: [JsonPipe, MatDialogModule],
  template: `
    <h2 mat-dialog-title>Event {{ event.seq }} · {{ event.action }}</h2>
    <mat-dialog-content>
      <dl class="records">
        <div><dt>Wall time</dt><dd>{{ event.occurred_at }}</dd></div>
        <div><dt>Exercise time</dt><dd>{{ event.exercise_xt || 'Not applicable' }}</dd></div>
        <div><dt>Actor ID</dt><dd>{{ event.actor_user_id || 'Unknown' }}</dd></div>
        <div><dt>Effective role</dt><dd>{{ event.actor_role_code || 'Unassigned' }}</dd></div>
        <div><dt>Scope</dt><dd>{{ event.scope_id || 'No exercise scope' }}</dd></div>
        <div><dt>Generation</dt><dd>{{ event.exercise_id || 'Not applicable' }}</dd></div>
        <div><dt>Object</dt><dd>{{ event.object_type }} · {{ event.object_id }}</dd></div>
        <div><dt>Operation ID</dt><dd>{{ event.operation_id }}</dd></div>
        <div><dt>Correlation ID</dt><dd>{{ event.correlation_id }}</dd></div>
        <div><dt>Reason</dt><dd>{{ event.reason || 'No reason recorded' }}</dd></div>
      </dl>
      <h3>Before</h3><pre>{{ event.previous == null ? 'No value recorded' : (event.previous | json) }}</pre>
      <h3>After</h3><pre>{{ event.new == null ? 'No value recorded' : (event.new | json) }}</pre>
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button class="quiet" type="button" mat-dialog-close>Close</button></mat-dialog-actions>`,
})
export class AuditEventDialogComponent { readonly event = inject<AuditEvent>(MAT_DIALOG_DATA); }

@Component({
  selector: 'app-audit',
  imports: [IconComponent, ReactiveFormsModule, FieldErrorComponent, LoadStatusComponent, PagerComponent, DatePipe],
  templateUrl: './audit.html',
})
export class AuditPageComponent {
  private readonly api = inject(AdminApi);
  private readonly dialogs = inject(MatDialog);
  private readonly fb = inject(FormBuilder).nonNullable;
  readonly events = new Results(filters => this.api.audit(filters));
  readonly records = this.events.snapshot;
  readonly filters = [
    ['actor_user_id','Actor ID'], ['action','Action'], ['scope_id','Scope ID'], ['operation_id','Operation ID'],
    ['object_type','Object type'], ['object_id','Object ID'], ['exercise_id','Generation ID'],
    ['from_at','From (local time)'], ['to_at','To (local time)'],
  ] as const;
  private field() { return this.fb.control('',Validators.maxLength(180)); }
  readonly search = this.fb.group({
    actor_user_id:this.field(), action:this.field(), scope_id:this.field(), operation_id:this.field(),
    object_type:this.field(), object_id:this.field(), exercise_id:this.field(), from_at:this.field(), to_at:this.field(),
    limit:this.fb.control(''),
  });

  constructor() { this.events.refresh(); }

  find() {
    this.search.markAllAsTouched();
    const {from_at, to_at} = this.search.getRawValue();
    if (from_at && to_at && Date.parse(from_at) > Date.parse(to_at)) {
      this.search.controls.to_at.setErrors({range:true});
      return;
    }
    this.search.controls.to_at.updateValueAndValidity();
    if (this.search.invalid) return;
    const filters: Filters = {};
    for (const [key, raw] of Object.entries(this.search.getRawValue())) {
      const value = raw.trim();
      if (!value) continue;
      filters[key] = key.endsWith('_at') ? new Date(value).toISOString() : value;
    }
    this.events.search(filters);
  }

  inspect(event: AuditEvent) {
    this.dialogs.open(AuditEventDialogComponent, {data:event, width:'670px', maxWidth:'96vw', restoreFocus:true});
  }
}
