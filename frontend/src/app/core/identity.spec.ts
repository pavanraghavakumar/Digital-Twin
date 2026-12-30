import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { apiHeaders, ProblemHandler } from './api';
import { FieldErrorComponent } from '../shared/validation';
import { verifiedIdentity } from './identity';
import type { GetCurrentUserResponse } from './openapi';
import { AuthService, SessionStore } from './session';

function identity(): GetCurrentUserResponse {
  return {
    data_origin: 'synthetic', user_id:'test', username:'demo', user_version:1, display_name:'Example',
    csrf_token:'fresh', must_change_password:false,
    idle_expires_at:new Date(Date.now()+1_800_000).toISOString(), expires_at:new Date(Date.now()+7_200_000).toISOString(),
    permissions:['dt.exercise.read','dt.exercise.manage'], scopes:['A','B'],
    grants:[
      {role_code:'DT_PLANNER',scope_id:'A',generation:'a',content_version:'v1',permissions:['dt.exercise.read','dt.exercise.manage']},
      {role_code:'DT_VIEWER',scope_id:'B',generation:'b',content_version:'v2',permissions:['dt.exercise.read']},
    ],
  };
}

beforeEach(() => TestBed.configureTestingModule({
  providers:[provideHttpClient(withInterceptors([apiHeaders])),provideHttpClientTesting()],
}));
afterEach(() => TestBed.inject(HttpTestingController).verify());

it('uses a pre-login challenge then the new session for every write including logout', () => {
  const auth = TestBed.inject(AuthService);
  const server = TestBed.inject(HttpTestingController);
  auth.bootstrap().subscribe(token => auth.login({username:'demo',password:'temporary only'},token).subscribe());
  server.expectOne('/api/v1/auth/bootstrap').flush({data_origin:'synthetic',csrf_token:'challenge'});
  const login = server.expectOne('/api/v1/auth/login');
  expect(login.request.headers.get('X-CSRF-Token')).toBe('challenge');
  login.flush(identity());
  expect(auth.landing()).toBe('/dt/dashboard');
  expect(auth.allowed('dt.exercise.manage')).toBe(false);
  expect(auth.store.select('B','b')).toBe(true);
  expect(auth.store.scope()?.permissions).toEqual(['dt.exercise.read']);
  auth.store.remember({key:'note',version:1,text:'private'});
  auth.logout().subscribe();
  const logout = server.expectOne('/api/v1/auth/logout');
  expect(logout.request.headers.get('X-CSRF-Token')).toBe('fresh');
  logout.flush(null,{status:204,statusText:'No Content'});
  expect(auth.store.session()).toBeNull();
  auth.store.establish(verifiedIdentity(identity()));
  expect(auth.store.draft()).toBeNull();
});

it('checks the session absolute limit even when the server extends idle time', () => {
  const auth = TestBed.inject(AuthService);
  const user = verifiedIdentity(identity());
  auth.store.establish(user);
  auth.store.updateIdle(new Date(user.absolute! + 600_000).toISOString());
  expect(auth.store.session()?.expiresAt).toBe(user.absolute);
  auth.store.tick(user.absolute! - 120_000);
  expect(auth.store.warning()).toBe(true);
  auth.store.tick(user.absolute!);
  expect(auth.store.session()).toBeNull();
});

it('allows forced password change only and keeps an invalid current password recoverable', () => {
  const auth = TestBed.inject(AuthService);
  const server = TestBed.inject(HttpTestingController);
  auth.store.establish(verifiedIdentity({...identity(),must_change_password:true}));
  expect(auth.landing()).toBe('/account/password');
  expect(auth.allowed('dt.exercise.read')).toBe(false);
  auth.password({current_password:'invalid',new_password:'long enough'}).subscribe({error: () => {}});
  const change = server.expectOne('/api/v1/auth/password');
  expect(change.request.headers.get('X-CSRF-Token')).toBe('fresh');
  change.flush({code:'CURRENT_PASSWORD_INVALID',errors:[{field:'current_password',message:'Check your password.'}]},
    {status:403,statusText:'Invalid'});
  expect(auth.landing()).toBe('/account/password');
});

it('preserves distinct hidden drafts only for matching permissions, scope pins, role and account version', () => {
  const store = new SessionStore();
  for (const change of [
    (u: GetCurrentUserResponse) => u.grants[0]!.generation = 'other',
    (u: GetCurrentUserResponse) => u.grants[0]!.content_version = 'v3',
    (u: GetCurrentUserResponse) => u.grants[0]!.role_code = 'DT_REVIEWER',
    (u: GetCurrentUserResponse) => u.grants[0]!.permissions.pop(),
    (u: GetCurrentUserResponse) => u.user_version++,
    (u: GetCurrentUserResponse) => u.user_id = 'new-user',
  ]) {
    store.establish(verifiedIdentity(identity()));
    store.remember({key:'first',version:1,text:'one'});
    store.remember({key:'second',version:1,text:'two'});
    store.expire();
    expect(store.recall('first')).toBeUndefined();
    store.establish(verifiedIdentity(identity()));
    expect(store.recall('first')?.text).toBe('one');
    expect(store.recall('second')?.text).toBe('two');
    store.expire();
    const next = identity();
    change(next);
    store.establish(verifiedIdentity(next));
    expect(store.draft()).toBeNull();
  }
});

it('rejects malformed or contradictory identities before exposing navigation', () => {
  const user = identity();
  expect(() => verifiedIdentity({...user,data_origin:undefined})).toThrow();
  expect(() => verifiedIdentity({...user,expires_at:'never'})).toThrow();
  expect(() => verifiedIdentity({...user,scopes:['A']})).toThrow();
  expect(() => verifiedIdentity({...user,grants:[...user.grants,{...user.grants[0]!,generation:'other'}]})).toThrow();
});


describe('role-specific authentication lifetime', () => {
  const paths = [
    ['PLATFORM_ADMIN','core.user.manage','/admin/dashboard'],
    ['SECURITY_AUDITOR','core.audit.read','/admin/audit/dashboard'],
    ['DT_PLANNER','dt.exercise.read','/dt/dashboard'],
    ['DT_REVIEWER','dt.exercise.read','/dt/dashboard'],
    ['DT_DECISION_OWNER','dt.exercise.read','/dt/dashboard'],
    ['DT_VIEWER','dt.exercise.read','/dt/dashboard'],
  ] as const;

  for (const [role,permission,path] of paths) {
    it('enforces first use, password revocation, warning and expiry for ' + role, () => {
      const auth = TestBed.inject(AuthService);
      const server = TestBed.inject(HttpTestingController);
      const first = {
        ...identity(), must_change_password:true, user_id:'user-' + role, permissions:[], scopes:[], grants:[],
      };
      auth.login({username:first.username,password:'temporary only'}, 'single-use').subscribe();
      server.expectOne('/api/v1/auth/login').flush(first);
      expect(auth.landing()).toBe('/account/password');
      expect(auth.allowed(permission)).toBe(false);
      expect(auth.allowed('signed-in')).toBe(true);
      auth.store.remember({key:'restricted',version:1,text:'discard'});
      expect(auth.store.draft()).toBeNull();

      auth.password({current_password:'temporary only',new_password:'updated for this test'}).subscribe();
      server.expectOne('/api/v1/auth/password').flush(null,{status:204,statusText:'No Content'});
      expect(auth.store.session()).toBeNull();
      expect(auth.landing()).toBe('/login');

      const operational = role.startsWith('DT_');
      const current = {
        ...first, user_version:2, must_change_password:false, csrf_token:'rotated',
        permissions:[permission], scopes:operational ? ['A'] : [], grants:[{
          role_code:role, scope_id:operational ? 'A' : null, generation:operational ? 'a' : null,
          content_version:operational ? 'v1' : null, permissions:[permission],
        }],
      };
      auth.login({username:current.username,password:'updated for this test'}, 'single-use-2').subscribe();
      server.expectOne('/api/v1/auth/login').flush(current);
      expect(auth.landing()).toBe(path);
      expect(auth.allowed(permission)).toBe(true);
      const expires = auth.store.session()!.expiresAt;
      auth.store.tick(expires-120_001);
      expect(auth.store.warning()).toBe(false);
      auth.store.tick(expires-120_000);
      expect(auth.store.warning()).toBe(true);
      auth.store.remember({key:'restricted',version:1,text:'unpublished'});
      const pause = vi.fn();
      auth.store.accessLost.subscribe(pause);
      auth.store.tick(expires);
      expect(pause).toHaveBeenCalledOnce();
      expect(auth.store.warning()).toBe(false);
      expect(auth.store.draft()).toBeNull();
      expect(auth.landing()).toBe('/login');
      expect(auth.allowed(permission)).toBe(false);
    });
  }

  it('rejects a delayed identity refresh after logout even if it succeeded on the server', () => {
    const auth = TestBed.inject(AuthService);
    const server = TestBed.inject(HttpTestingController);
    auth.store.establish(verifiedIdentity(identity()));
    auth.store.remember({key:'restricted',version:1,text:'unpublished'});
    const restored = vi.fn();
    const stale = vi.fn();
    auth.refresh().subscribe({next:restored,error:stale});
    const me = server.expectOne('/api/v1/auth/me');
    auth.logout().subscribe();
    server.expectOne('/api/v1/auth/logout').flush(null,{status:204,statusText:'No Content'});
    me.flush(identity());
    expect(restored).not.toHaveBeenCalled();
    expect(stale).toHaveBeenCalledOnce();
    expect(auth.store.session()).toBeNull();
    auth.store.establish(verifiedIdentity(identity()));
    expect(auth.store.recall('restricted')).toBeUndefined();
  });

  it('discards incompatible suspended drafts even after a new grant reinstates the same role', () => {
    const store = TestBed.inject(SessionStore);
    const original = identity();
    store.establish(verifiedIdentity(original));
    store.remember({key:'first',version:3,text:'suspended'});
    store.expire();
    store.establish(verifiedIdentity({...original,user_version:original.user_version+2}));
    expect(store.draft()).toBeNull();
  });
});

describe('suspended and replaced identity boundaries', () => {
  it('removes stale exercise assignments as well as active evidence on generation invalidation', () => {
    const auth = TestBed.inject(AuthService);
    const user = identity();
    auth.store.establish(verifiedIdentity(user));
    for (const [id,generation] of [['A','a'],['B','b']] as const) {
      expect(auth.store.select(id,generation)).toBe(true);
      auth.store.invalidateScope();
      expect(auth.store.session()?.assignments?.some(item => item.scope === id)).toBe(false);
    }
    expect(auth.allowed('dt.exercise.read')).toBe(false);
    expect(auth.landing()).toBe('/denied');
  });

  for (const operation of ['login','restore']) {
    it('blocks a late ' + operation + ' after another tab invalidates a signed-out client', () => {
      const auth = TestBed.inject(AuthService);
      const server = TestBed.inject(HttpTestingController);
      const accepted = vi.fn();
      const blocked = vi.fn();
      const pending = operation === 'login'
        ? auth.login({username:'demo', password:'temporary only'},'once') : auth.refresh();
      pending.subscribe({next:accepted,error:blocked});
      const request = server.expectOne('/api/v1/auth/' + (operation === 'login' ? 'login':'me'));
      auth.store.clear();
      request.flush(identity());
      expect(auth.store.session()).toBeNull();
      expect(accepted).not.toHaveBeenCalled();
      expect(blocked).toHaveBeenCalledOnce();
    });
  }

  it('never restores a draft after sign-out returns an already expired session', () => {
    const auth = TestBed.inject(AuthService);
    const server = TestBed.inject(HttpTestingController);
    const user = verifiedIdentity(identity());
    auth.store.establish(user);
    auth.store.remember({key:'private',text:'hidden draft',version:1});
    auth.logout().subscribe({error: () => {}});
    server.expectOne('/api/v1/auth/logout').flush({code:'SESSION_EXPIRED'}, {status:401,statusText:'Expired'});
    auth.store.establish(user);
    expect(auth.store.recall('private')).toBeUndefined();
  });

  it('does not send a protected read once the request discovers local expiry', () => {
    const auth = TestBed.inject(AuthService);
    const server = TestBed.inject(HttpTestingController);
    const user = verifiedIdentity(identity());
    auth.store.establish({...user, expiresAt:100}, 50);
    const blocked = vi.fn();
    auth.refresh().subscribe({error:blocked});
    const pending = server.match('/api/v1/auth/me');
    expect(pending).toHaveLength(0);
    expect(auth.store.session()).toBeNull();
    expect(blocked).toHaveBeenCalledOnce();
  });

  it('does not switch a running page to another cookie identity during a refresh', () => {
    const auth = TestBed.inject(AuthService);
    const server = TestBed.inject(HttpTestingController);
    auth.store.establish(verifiedIdentity(identity()));
    auth.store.remember({key:'private',text:'hidden draft',version:1});
    const blocked = vi.fn();
    auth.refresh().subscribe({error:blocked});
    server.expectOne('/api/v1/auth/me').flush({...identity(),user_id:'another',csrf_token:'other'});
    expect(auth.store.session()).toBeNull();
    expect(blocked).toHaveBeenCalledOnce();
    auth.store.establish(verifiedIdentity(identity()));
    expect(auth.store.recall('private')).toBeUndefined();
  });
});


describe('untrusted fields and grant shapes', () => {
  it('does not let an exercise assignment with a missing scope promote its permissions to global', () => {
    const user = identity();
    user.grants[0]!.scope_id = null;
    expect(() => verifiedIdentity(user)).toThrow();
  });

  it('rejects repeated copies of the same role assignment', () => {
    const user = identity();
    user.grants.push({...user.grants[0]!});
    expect(() => verifiedIdentity(user)).toThrow();
  });

  it('discards malformed field errors while keeping the valid corrections', () => {
    const errors = [null,{field:3,message:'Invalid'}, {field:'username',message:{}},
      {field:'body.username',message:'Enter a username.'}];
    const problem = new ProblemHandler().explain(new HttpErrorResponse({status:422,error:{code:'VALIDATION_FAILED',errors}}));
    expect(problem.fields).toEqual([{field:'body.username', message:'Enter a username.'}]);
  });

  it('dismisses a correction after that field is edited without retaining the attempted password', () => {
    const control = new FormControl('');
    const fixture = TestBed.createComponent(FieldErrorComponent);
    fixture.componentRef.setInput('control',control);
    fixture.componentRef.setInput('name','current_password');
    const problem = {code:'CURRENT_PASSWORD_INVALID',message:'Correct the field.',
      fields:[{field:'current_password',message:'Check the current password.'}]};
    fixture.componentRef.setInput('problem',problem);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Check the current password.');
    control.setValue('revised');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toBe('');
    fixture.componentRef.setInput('problem',{...problem});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Check the current password.');
  });
});
