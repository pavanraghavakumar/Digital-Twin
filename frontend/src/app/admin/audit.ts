import { accountReference } from './account-label';
import { actionLabel, objectLabel } from './audit-views/evidence';
import { IconComponent } from '../shared/icon';
import { Component, inject, signal } from '@angular/core';
import { DatePipe, JsonPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { AdminApi, AuditEvent, Filters } from './api';
import { LoadStatusComponent, PagerComponent, Results } from './results';
import { FieldErrorComponent } from '../shared/validation';

@Component({
  selector: 'app-audit-event', imports: [JsonPipe, MatDialogModule],
  styles: `
    mat-dialog-content { container-type:inline-size; }
    .records div { grid-template-columns:minmax(120px,1fr) minmax(0,2.5fr); }
    .records dd { color:var(--ink); font-weight:500; }
    .changes { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
    .changes h3 { font-size:15px; margin:0 0 8px; }
    .changes pre { margin:0; border:1px solid var(--line); font-size:13px; }
    .changes > div:last-child pre { background:#eaf8f5; border-color:#c4ebe1; color:#104c44; }
    @container (max-width:470px) {
      .records div,.changes { grid-template-columns:minmax(0,1fr); }
      .records div { gap:4px; }
    }
  `,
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
      <div class="changes">
        <div><h3>Before</h3><pre>{{ event.previous == null ? 'No value recorded' : (event.previous | json) }}</pre></div>
        <div><h3>After</h3><pre>{{ event.new == null ? 'No value recorded' : (event.new | json) }}</pre></div>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button class="quiet" type="button" mat-dialog-close>Close</button></mat-dialog-actions>`,
})
export class AuditEventDialogComponent { readonly event = inject<AuditEvent>(MAT_DIALOG_DATA); }

@Component({
  selector: 'app-audit',
  imports: [IconComponent, ReactiveFormsModule, FieldErrorComponent, LoadStatusComponent, PagerComponent, DatePipe],
  templateUrl: './audit.html',
  styleUrls: ['./page-heading.css', './audit.css'],
})
export class AuditPageComponent {
  readonly accountReference = accountReference;
  readonly actionLabel = actionLabel;
  readonly objectLabel = objectLabel;
  private readonly api = inject(AdminApi);
  private readonly dialogs = inject(MatDialog);
  private readonly fb = inject(FormBuilder).nonNullable;
  readonly events = new Results(filters => this.api.audit(filters));
  readonly records = this.events.snapshot;
  readonly primaryFilters = [
    ['actor_user_id','Actor ID'], ['action','Action'], ['scope_id','Scope ID'],
  ] as const;
  readonly extraFilters = [
    ['operation_id','Operation ID'],
    ['object_type','Object type'], ['object_id','Object ID'], ['exercise_id','Generation ID'],
    ['from_at','From (local time)'], ['to_at','To (local time)'],
  ] as const;
  readonly showMore = signal(false);
  private field() { return this.fb.control('',Validators.maxLength(180)); }
  readonly search = this.fb.group({
    actor_user_id:this.field(), action:this.field(), scope_id:this.field(), operation_id:this.field(),
    object_type:this.field(), object_id:this.field(), exercise_id:this.field(), from_at:this.field(), to_at:this.field(),
    limit:this.fb.control(''),
  });

  constructor() { this.events.refresh(); }

  extraCount() {
    return this.extraFilters.filter(([key])=>this.search.controls[key].value.trim()).length;
  }

  clear() {
    this.search.reset();
    this.showMore.set(false);
    this.find();
  }

  find() {
    this.search.markAllAsTouched();
    const {from_at, to_at} = this.search.getRawValue();
    if (from_at && to_at && Date.parse(from_at) > Date.parse(to_at)) {
      this.search.controls.to_at.setErrors({range:true});
      this.showMore.set(true);
      return;
    }
    this.search.controls.to_at.updateValueAndValidity();
    if (this.search.invalid) {
      if (this.extraFilters.some(([key])=>this.search.controls[key].invalid)) this.showMore.set(true);
      return;
    }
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
