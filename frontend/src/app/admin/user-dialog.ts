import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, timeout } from 'rxjs';
import { Problem, ProblemHandler } from '../core/api';
import { ProblemPanelComponent } from '../shared/primitives';
import { FieldErrorComponent, passwordLength, requiredText, usernameChecks } from '../shared/validation';
import { AdminApi, Grant, Scope, User } from './api';

export const roleLabels: Record<string, string> = {
  INGEST_SERVICE:'Ingest service', PLATFORM_ADMIN:'Platform admin', SECURITY_AUDITOR:'Security auditor',
  DT_PLANNER:'Planner', DT_DECISION_OWNER:'Decision owner', DT_REVIEWER:'Reviewer', DT_VIEWER:'Viewer',
};

const actions = {
  create:'Create user', edit:'Save changes', enable:'Enable user', disable:'Disable user',
  grant:'Grant role', revoke:'Revoke role',
};
export type UserAction = keyof typeof actions;
export interface UserActionData { action:UserAction; target:User | null; grant?:Grant; scopes:Scope[] }

export function scopeName(id: string | null, scopes: Scope[]) {
  if (!id) return 'Global';
  const item = scopes.find(s => s.id === id);
  return item ? item.code + ' · ' + item.name : id;
}

@Component({
  selector: 'app-role-assignment-dialog',
  imports: [MatDialogModule, ReactiveFormsModule, FieldErrorComponent, ProblemPanelComponent],
  templateUrl: './user-dialog.html',
  styles: `
    .subject,.stack > .warning,.hint { border-radius:9px; padding:12px 14px; font-size:14px; line-height:1.45; }
    .subject { color:var(--ink); background:var(--field); border:1px solid var(--line); }
    .subject .secondary { user-select:all; }
    .hint { background:var(--selected); color:#154b77; }
    .stack > .warning { background:var(--warning-bg); }
    .warning button { margin-top:8px; }
    .current-grants summary { padding-block:10px; cursor:pointer; font-weight:600; }
    .current-grants ul { margin:0; padding:0 4px 0 20px; overflow:auto; max-height:min(25dvh,180px); }
    .current-grants li { padding-block:4px; overflow-wrap:anywhere; }
    .stack > label { font-weight:550; }
  `,
})
export class RoleAssignmentDialogComponent {
  private readonly ref = inject(MatDialogRef<RoleAssignmentDialogComponent,User>);
  private readonly destroy = inject(DestroyRef);
  private readonly api = inject(AdminApi);
  private readonly errors = inject(ProblemHandler);
  readonly data = inject<UserActionData>(MAT_DIALOG_DATA);
  readonly action = this.data.action;
  readonly label = actions[this.action];
  readonly target = signal(this.data.target);
  readonly busy = signal(false);
  readonly problem = signal<Problem | null>(null);
  readonly conflict = signal(false);
  readonly latest = signal<User | null>(null);
  readonly roles = this.data.target?.service_account ? ['INGEST_SERVICE'] :
    ['DT_PLANNER','DT_DECISION_OWNER','DT_REVIEWER','DT_VIEWER','PLATFORM_ADMIN','SECURITY_AUDITOR'];
  readonly roleLabels = roleLabels;
  readonly grant = this.data.grant;
  readonly scopeName = scopeName;
  readonly profile = this.action === 'create' || this.action === 'edit';
  readonly form = inject(FormBuilder).nonNullable.group({
    username: [this.data.target?.username ?? '', this.profile ? usernameChecks : []],
    display_name: [this.data.target?.display_name ?? '', this.profile ? [...requiredText,Validators.maxLength(120)] : []],
    password: ['', this.action === 'create' ? [Validators.required,passwordLength] : []],
    role_code: [this.grant?.role_code ?? '', this.action === 'grant' ? Validators.required : []],
    scope_id: [this.grant?.scope_id ?? ''],
    reason: ['', [...requiredText,Validators.maxLength(500)]],
  });
  readonly fields = this.form.controls;

  constructor() {
    this.fields.role_code.valueChanges.pipe(takeUntilDestroyed(this.destroy)).subscribe(() => {
      this.fields.scope_id.setValidators(this.scoped() ? Validators.required : null);
      this.fields.scope_id.reset('');
      this.problem.set(null);
    });
    this.destroy.onDestroy(() => this.fields.password.reset());
  }

  scoped() {
    const role = this.fields.role_code.value;
    return !!role && !['PLATFORM_ADMIN','SECURITY_AUDITOR'].includes(role);
  }

  duplicate() {
    return this.action === 'grant' && this.target()?.grants.some(grant =>
      grant.role_code === this.fields.role_code.value &&
      grant.scope_id === (this.scoped() ? this.fields.scope_id.value : null));
  }

  canReconcile() {
    const next = this.latest();
    if (!next || next.status !== this.target()?.status) return false;
    return this.action !== 'revoke' || next.grants.some(g => g.id === this.grant?.id);
  }

  reconcile() {
    if (!this.canReconcile()) return;
    this.target.set(this.latest());
    this.latest.set(null);
    this.problem.set(null);
    this.conflict.set(false);
  }

  compare() {
    const target = this.target();
    if (!target || this.busy()) return;
    this.busy.set(true);
    this.api.users({q:target.id}).pipe(timeout(10_000), takeUntilDestroyed(this.destroy)).subscribe({
      next: page => {
        this.latest.set(page.items.find(item => item.id === target.id) ?? null);
        this.busy.set(false);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.problem.set(this.errors.explain(err));
      },
    });
  }

  private change(): Observable<User> {
    const values = this.form.getRawValue();
    const username = values.username;
    const display_name = values.display_name.trim();
    const reason = values.reason.trim();
    const target = this.target()!;
    switch (this.action) {
      case 'create': return this.api.create({username, display_name, password:values.password, reason});
      case 'edit': return this.api.edit(target, {username,display_name,reason});
      case 'enable': return this.api.edit(target, {status:'active',reason});
      case 'disable': return this.api.edit(target, {status:'disabled',reason});
      case 'grant': return this.api.grant(target, {role_code:values.role_code,
        scope_id:this.scoped() ? values.scope_id : null,reason});
      case 'revoke': return this.api.revoke(target, this.grant!, {reason});
    }
  }

  submit() {
    this.form.markAllAsTouched();
    if (this.busy() || this.conflict() || this.form.invalid || this.duplicate()) return;
    this.busy.set(true);
    this.ref.disableClose = true;
    this.problem.set(null);
    this.change().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: user => this.ref.close(user),
      error: (err: unknown) => {
        this.busy.set(false);
        this.ref.disableClose = false;
        const problem = this.errors.explain(err);
        this.problem.set(problem);
        if (problem.code === 'VERSION_CONFLICT') {
          this.conflict.set(true);
          this.compare();
        }
      },
    });
  }
}
