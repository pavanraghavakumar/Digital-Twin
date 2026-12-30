import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IconComponent, initials } from '../../shared/icon';
import { ProblemPanelComponent } from '../../shared/primitives';
import { FieldErrorComponent, passwordLength } from '../../shared/validation';
import { ProblemHandler, type Problem } from '../api';
import { ExerciseMenu } from '../exercise-menu';
import { AuthService } from '../session';

// Labels describe permissions already granted by the server. The legacy
// platform reset permission is shown by its scope in the account view.
const actions = new Map([
  ['core.archive.manage','Manage backups and recovery'],
  ['core.audit.read','Read audit history'],
  ['core.config.manage','Manage system settings'],
  ['core.demo.reset','Reset all scenarios'],
  ['core.role.manage','Manage role assignments'],
  ['core.user.manage','Manage user accounts'],
  ['dt.assumption.record','Record assumptions'],
  ['dt.baseline.create','Create baselines'],
  ['dt.clock.control','Control the exercise clock'],
  ['dt.decision.record','Record decisions'],
  ['dt.exercise.manage','Manage exercises'],
  ['dt.exercise.read','View exercise information'],
  ['dt.exercise.reset','Reset exercises'],
  ['dt.feed.control','Control the exercise feed'],
  ['dt.feed.run','Run the exercise feed'],
  ['dt.option.edit','Edit plan options'],
  ['dt.report.ingest','Import reports'],
  ['dt.review.write','Write reviews'],
  ['dt.run.execute','Run simulations'],
  ['dt.update.apply','Apply exercise updates'],
]);

function roleName(code: string) {
  const label = code.replace(/^DT_/, '').replaceAll('_', ' ').toLowerCase();
  return label.charAt(0).toUpperCase() + label.slice(1);
}

@Component({
  selector: 'app-account-views',
  imports: [DatePipe, RouterLink, IconComponent, ProblemPanelComponent, ReactiveFormsModule, FieldErrorComponent],
  templateUrl: './account-views.html',
  styleUrls: ['../../admin/page-heading.css', './account-views.css'],
})
export class AccountViewsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly menu = inject(ExerciseMenu);
  private readonly problems = inject(ProblemHandler);
  private readonly destroy = inject(DestroyRef);
  private readonly fb = inject(FormBuilder).nonNullable;
  readonly view = this.route.snapshot.data['view'] as 'profile' | 'access' | 'security';
  readonly title = this.route.snapshot.data['title'];
  readonly initials = initials;
  readonly actions = actions;
  readonly account = computed(() => {
    const user = this.auth.store.session();
    return user && !user.forced ? user : null;
  });
  readonly busy = signal<'verify' | 'password' | null>(null);
  readonly problem = signal<Problem | null>(null);
  readonly checkedAt = signal<number | null>(null);
  readonly selected = signal<string | null>(null);
  readonly search = signal('');
  readonly visiblePassword = signal<'current' | 'new' | 'confirm' | null>(null);
  readonly platformRoles = computed(() => (this.account()?.platformRoles ?? []).map(roleName));

  // This selector only inspects a grant. Selecting it must never switch the
  // active exercise, discard a draft, or combine rights across exercises.
  readonly scopes = computed(() => {
    const user = this.account();
    if (!user) return [];
    const roles = new Map(user.assignments?.map(item => [item.scope, item.roles]));
    const grants = new Map(user.grants.map(item => [item.exercise, item]));
    const open = new Map(this.menu.choices().map(item => [item.id, item]));
    const scopes = [...new Set([...roles.keys(), ...grants.keys()])].map(id => {
      const row = open.get(id), grant = grants.get(id);
      return {
        id, name: row ? row.code + ' · ' + row.name : id,
        roles: (roles.get(id) ?? []).map(roleName),
        permissions: grant?.permissions ?? [], active: !!grant,
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    if (user.permissions.length || user.platformRoles?.length) {
      scopes.unshift({
        id: '', name: 'Platform', roles: this.platformRoles(),
        permissions: user.permissions, active: true,
      });
    }
    return scopes;
  });
  readonly inspected = computed(() => {
    const id = this.selected() ?? this.auth.store.scope()?.exercise;
    return this.scopes().find(scope => scope.id === id) ?? this.scopes()[0];
  });
  readonly visiblePermissions = computed(() => {
    const query = this.search().trim().toLowerCase();
    return (this.inspected()?.permissions ?? []).filter(code => {
      const label = actions.get(code) || 'Granted permission';
      const reference = code === 'core.demo.reset' ? 'Platform-wide reset' : code;
      return !query || (label + ' ' + reference).toLowerCase().includes(query);
    });
  });
  inspect(id: string) {
    this.selected.set(id);
    this.search.set('');
  }
  readonly responsibilities = computed(() => {
    const counts = new Map<string, number>();
    for (const scope of this.scopes()) {
      if (scope.id) for (const role of scope.roles) counts.set(role, (counts.get(role) ?? 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  });

  readonly password = this.fb.group({
    current_password: ['', Validators.required],
    new_password: ['', [Validators.required, passwordLength]],
    confirm: ['', Validators.required],
  });

  constructor() {
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(() => {
      this.visiblePassword.set(null);
      this.password.reset();
    });
    this.destroy.onDestroy(() => this.password.reset());
  }

  verify() {
    if (this.busy() || !this.account()) return;
    this.visiblePassword.set(null);
    this.busy.set('verify');
    this.checkedAt.set(null);
    this.problem.set(null);
    this.auth.refresh().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.busy.set(null);
        this.checkedAt.set(Date.now());
      },
      error: (err: unknown) => this.failed(err),
    });
  }

  savePassword() {
    if (this.view !== 'security' || this.busy() || !this.account()) return;
    this.visiblePassword.set(null);
    this.password.markAllAsTouched();
    const { current_password, new_password, confirm } = this.password.getRawValue();
    if (this.password.invalid || new_password !== confirm || new_password === current_password) return;
    this.busy.set('password');
    this.checkedAt.set(null);
    this.problem.set(null);
    this.auth.password({ current_password, new_password }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.password.reset();
        void this.router.navigateByUrl('/login', {replaceUrl: true});
      },
      error: (err: unknown) => {
        this.password.controls.current_password.reset();
        this.failed(err);
      },
    });
  }

  private failed(err: unknown) {
    this.busy.set(null);
    this.problem.set(this.problems.explain(err));
  }
}
