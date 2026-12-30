import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { apiHeaders } from '../api';
import { verifiedIdentity } from '../identity';
import type { GetCurrentUserResponse } from '../openapi';
import { SessionStore } from '../session';
import { AccountViewsComponent } from './account-views';

function identity(): GetCurrentUserResponse {
  return {
    user_id: 'operator', username: 'demo', display_name: 'Test operator', user_version: 4,
    csrf_token: 'test-private-token', must_change_password: false, data_origin: 'synthetic',
    idle_expires_at: new Date(Date.now() + 1_800_000).toISOString(),
    expires_at: new Date(Date.now() + 7_200_000).toISOString(),
    scopes: ['A', 'B', 'C'], permissions: ['core.audit.read', 'dt.exercise.read', 'dt.option.edit'],
    grants: [
      {role_code:'SECURITY_AUDITOR', scope_id:null, generation:null, content_version:null, permissions:['core.audit.read']},
      {role_code:'DT_PLANNER', scope_id:'A', generation:'a', content_version:'1', permissions:['dt.exercise.read','dt.option.edit']},
      {role_code:'DT_VIEWER', scope_id:'B', generation:'b', content_version:'1', permissions:['dt.exercise.read']},
      {role_code:'DT_VIEWER', scope_id:'C', generation:null, content_version:null, permissions:['dt.exercise.read']},
    ],
  };
}

describe('Account pages', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers:[provideHttpClient(withInterceptors([apiHeaders])), provideHttpClientTesting(), provideRouter(routes)],
    });
    TestBed.inject(SessionStore).establish(verifiedIdentity(identity()));
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('shows verified roles and refreshes without exposing private session values', async () => {
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/account/profile', AccountViewsComponent);
    expect(harness.routeNativeElement?.textContent).toContain('Security auditor');
    expect(harness.routeNativeElement?.textContent).toContain('Planner');
    expect(harness.routeNativeElement?.innerHTML).not.toContain('test-private-token');
    page.verify();
    page.verify();
    TestBed.inject(HttpTestingController).expectOne('/api/v1/auth/me').flush(identity());
    expect(page.checkedAt()).toBeGreaterThan(0);
    TestBed.inject(SessionStore).clear();
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).not.toContain('Test operator');
  });

  it('inspects scopes independently without changing selection or exposing grants from another exercise', async () => {
    const store = TestBed.inject(SessionStore);
    store.select('A','a');
    store.remember({key:'draft',version:1,exercise:'A',generation:'a',text:'Draft text'});
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/account/access', AccountViewsComponent);
    expect(page.inspected()?.permissions).toContain('dt.option.edit');
    const select = harness.routeNativeElement!.querySelector('select')!;
    select.value = 'B';
    select.dispatchEvent(new Event('change'));
    harness.detectChanges();
    expect(page.inspected()?.permissions).toEqual(['dt.exercise.read']);
    expect(harness.routeNativeElement?.textContent).not.toContain('dt.option.edit');
    page.selected.set('C');
    expect(page.inspected()).toMatchObject({active:false, permissions:[]});
    page.selected.set('');
    expect(page.inspected()?.permissions).toEqual(['core.audit.read']);
    expect(store.scope()?.exercise).toBe('A');
    expect(store.draft()?.text).toBe('Draft text');
  });

  it('rejects mismatch, reuse and short passwords locally and sends only the necessary fields once', async () => {
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/account/security', AccountViewsComponent);
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const server = TestBed.inject(HttpTestingController);
    const current_password = 'test only previous', new_password = 'test only updated';
    for (const [next, confirm] of [['short','short'], [current_password,current_password], [new_password,'different']] as const) {
      page.password.setValue({current_password, new_password:next, confirm});
      page.savePassword();
      server.expectNone('/api/v1/auth/password');
    }
    page.password.setValue({current_password, new_password, confirm:new_password});
    page.savePassword();
    page.savePassword();
    const request = server.expectOne('/api/v1/auth/password');
    expect(request.request.body).toEqual({current_password, new_password});
    expect(request.request.headers.get('X-CSRF-Token')).toBe('test-private-token');
    request.flush(null,{status:204,statusText:'No Content'});
    expect(page.password.getRawValue()).toEqual({current_password:'',new_password:'',confirm:''});
    expect(TestBed.inject(SessionStore).session()).toBeNull();
    expect(go).toHaveBeenCalledWith('/login', {replaceUrl:true});
    go.mockRestore();
  });

  it('filters granted actions by name and code, then clears search on a workspace change', async () => {
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/account/access', AccountViewsComponent);
    page.inspect('A');
    page.search.set(' EDIT PLAN ');
    expect(page.visiblePermissions()).toEqual(['dt.option.edit']);
    page.search.set('dt.exercise');
    expect(page.visiblePermissions()).toEqual(['dt.exercise.read']);
    page.search.set('audit');
    expect(page.visiblePermissions()).toEqual([]);
    page.inspect('B');
    expect(page.search()).toBe('');
    expect(page.visiblePermissions()).toEqual(['dt.exercise.read']);
    page.inspect('C');
    expect(page.visiblePermissions()).toEqual([]);
  });

  it('shows only the requested password field and hides it on an invalid submit', async () => {
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/account/security', AccountViewsComponent);
    const root = harness.routeNativeElement!;
    const buttons = root.querySelectorAll<HTMLButtonElement>('.reveal');
    expect(buttons.length).toBe(3);
    for (const button of buttons) {
      button.click();
      harness.detectChanges();
      expect(root.querySelectorAll('.secret input[type=text]')).toHaveLength(1);
      expect(button.parentElement!.querySelector('input')?.type).toBe('text');
    }
    page.savePassword();
    harness.detectChanges();
    expect(root.querySelectorAll('.secret input[type=password]')).toHaveLength(3);
    TestBed.inject(HttpTestingController).expectNone('/api/v1/auth/password');
  });
});
