import { Routes } from '@angular/router';
import { requireAccess } from '../core/session';

export const adminRoutes: Routes = [
  { path: 'users', loadComponent: () => import('./users').then(m => m.UserAdminPageComponent),
    data: { permission: 'core.user.manage' }, canActivate: [requireAccess] },
  { path: 'settings/demo', loadComponent: () => import('./demo').then(m => m.DemoManagementComponent),
    data: { permission:'core.config.manage' }, canActivate: [requireAccess] },
  { path: 'settings', loadComponent: () => import('./settings').then(m => m.SettingsPageComponent),
    data: { permission: 'core.config.manage' }, canActivate: [requireAccess], children: [] },
  { path: 'audit', loadComponent: () => import('./audit').then(m => m.AuditPageComponent),
    data: { permission: 'core.audit.read' }, canActivate: [requireAccess] },
];
