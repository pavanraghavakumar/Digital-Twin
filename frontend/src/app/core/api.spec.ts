import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject, of, retry, throwError } from 'rxjs';
import { ApiClient, apiHeaders, ProblemHandler, Snapshot } from './api';
import { SessionStore } from './session';

describe('API contracts', () => {
  beforeEach(() => TestBed.configureTestingModule({
    providers: [provideHttpClient(withInterceptors([apiHeaders])), provideHttpClientTesting()],
  }));
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('keeps correlation, idempotency, CSRF and the precondition on retries', () => {
    TestBed.inject(SessionStore).establish({ actor: 'alice', csrf: 'nonce', expiresAt: Date.now() + 1000, permissions: [], grants: [] });
    const server = TestBed.inject(HttpTestingController);
    TestBed.inject(ApiClient).edit('001', { staff_minutes: 75 }, '"3"', 'event').pipe(retry(1)).subscribe();
    const first = server.expectOne('/api/v1/fixture/001');
    first.flush({}, {status: 503, statusText: 'Busy'});
    const second = server.expectOne('/api/v1/fixture/001');
    for (const { request } of [first, second]) {
      expect(request.headers.get('X-Correlation-ID')).toBe(first.request.headers.get('X-Correlation-ID'));
      expect(request.headers.get('X-CSRF-Token')).toBe('nonce');
      expect(request.headers.get('If-Match')).toBe('"3"');
      expect(request.headers.get('Idempotency-Key')).toBe('event');
    }
    second.flush({data_origin: 'synthetic', correlation_id: 'request', value: {
      id: '001', label: 'Example', basis: 'scripted', version: 4, staff_minutes: 75,
    }});
  });

  it('never sends session headers to a remote request or a public GET', () => {
    const http = TestBed.inject(HttpClient);
    const server = TestBed.inject(HttpTestingController);
    for (const uri of ['/api/v1/fixture', 'https://invalid.example/']) {
      http.get(uri).subscribe();
      const req = server.expectOne(uri);
      expect(req.request.headers.has('X-CSRF-Token')).toBe(false);
      req.flush({});
    }
  });

  it('rejects a missing synthetic marker', () => {
    const receiver = new Snapshot(TestBed.inject(ProblemHandler));
    receiver.load(TestBed.inject(ApiClient).health());
    TestBed.inject(HttpTestingController).expectOne('/api/v1/health').flush({ status: 'ok' });
    expect(receiver.state()).toBe('error');
    expect(receiver.value()).toBeNull();
  });

  it('does not replace the latest data with slow results, retains a stale snapshot and clears on access loss', () => {
    const now = new Date('2026-12-25T04:30:00Z');
    const s = new Snapshot<number>(new ProblemHandler(), () => now);
    const slow = new Subject<number>();
    s.load(slow);
    s.load(of(2));
    slow.next(1);
    expect(s.value()).toBe(2);
    s.load(throwError(() => new Error('offline')));
    expect(s.state()).toBe('stale');
    expect(s.value()).toBe(2);
    expect(s.checked()).toBe(now);
    s.load(throwError(() => new HttpErrorResponse({status: 403})));
    expect(s.state()).toBe('denied');
    expect(s.value()).toBeNull();
    expect(s.checked()).toBeNull();
  });

  it('retains field errors and current version for reconciliation without exposing hidden resources', () => {
    const handler = new ProblemHandler();
    const conflict = handler.explain(new HttpErrorResponse({ status: 409, error: {
      code: 'VERSION_CONFLICT', current_version: 4, correlation_id: 'r', errors: [{field: 'version', message: 'Stale'}],
    }}));
    expect(conflict.fields[0]?.field).toBe('version');
    expect(conflict.version).toBe(4);
    expect(conflict.reference).toBe('r');
    const missing = handler.explain(new HttpErrorResponse({status: 404, error: {errors: [{message:'secret'}]}}));
    expect(missing.fields).toEqual([]);
  });
});
