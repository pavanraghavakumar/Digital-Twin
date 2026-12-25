import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink, type Routes } from '@angular/router';
import { requireAccess } from '../core/session';

@Component({
  selector: 'app-administration-outlet', imports: [RouterLink],
  template: `<section class="panel account"><h1>{{ route.snapshot.data['title'] }}</h1>
    <p>No verified administrative data is available for this view.</p>
    <a routerLink="/">Return to system overview</a></section>`,
})
export class AdministrationOutletComponent { readonly route = inject(ActivatedRoute); }

export const adminRoutes: Routes = [
  ['users', 'Users', 'core.user.manage'],
  ['settings', 'Settings', 'core.config.manage'],
  ['audit', 'Audit history', 'core.audit.read'],
].map(([path, title, permission]) => ({
  path, component: AdministrationOutletComponent, data: { title, permission }, canActivate: [requireAccess],
}));
