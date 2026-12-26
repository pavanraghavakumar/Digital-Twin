import { Component, DestroyRef, computed, inject, linkedSignal, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { MatTooltip } from '@angular/material/tooltip';
import { IconComponent, initials } from '../shared/icon';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../core/session';
import { AdminApi, Grant, User } from './api';
import { ProblemPanelComponent } from '../shared/primitives';
import { PagerComponent, Results } from './results';
import { RoleAssignmentDialogComponent, UserAction, UserActionData, scopeName } from './user-dialog';

const segments = [
  {key:'all', label:'All users', icon:'users', matches: (_: User) => true},
  {key:'active', label:'Active', icon:'active', matches: (u: User) => u.status === 'active'},
  {key:'due', label:'Password change due', icon:'key', matches: (u: User) => u.must_change_password},
  {key:'disabled', label:'Disabled', icon:'disabled', matches: (u: User) => u.status === 'disabled'},
] as const;

const roleLabels: Record<string, string> = {
  INGEST_SERVICE:'Ingest service', PLATFORM_ADMIN:'Platform admin', SECURITY_AUDITOR:'Security auditor',
  DT_PLANNER:'Planner', DT_DECISION_OWNER:'Decision owner', DT_REVIEWER:'Reviewer', DT_VIEWER:'Viewer',
};

function groupGrants(user: User) {
  const roles = new Map<string, Grant[]>();
  for (const grant of user.grants) {
    const grants = roles.get(grant.role_code) ?? [];
    grants.push(grant);
    roles.set(grant.role_code, grants);
  }
  return [...roles].map(([code, grants]) => ({code, name:roleLabels[code] ?? code, grants}));
}

@Component({
  selector: 'app-users',
  imports: [ReactiveFormsModule, DatePipe, IconComponent, MatTooltip, ProblemPanelComponent, PagerComponent],
  templateUrl: './users.html',
  styleUrl: './users.css',
})
export class UserAdminPageComponent {
  private readonly dialogs = inject(MatDialog);
  private readonly destroy = inject(DestroyRef);
  private readonly api = inject(AdminApi);
  readonly auth = inject(AuthService);
  readonly directory = new Results(filters => this.api.users(filters));
  readonly records = this.directory.snapshot;
  readonly search = new FormControl('', {nonNullable:true, validators:[Validators.maxLength(120)]});
  readonly form = new FormGroup({search:this.search});
  readonly message = signal('');
  readonly scopeName = scopeName;
  readonly initials = initials;
  readonly segments = segments;
  // Status filters apply to the current server page. A new query or cursor starts with every row.
  readonly segment = linkedSignal<typeof segments[number]>(() => {
    this.directory.filters();
    this.directory.previous();
    return segments[0];
  });
  readonly counts = computed(() => {
    const users = this.records.value()?.items ?? [];
    return segments.map(segment => users.filter(segment.matches).length);
  });
  readonly rows = computed(() => this.records.value()?.items.filter(this.segment().matches)
    .map(user => ({user, roles:groupGrants(user)})) ?? []);

  clear() {
    this.search.reset();
    this.segment.set(segments[0]);
    this.find();
  }

  constructor() { this.directory.refresh(); }

  find() {
    this.search.markAsTouched();
    if (this.search.invalid) return;
    this.message.set('');
    const q = this.search.value.trim();
    this.directory.search(q ? {q} : {});
  }

  open(action: UserAction, target: User | null = null, grant?: Grant) {
    const page = this.records.value();
    if (!page || this.records.state() !== 'ready') return;
    if ((action === 'grant' || action === 'revoke') && !this.auth.allowed('core.role.manage')) return;
    this.message.set('');
    const data: UserActionData = {action, target, grant, scopes:page.scopes};
    this.dialogs.open<RoleAssignmentDialogComponent,UserActionData,User>(RoleAssignmentDialogComponent, {
      data, width:'550px', maxWidth:'96vw', restoreFocus:true, autoFocus:'first-tabbable',
      // A late animation callback must not move keystrokes back into a visible
      // field after the operator has started entering a temporary password.
      delayFocusTrap:false,
    }).afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(updated => {
      if (!updated) return;
      if (updated.id === this.auth.store.session()?.actor && ['disable','grant','revoke'].includes(action)) {
        this.auth.accessChanged();
        return;
      }
      this.message.set('Saved ' + updated.username + ' · Version ' + updated.version + '.');
      if (action === 'create') {
        this.search.setValue(updated.username);
        this.directory.search({q:updated.username});
      } else this.directory.refresh();
    });
  }
}
