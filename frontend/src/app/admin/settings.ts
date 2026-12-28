import { IconComponent } from '../shared/icon';
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, input, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { tap } from 'rxjs';
import { Problem, ProblemHandler, Snapshot } from '../core/api';
import type { GetSettingResponse } from '../core/openapi';
import { SessionStore } from '../core/session';
import { FieldErrorComponent } from '../shared/validation';
import { ProblemPanelComponent } from '../shared/primitives';
import { AdminApi, SettingKey } from './api';
import { LoadStatusComponent } from './results';

@Component({
  selector: 'app-setting',
  imports: [IconComponent, DatePipe, ReactiveFormsModule, LoadStatusComponent, FieldErrorComponent, ProblemPanelComponent],
  styleUrl:'./setting.css',
  template: `
    <section class="panel" [class.audit-setting]="key()==='audit_page_size'">
      <div class="panel-heading">
        <h2 class="section-heading"><app-icon [name]="key() === 'audit_page_size' ? 'history' : 'sliders'"/>{{ title() }}</h2>
        <button type="button" class="quiet" (click)="read()" [disabled]="current.busy() || saving()">
          <app-icon name="refresh"/>{{ current.problem() ? 'Retry' : 'Refresh' }}
        </button>
      </div>
      <app-load-status [state]="current" />
      @if (current.value(); as item) {
        <form class="stack inset" [formGroup]="form" (ngSubmit)="save()">
          <div class="current-value">
            <p>Current value <strong>{{ item.value }}</strong> · Version {{ item.version }}</p>
            @if (item.updated_at) {
              <small class="muted">Changed {{ item.updated_at | date:'medium' }} by {{ item.updated_by || 'Unknown' }}</small>
            }
          </div>
          <label>{{ title() }} (1–200)
            <input type="number" formControlName="value" min="1" max="200" step="1" [readOnly]="saving()" required>
            <app-field-error name="value" [control]="value" [problem]="problem()" hint="Enter a whole number between 1 and 200." />
          </label>
          @if (!saving() && !conflict() && !message() && value.value !== item.value) {
            <p class="unsaved"><app-icon name="edit"/>Unsaved changes</p>
          }
          @if (problem(); as p) { <app-problem-panel [problem]="p" /> }
          @if (conflict()) {
            <div class="warning" role="alert">
              <p>Another edit was saved. Compare your entry with the current value above before saving.</p>
              <button class="quiet" type="button" [disabled]="current.state() !== 'ready'" (click)="reconcile()">
                Keep my entry against version {{ item.version }}
              </button>
            </div>
          }
          @if (message()) { <p class="status" role="status">{{ message() }}</p> }
          <div class="actions">
            <button type="submit" class="primary" [disabled]="saving() || conflict() || current.state() !== 'ready'">
              {{ saving() ? 'Saving…' : 'Save ' + title().toLowerCase() }}
            </button>
            <button class="quiet" type="button" [disabled]="saving()" (click)="discard()">Discard edits</button>
          </div>
        </form>
      }
    </section>`,
})
export class SettingComponent implements OnInit {
  readonly key = input.required<SettingKey>();
  readonly title = input.required<string>();
  private readonly api = inject(AdminApi);
  private readonly store = inject(SessionStore);
  private readonly errors = inject(ProblemHandler);
  private readonly destroy = inject(DestroyRef);
  readonly current = new Snapshot<GetSettingResponse>(this.errors);
  readonly problem = signal<Problem | null>(null);
  readonly saving = signal(false);
  readonly conflict = signal(false);
  readonly message = signal('');
  readonly value = new FormControl<number | null>(null, [
    Validators.required, Validators.min(1), Validators.max(200), Validators.pattern(/^\d+$/),
  ]);

  readonly form = new FormGroup({value:this.value});

  ngOnInit() {
    this.read();
    this.destroy.onDestroy(() => this.current.clear());
    this.value.valueChanges.pipe(takeUntilDestroyed(this.destroy)).subscribe(value => {
      this.message.set('');
      this.problem.set(null);
      const version = this.store.recall(this.key())?.version ?? this.current.value()?.version;
      if (version !== undefined) this.store.remember({key:this.key(), version, text:value?.toString() ?? ''});
    });
  }

  read() {
    const key = this.key();
    this.current.load(this.api.readSetting(key).pipe(tap(item => {
      const draft = this.store.recall(key);
      this.conflict.set(!!draft && item.version !== draft.version);
      if (draft && this.current.value() === null) this.message.set('Unsaved entry recovered. Review it before saving.');
      this.value.setValue(draft ? (draft.text ? Number(draft.text) : null) : item.value, {emitEvent:false});
    })));
  }

  reconcile() {
    const latest = this.current.value();
    if (latest && this.current.state() === 'ready') {
      this.store.remember({key:this.key(),version:latest.version,text:this.value.value?.toString() ?? ''});
      this.conflict.set(false);
      this.problem.set(null);
    }
  }

  discard() {
    this.store.forget(this.key());
    this.value.reset(this.current.value()?.value ?? null, {emitEvent:false});
    this.problem.set(null);
    this.conflict.set(false);
    this.message.set('');
  }

  save() {
    const latest = this.current.value();
    this.value.markAsTouched();
    if (!latest || this.value.invalid || this.value.value === null || this.saving() ||
        this.conflict() || this.current.state() !== 'ready') return;
    this.message.set('');
    this.problem.set(null);
    this.saving.set(true);
    this.api.updateSetting(this.key(), latest.version, {value:this.value.value})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: item => {
          this.saving.set(false);
          this.current.value.set(item);
          this.discard();
          this.message.set('Saved version ' + item.version + '.');
          this.read();
        },
        error: (err: unknown) => {
          this.saving.set(false);
          const problem = this.errors.explain(err);
          this.problem.set(problem);
          if (problem.code === 'VERSION_CONFLICT') {
            this.conflict.set(true);
            this.read();
          }
        },
      });
  }
}

@Component({
  selector: 'app-settings', imports: [SettingComponent, RouterOutlet],
  styleUrl: './page-heading.css',
  template: `
    <div class="intro service-heading"><div><h1>Settings</h1><p class="subtitle">Choose how many records to show on each page. Save each setting separately.</p></div></div>
    <div class="settings">
      <app-setting key="default_page_size" title="Default page size" />
      <app-setting key="audit_page_size" title="Audit page size" />
    </div>
    <!-- Future management controls load through permission-guarded child routes. -->
    <router-outlet />`,
})
export class SettingsPageComponent {}
