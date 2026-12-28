import { accountPages } from './core/pages';
import { Routes } from '@angular/router';
import { requireAccess, signedOut } from './core/session';

const account = () => import('./core/account').then((m) => m.AccountComponent);

export const routes: Routes = [
  { path: '', pathMatch: 'full', loadComponent: () => import('./core/overview').then((m) => m.OverviewComponent) },
  { path: 'login', loadComponent: account, canActivate: [signedOut], data: { title: 'Sign in' } },
  { path: 'account/password', loadComponent: account, canActivate: [requireAccess],
    data: { title: 'Change password', permission: 'signed-in', requiredResetOnly: true } },
  ...accountPages.map(page=>({
    path:'account/'+page.path, canActivate:[requireAccess],
    loadComponent:()=>import('./core/account-views/account-views').then(m=>m.AccountViewsComponent),
    data:{permission:page.permission, requiresWorkspace:true, title:page.label, view:page.view},
  })),
  { path: 'denied', loadComponent: account, canActivate: [requireAccess],
    data: { title: 'Access unavailable', permission: 'signed-in' } },
  { path: 'dt', loadChildren: () => import('./dt/routes').then((m) => m.dtRoutes) },
  { path: 'admin', loadChildren: () => import('./admin/routes').then((m) => m.adminRoutes) },
  { path: '**', redirectTo: '' },
];
