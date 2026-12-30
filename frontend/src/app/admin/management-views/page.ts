import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, computed, inject, linkedSignal, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EMPTY } from 'rxjs';
import { AuthService } from '../../core/session';
import { DtExerciseService, XtPipe } from '../../dt/api';
import { ExercisePreview } from '../../dt/exercises/preview';
import { FeedControlComponent } from '../../shared/feed-control';
import { IconComponent, initials } from '../../shared/icon';
import { AdminApi, Grant, User } from '../api';
import { LoadStatusComponent, PagerComponent, Results } from '../results';
import { accountLabel } from '../account-label';
import { RoleAssignmentDialogComponent, UserActionData, roleLabels, scopeName } from '../user-dialog';
import { assignments, groupByRole, operations, readiness, resolveView, type RoleHolder, selectOperations, views } from './model';

@Component({
  selector:'app-management-view',
  imports:[DatePipe, NgTemplateOutlet, RouterLink, XtPipe, ExercisePreview, FeedControlComponent, IconComponent,
    LoadStatusComponent, PagerComponent],
  templateUrl:'./page.html',
  styleUrls:['../page-heading.css','./page.css'],
})
export class ManagementViewComponent {
  private readonly auth = inject(AuthService);
  private readonly dialogs = inject(MatDialog);
  private readonly destroy = inject(DestroyRef);
  private readonly admin = inject(AdminApi);
  private readonly exercises = inject(DtExerciseService);
  readonly view = resolveView(inject(ActivatedRoute).snapshot.data['view']);
  readonly heading = this.view && views[this.view];
  readonly permitted = computed(() => !!this.heading && this.auth.allowed(this.heading.permission));
  readonly canGrant = computed(() => this.permitted() && this.auth.allowed('core.role.manage'));
  readonly canControl = computed(() => this.permitted() && this.auth.allowed('dt.feed.control'));
  readonly isOperations = this.view==='exercise-operations';
  readonly directory = new Results(params => !this.isOperations && this.permitted() ? this.admin.users(params) : EMPTY);
  readonly packages = new Results(params => this.isOperations && this.permitted() ?
    this.exercises.management(params['cursor']) : EMPTY);
  readonly listing = this.isOperations ? this.packages : this.directory;
  readonly snapshot = this.listing.snapshot;
  readonly message = signal('');
  readonly query = signal('');
  readonly roleLabels = roleLabels;
  readonly scopeName = scopeName;
  readonly accountLabel = accountLabel;
  readonly initials = initials;

  readonly users = computed(() => this.directory.snapshot.value()?.items ?? []);
  readonly roster = computed(() => assignments(this.users()));
  readonly checks = computed(() => readiness(this.users()));
  readonly feeds = computed(() => operations(this.packages.snapshot.value()?.items ?? []));
  readonly expanded = signal('');
  readonly controls = signal('');
  // Keep filters during a refresh. Reset them only when the user moves to another
  // page or a new server search succeeds, so a failed search keeps the old context.
  private readonly page = computed(() => [this.listing.filters()['q'],this.listing.previous().length].join('/'));
  readonly role = linkedSignal(() => {this.page();return '';});
  readonly scope = linkedSignal(() => {this.page();return '';});
  readonly status = linkedSignal(() => {this.page();return '';});
  readonly grouped = computed(() => groupByRole(this.roster(),this.role(),this.scope()));
  // Only the current set of visible accounts may hold an open assignment panel.
  readonly access = linkedSignal<{holder:RoleHolder; trigger:HTMLButtonElement}|null>(() => {
    this.grouped();
    return null;
  });
  readonly assignmentQuery = linkedSignal(() => {this.access();return '';});
  readonly matches = computed(() => {
    const grants=this.access()?.holder.grants ?? [];
    const term=this.assignmentQuery().trim().toLowerCase();
    if (!term) return grants;
    const scopes=this.directory.snapshot.value()?.scopes ?? [];
    return grants.filter(grant => scopeName(grant.scope_id,scopes).toLowerCase().includes(term));
  });
  readonly accounts = computed(() => this.checks().rows.filter(r => {
    switch(this.status()) {
      case 'due': return r.due;
      case 'disabled': return r.disabled;
      case 'missing': return r.missing;
      case 'service': return r.service;
      case 'ready': return r.ready;
      default: return true;
    }
  }));
  readonly filteredFeeds = computed(() => selectOperations(this.feeds().rows,this.query(),this.status()));

  constructor() {
    if (this.permitted()) this.listing.refresh();
  }

  refresh() {
    if (!this.permitted() || this.snapshot.busy()) return;
    if (this.snapshot.problem()) this.listing.retry();
    else this.listing.refresh();
  }

  find(event?:Event) {
    event?.preventDefault();
    if (!this.permitted() || this.isOperations || this.snapshot.busy()) return;
    const q = this.query().trim();
    this.message.set('');
    this.directory.search(q ? {q} : {});
  }

  clear() {
    this.role.set('');
    this.scope.set('');
    this.status.set('');
    this.query.set('');
    if (this.directory.filters()['q']) this.find();
  }

  showAccess(holder:RoleHolder, trigger:HTMLButtonElement) {
    this.access.set(this.access()?.holder===holder ? null : {holder,trigger});
  }

  closeAccess() {
    const trigger=this.access()?.trigger;
    this.access.set(null);
    trigger?.focus();
  }

  inspect(key:string) {
    this.controls.set('');
    this.expanded.update(current => current===key ? '' : key);
  }

  open(action:'enable'|'edit'|'grant'|'revoke', target:User, grant?:Grant) {
    const page = this.directory.snapshot.value();
    if (!this.permitted() || !page?.items.includes(target) || this.snapshot.state()!=='ready') return;
    if ((action==='grant' || action==='revoke') && !this.canGrant()) return;
    if (action==='revoke' && (!grant || !target.grants.includes(grant))) return;
    if (action==='grant' && target.status!=='active') return;
    this.message.set('');
    const data:UserActionData = {action,target,grant,scopes:page.scopes};
    this.dialogs.open<RoleAssignmentDialogComponent,UserActionData,User>(RoleAssignmentDialogComponent,{
      data, width:'550px', maxWidth:'96vw', restoreFocus:true, autoFocus:'first-tabbable', delayFocusTrap:false,
    }).afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(updated => {
      if (!updated) return;
      if (updated.id===this.auth.store.session()?.actor && (action==='grant' || action==='revoke')) {
        this.auth.accessChanged();
        return;
      }
      this.message.set('Saved '+accountLabel(updated)+' · Version '+updated.version+'.');
      this.directory.refresh();
    });
  }
}
