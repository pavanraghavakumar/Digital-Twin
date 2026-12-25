import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../core/session';
import { AdminApi, Grant, User } from './api';
import { LoadStatusComponent, PagerComponent, Results } from './results';
import { RoleAssignmentDialogComponent, UserAction, UserActionData, scopeName } from './user-dialog';

@Component({
  selector: 'app-users',
  imports: [ReactiveFormsModule, LoadStatusComponent, PagerComponent],
  templateUrl: './users.html',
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
