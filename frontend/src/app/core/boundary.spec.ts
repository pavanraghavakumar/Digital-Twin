import { HttpErrorResponse, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, retry, throwError } from 'rxjs';
import { routes } from '../app.routes';
import { ApiClient, apiHeaders, ProblemHandler, Snapshot } from './api';
import { SessionStore, type Session } from './session';

function identity(actor = 'operator'): Session {
  return {
    actor, csrf: 'csrf-' + actor, expiresAt: Date.now() + 120_000,
    permissions: [], grants: [{
      exercise: 'demo', generation: 'g1', version: 'v1',
      options: ['o1'], decisions: ['d1'], permissions: ['dt.exercise.read'],
      links: { picture: 'demo', replay: 'r1' },
    }],
  };
}

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(withInterceptors([apiHeaders])), provideHttpClientTesting(), provideRouter(routes)],
  });
});
afterEach(() => TestBed.inject(HttpTestingController).verify());

describe('ownership boundaries', () => {
  it('rejects malformed and ambiguous active grants instead of falling through to a different generation', () => {
    const store = TestBed.inject(SessionStore);
    const actor = identity();
    store.establish({ ...actor, expiresAt: NaN });
    expect(store.session()).toBeNull();
    store.establish({ ...actor, grants: [...actor.grants, { ...actor.grants[0]!, generation: 'g2' }] });
    expect(store.select('demo', 'g2')).toBe(false);
    expect(store.links()).toEqual([]);
  });

  it('clears stale shortcuts and scoped draft on a changed generation and stale legacy URL', async () => {
    const store = TestBed.inject(SessionStore);
    const router = TestBed.inject(Router);
    const harness = await RouterTestingHarness.create();
    store.establish(identity());
    await harness.navigateByUrl('/dt/exercises/demo/picture?generation=g1');
    store.remember({ key: 'demo', text:'private', version: 1 });
    expect(store.links()).toHaveLength(2);
    const server = TestBed.inject(HttpTestingController);
    const pending = server.expectOne('/api/v1/dt/exercises/demo/status');
    await harness.navigateByUrl('/dt/exercises/demo/picture?generation=g0');
    expect(router.url).toBe('/dt/exercises');
    expect(store.links()).toEqual([]);
    expect(store.draft()).toBeNull();
    expect(pending.cancelled).toBe(true);
    server.expectOne('/api/v1/dt/exercises').flush({data_origin:'synthetic',items:[],next_cursor:null,total:0});
    await harness.navigateByUrl('/dt/options/o1?generation=g0');
    expect(router.url).toBe('/dt/exercises');
    await harness.navigateByUrl('/dt/exercises/demo/options/o1?generation=g1&generation=g2');
    expect(router.url).toBe('/dt/exercises');
  });

  for (const status of [200, 401, 403]) {
    it('discards a delayed ' + status + ' for an earlier identity without disturbing its replacement', () => {
      const store = TestBed.inject(SessionStore);
      const server = TestBed.inject(HttpTestingController);
      store.establish(identity());
      const received = vi.fn();
      const failure = vi.fn();
      TestBed.inject(ApiClient).fixture().subscribe({next: received, error: failure});
      const pending = server.expectOne((r) => r.url === '/api/v1/fixture');
      store.establish(identity('replacement'));
      pending.flush({ data_origin: 'synthetic', items: [], next_cursor: null, total: 0 }, {status, statusText: 'Delayed response'});
      expect(store.session()?.actor).toBe('replacement');
      expect(received).not.toHaveBeenCalled();
      expect(failure).toHaveBeenCalledOnce();
    });
  }

  it('never retries an old edit as the next user', () => {
    const store = TestBed.inject(SessionStore);
    const server = TestBed.inject(HttpTestingController);
    store.establish(identity());
    const failed = vi.fn();
    TestBed.inject(ApiClient).edit('001', {staff_minutes:75}, '"1"').pipe(retry(1)).subscribe({error:failed});
    const pending = server.expectOne('/api/v1/fixture/001');
    store.establish(identity('replacement'));
    pending.flush({}, {status:503, statusText:'Later'});
    server.expectNone('/api/v1/fixture/001');
    expect(failed).toHaveBeenCalledOnce();
    expect(store.session()?.actor).toBe('replacement');
  });

  it('discards protected state on a generation conflict instead of labelling it stale', () => {
    const store = TestBed.inject(SessionStore);
    store.establish(identity());
    store.select('demo', 'g1');
    store.remember({ key: 'demo', text:'private', version: 1 });
    const snapshot = new Snapshot<unknown>(new ProblemHandler());
    snapshot.load(of('old data'));
    snapshot.load(TestBed.inject(ApiClient).fixture());
    TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/fixture')
      .flush({code:'STALE_GENERATION'}, {status:409,statusText:'Conflict'});
    expect(snapshot.value()).toBeNull();
    expect(snapshot.checked()).toBeNull();
    expect(snapshot.problem()?.message).toContain('generation');
    expect(store.draft()).toBeNull();
    expect(store.scope()).toBeNull();
  });
});

describe('response admission', () => {
  const row = { id:'001', label:'Example', version:1, basis:'scripted', staff_minutes: null };
  const page = { data_origin:'synthetic', items:[row], total:1, next_cursor:null };
  for (const [description, broken] of Object.entries({
    'null list': { ...page, items:null },
    'duplicate keys': { ...page, total:2, items:[row,row] },
    'negative effort': { ...page, items:[{ ...row, staff_minutes:-1 }] },
    'unknown basis': { ...page, items:[{ ...row, basis:'untrusted' }] },
    'contradictory count': { ...page, total:0 },
  })) {
    it('preserves the last verified snapshot on ' + description, () => {
      const s = new Snapshot<unknown>(new ProblemHandler());
      s.load(of(page));
      s.load(TestBed.inject(ApiClient).fixture());
      TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/fixture').flush(broken);
      expect(s.state()).toBe('stale');
      expect(s.value()).toBe(page);
      expect(s.problem()?.message).toContain('verify');
    });
  }

  it('prevents contradictory health metadata from advertising the workspace as operational', () => {
    const s = new Snapshot<unknown>(new ProblemHandler());
    s.load(TestBed.inject(ApiClient).health());
    TestBed.inject(HttpTestingController).expectOne('/api/v1/health').flush({
      data_origin:'synthetic', status:'ok', database:'unavailable', feed:'offline', worker:'running',
      last_feed_contact_at:null, oldest_waiting_ms:null, failed_jobs:0, schema:'unknown', sqlite_version:'3.53.1',
    });
    expect(s.state()).toBe('error');
    expect(s.value()).toBeNull();
  });

  it('gives a safe retry time and does not echo malformed server hints', () => {
    const explain = (delay: string) => new ProblemHandler().explain(new HttpErrorResponse({
      status:429, headers:new HttpHeaders({'Retry-After':delay}),
    })).message;
    expect(explain('60')).toContain('60 seconds');
    expect(explain('1')).toContain('1 second.');
    expect(explain('Sat, 26 Dec 2026 12:00:00 GMT')).toContain('12:00:00 GMT');
    expect(explain('invalid-response-data')).not.toContain('invalid-response-data');
  });

  it('rejects unmarked edit results', () => {
    const s = new Snapshot<unknown>(new ProblemHandler());
    s.load(TestBed.inject(ApiClient).edit('001', {staff_minutes:75}, '"1"'));
    TestBed.inject(HttpTestingController).expectOne('/api/v1/fixture/001').flush({ value: row, correlation_id:'r' });
    expect(s.state()).toBe('error');
    expect(s.value()).toBeNull();
  });

  it('does not expose missing protected snapshots on any access or scope error', () => {
    for (const status of [401,403,404]) {
      const s = new Snapshot<string>(new ProblemHandler());
      s.load(of('permitted'));
      s.load(throwError(() => new HttpErrorResponse({status})));
      expect(s.state()).toBe('denied');
      expect(s.value()).toBeNull();
    }
  });
});
