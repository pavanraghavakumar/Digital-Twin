import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink, type Routes } from '@angular/router';
import { AuthService, legacyRedirect, requireAccess } from '../core/session';
import { EmptyStateComponent } from '../shared/primitives';

@Component({
  selector: 'app-exercise-outlet', imports: [EmptyStateComponent, RouterLink],
  template: `<section class="panel account"><h1>{{ route.snapshot.data['title'] }}</h1>
    @if (route.snapshot.data['title'] === 'Exercises' && auth.store.session()?.assignments?.length) {
      <p class="muted">Your exercise assignments</p>
      <dl class="records">
        @for (item of auth.store.session()?.assignments; track item.scope) {
          <div><dt>{{ item.scope }}</dt><dd>{{ item.roles.join(' · ') }}</dd></div>
        }
      </dl>
    } @else { <app-empty-state message="No verified exercise data is available for this view." /> }
    <a routerLink="/">Return to system overview</a></section>`,
})
export class ExerciseOutletComponent { readonly auth = inject(AuthService); readonly route = inject(ActivatedRoute); }

// Individual features replace their outlet as their server contracts become available.
export const dtRoutes: Routes = [
  ...['options', 'decisions'].map((kind) => ({
    path: kind + '/:id', component: ExerciseOutletComponent, data: { kind }, canActivate: [legacyRedirect],
  })),
  ...Object.entries({
    '': 'Exercises', picture: 'Site picture', unresolved: 'Unresolved reports',
    geography: 'Geography', baselines: 'Baselines', options: 'Options', 'options/:oid': 'Edit option',
    'runs/:id': 'Run replay', 'comparisons/:id': 'Compare', decisions: 'Decisions',
    'decisions/:id': 'Decision detail', 'batches/:id': 'Batch results',
    'rehearsals/:id': 'Rehearsal', review: 'Review',
  }).map(([suffix, title]) => ({
    path: suffix ? 'exercises/:xid/' + suffix : 'exercises',
    component: ExerciseOutletComponent,
    data: { title, permission: 'dt.exercise.read' },
    canActivate: [requireAccess],
    runGuardsAndResolvers: 'paramsOrQueryParamsChange' as const,
  })),
];
