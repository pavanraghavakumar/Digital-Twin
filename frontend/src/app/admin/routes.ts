import { managementPages, auditPages } from '../core/pages';
import { Routes } from '@angular/router';
import { requireAccess } from '../core/session';

export const adminRoutes: Routes = [
  { path: 'users', loadComponent: () => import('./users').then(m => m.UserAdminPageComponent),
    data: { permission: 'core.user.manage' }, canActivate: [requireAccess] },
  { path: 'settings/demo', loadComponent: () => import('./demo').then(m => m.DemoManagementComponent),
    data: { permission:'core.config.manage' }, canActivate: [requireAccess] },
  { path: 'settings', loadComponent: () => import('./settings').then(m => m.SettingsPageComponent),
    data: { permission: 'core.config.manage' }, canActivate: [requireAccess], children: [] },
  ...managementPages.map(page=>({
    path:page.path, canActivate:[requireAccess],
    loadComponent:()=>import('./management-views/page').then(m=>m.ManagementViewComponent),
    data:{permission:page.permission, title:page.label, view:page.view},
  })),
  ...auditPages.map(page=>({
    path:page.path, canActivate:[requireAccess],
    loadComponent:()=>import('./audit-views/view').then(m=>m.AuditViewComponent),
    data:{permission:page.permission, title:page.label, view:page.view},
  })),
  { path: 'audit', loadComponent: () => import('./audit').then(m => m.AuditPageComponent),
    data: { permission: 'core.audit.read' }, canActivate: [requireAccess] },
];
