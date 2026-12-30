import { HttpClient, HttpContext, HttpContextToken, HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, Subscription, catchError, map, throwError, timeout } from 'rxjs';
import { SessionStore } from './session';
import { InvalidPayload } from './identity';
import type { Fixture, GetHealthData, GetHealthResponse as Health, ListFixtureData, ListFixtureResponse as FixturePage, EditFixtureData, EditFixtureResponse as FixtureResult } from './openapi';

export const EDIT_TAG = new HttpContextToken<string | null>(() => null);
export const REQUEST_ID = new HttpContextToken(() => crypto.randomUUID());
const OWNER = new HttpContextToken<number | null>(() => null);
const staleContext = () => new HttpErrorResponse({ status: 409, error: { code: 'ACCESS_CONTEXT_CHANGED' } });
const invalidated = new Set(['STALE_GENERATION', 'GENERATION_STALE', 'ACCESS_CONTEXT_CHANGED']);

export const apiHeaders: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/v1/')) return next(request);
  const session = inject(SessionStore);
  const owner = request.context.get(OWNER) ?? session.revision;
  session.tick(Date.now());
  request.context.set(OWNER, owner);
  // A retry carries the original context. Never resubmit a prior user's action as their successor.
  if (session.revision !== owner) return throwError(staleContext);
  const headers: Record<string, string> = { 'X-Correlation-ID': request.context.get(REQUEST_ID) };
  const tag = request.context.get(EDIT_TAG);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const token = request.url === '/api/v1/auth/login' ? null : session.session()?.csrf;
    if (token) headers['X-CSRF-Token'] = token;
    if (tag !== null) headers['If-Match'] = tag;
  }
  return next(request.clone({ setHeaders: headers })).pipe(
    map((event) => {
      session.tick(Date.now());
      if (session.revision !== owner) throw staleContext();
      if (event instanceof HttpResponse) session.updateIdle(event.headers.get('X-Idle-Expires-At'));
      return event;
    }),
    catchError((err: unknown) => {
      if (session.revision !== owner) return throwError(staleContext);
      if (err instanceof HttpErrorResponse) {
        if (err.status === 401 && !['LOGIN_FAILED', 'CURRENT_PASSWORD_INVALID'].includes(err.error?.code)) session.expire();
        else if (err.status === 403 && session.session() &&
            !['CSRF_FAILED','CURRENT_PASSWORD_INVALID'].includes(err.error?.code)) session.clear();
        else if (invalidated.has(err.error?.code)) {
          const scope = session.scope();
          const replaced = err.status === 409 && err.error?.code !== 'ACCESS_CONTEXT_CHANGED' &&
            scope && request.headers.get('X-Generation') === scope.generation &&
            request.url.startsWith('/api/v1/dt/exercises/' + encodeURIComponent(scope.exercise) + '/');
          session.invalidateScope();
          // After a disconnected reset the first response may be HTTP, before
          // either stream reconnects. Reload the authorised directory just as
          // for a stream replacement. Never retry the old generation's writes.
          if (replaced) window.location.replace('/dt/exercises');
        }
      }
      return throwError(() => err);
    }),
  );
};

export interface Problem {
  code: string;
  message: string;
  reference?: string;
  version?: number;
  fields: { field: string; message: string }[];
}

function retryAdvice(value: string | null): string {
  const delay = value?.trim();
  if (delay && /^\d+$/.test(delay) && Number.isSafeInteger(Number(delay))) {
    const seconds = Number(delay);
    return 'Too many attempts. Try again in ' + seconds + (seconds === 1 ? ' second.' : ' seconds.');
  }
  if (delay && / GMT$/.test(delay)) {
    const at = new Date(delay);
    if (Number.isFinite(at.valueOf())) return 'Too many attempts. Try again after ' + at.toUTCString() + '.';
  }
  return 'Too many attempts. Wait before trying again.';
}

@Injectable({ providedIn: 'root' })
export class ProblemHandler {
  explain(err: unknown): Problem {
    if (err instanceof InvalidPayload) return {
      code: 'INVALID_RESPONSE', message: 'Could not verify the local response. Refresh or check the installed version.', fields: [],
    };
    const http = err instanceof HttpErrorResponse ? err : null;
    const body = http?.error;
    const messages: Record<number, string> = {
      400: 'Check the highlighted fields and try again.',
      401: 'Your session ended. Sign in again to continue.',
      403: 'This action is unavailable for your account.',
      404: 'The requested item is unavailable.',
      409: 'The record changed. Review the current version before trying again.',
      413: 'The file is too large. Nothing was imported.',
      415: 'This package is unsupported. Nothing was imported.',
      422: 'Correct the field values before trying again.',
      429: retryAdvice(http?.headers.get('Retry-After') ?? null),
      500: 'An internal error occurred. Retry or give the reference to the operator.',
      503: 'The service is busy or restarting. Please retry.',
      507: 'Free disk space and retry verification. The previous generation remains active.',
    };
    const status = http?.status ?? 0;
    const code = typeof body?.code === 'string' ? body.code : 'UNAVAILABLE';
    const recovery: Record<string, string> = {
      CURRENT_PASSWORD_INVALID: 'Your password was not changed. Check the highlighted field.',
      DUPLICATE_GRANT: 'This role is already assigned in the selected scope.',
      LOGIN_FAILED: 'Sign-in failed. Check the username and password and try again.',
      CSRF_FAILED: 'Your security token is no longer valid. Try again or reload the page.',
      PASSWORD_CHANGE_REQUIRED: 'Change your password before continuing.',
      IDEMPOTENCY_MISMATCH: 'The request changed. Review it and start a new action.',
      UPDATE_OUT_OF_SEQUENCE: 'Refresh the exercise and apply the next available update.',
      UPDATE_ORDER: 'Apply the earliest pending update first.',
      UPDATE_APPROVAL_REQUIRED: 'Ask a decision owner to approve a saved comparison first.',
      UPDATE_EXECUTION_REQUIRED: 'Resume the feed to start the approved attempt, then pause before applying the reports.',
      UPDATE_NEW_ATTEMPT_REQUIRED: 'A planner must start another attempt from Decisions before applying these reports.',
      UPDATE_WINDOW_PASSED: 'These reports predate the attempt. Check the exercise time and execution history.',
      UPDATE_ATTEMPT_CHANGED: 'The execution attempt changed. Check Decision review and confirm the correct attempt.',
      NEW_ATTEMPT_REQUIRED: 'Open the current decision and choose Start another attempt.',
      PENDING_WORK: 'Wait for queued and running simulations to finish, then try again.',
      CLOCK_BACKWARD: 'Exercise time cannot move backward. Choose the current time or a later one.',
      INSUFFICIENT_STORAGE: 'Free the required space shown below and retry verification. The active generation is unchanged.',
      TARGET_CHANGED: 'The exercise changed. Review the updated scope and confirm again. No reset was requested.',
      PACKAGE_INVALID: 'Check the package and try again. Nothing was imported.',
      PACKAGE_VERSION_CONFLICT: 'Another package has this version. Check the file and use a new package version.',
      CONTENT_UNAVAILABLE: 'Restore the pinned package and retry opening the exercise.',
      ARCHIVE_INVALID: 'Archive verification failed. Check the listed files or choose another verified archive.',
      FEED_ACTIVE: 'Pause the feed and finish the pending interval before trying again.',
      APPROVAL_REQUIRED: 'The exercise has reached its planning hold. Record an approved decision before resuming.',
      ASSUMPTION_CHANGED: 'Someone changed this assumption. Review the latest values before saving.',
      CONFLICT_CHANGED: 'The conflict changed. Review the latest evidence before saving.',
      DEMO_RESETTING: 'A reset is in progress. Wait for it to finish and refresh.',
      GENERATION_STALE: 'The active generation changed. Reload the exercise.',
      STALE_GENERATION: 'The active generation changed. Reload the exercise.',
      ACCESS_CONTEXT_CHANGED: 'Access changed during this request. Reload the authorised view.',
      LEASE_LOST: 'The task was reassigned. Refresh its status before continuing.',
      ALREADY_SUPERSEDED: 'A newer revision exists. Review the latest record before continuing.',
      EXECUTION_MISMATCH: 'Choose the matching execution before continuing.',
      MISSING_PARTS: 'Resume the missing parts before confirming.',
      INVALID_STORY: 'Choose a valid version of the story.',
      UNKNOWN_SCENE_VERSION: 'Choose an available scene version.',
      ASSET_MISSING: 'Use the accessible list until the original asset is restored.',
      CHECKSUM_MISMATCH: 'Restore a verified package before trying again.',
    };
    return {
      code, message: (Object.hasOwn(recovery, code) ? recovery[code] : undefined) ?? messages[status] ??
        'Cannot reach the local service. Check that the application is running.',
      reference: body?.correlation_id ?? http?.headers.get('X-Correlation-ID') ?? undefined,
      version: body?.current_version,
      fields: ([400, 409, 413, 415, 422, 503, 507].includes(status) || code === 'CURRENT_PASSWORD_INVALID') && Array.isArray(body?.errors)
        ? body.errors.filter((item: Problem['fields'][number]) => text(item?.field) && text(item?.message)) : [],
    };
  }
}

// Types from the installed contract cannot validate a corrupt or incompatible server response at runtime.
function text(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}

function count(value: number) { return Number.isSafeInteger(value) && value >= 0; }

function validRow(row: Fixture) {
  return row && text(row.id) && text(row.label) && count(row.version) &&
    ['recorded', 'projected', 'assumed', 'scripted'].includes(row.basis) &&
    (row.staff_minutes === null || count(row.staff_minutes));
}

function verifiedPage(page: FixturePage) {
  if (page?.data_origin !== 'synthetic' || !Array.isArray(page.items) || !count(page.total) ||
      page.total < page.items.length || !page.items.every(validRow) ||
      new Set(page.items.map((row) => row.id)).size !== page.items.length ||
      (page.next_cursor !== null && (!text(page.next_cursor) || !page.items.length))) {
    throw new InvalidPayload();
  }
  return page;
}

function verifiedHealth(h: Health) {
  if (h?.data_origin !== 'synthetic' || !['ok', 'degraded'].includes(h.status) ||
      !['ok', 'unavailable'].includes(h.database) || !['running', 'offline'].includes(h.worker) ||
      !['paused', 'running', 'offline'].includes(h.feed) || !text(h.sqlite_version) || !text(h.schema) ||
      !count(h.failed_jobs) || (h.oldest_waiting_ms !== null && !count(h.oldest_waiting_ms)) ||
      (h.status === 'ok' &&
        (h.database !== 'ok' || h.worker !== 'running' || h.feed === 'offline' || h.failed_jobs > 0)) ||
      (h.last_feed_contact_at !== null &&
        (!text(h.last_feed_contact_at) || !Number.isFinite(Date.parse(h.last_feed_contact_at))))) {
    throw new InvalidPayload();
  }
  return h;
}

@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  health() {
    return this.http.get<Health>('/api/v1/health' satisfies GetHealthData['url']).pipe(map(verifiedHealth));
  }
  fixture(cursor: string | null = null) {
    return this.http.get<FixturePage>('/api/v1/fixture' satisfies ListFixtureData['url'], { params: cursor ? {cursor, limit: 5} : {limit: 5} }).pipe(map(verifiedPage));
  }
  edit(id: string, body: EditFixtureData['body'], etag: string, key: string = crypto.randomUUID()) {
    return this.http.patch<FixtureResult>('/api/v1/fixture/' + encodeURIComponent(id), body, {
      headers: { 'Idempotency-Key': key }, context: new HttpContext().set(EDIT_TAG, etag),
    }).pipe(map((result) => {
      if (result?.data_origin !== 'synthetic' || !text(result.correlation_id) ||
          !validRow(result.value) || result.value.id !== id) throw new InvalidPayload();
      return result;
    }));
  }
}

type LoadState = 'loading' | 'ready' | 'refreshing' | 'stale' | 'denied' | 'error';
export class Snapshot<T> {
  private subscription?: Subscription;
  readonly value = signal<T | null>(null);
  readonly checked = signal<Date | null>(null);
  readonly state = signal<LoadState>('loading');
  readonly problem = signal<Problem | null>(null);
  readonly busy = computed(() => ['loading', 'refreshing'].includes(this.state()));

  constructor(private problems: ProblemHandler, private clock = () => new Date()) {}

  clear() {
    this.subscription?.unsubscribe();
    this.value.set(null);
    this.checked.set(null);
    this.problem.set(null);
    this.state.set('loading');
  }

  load(source: Observable<T>) {
    this.subscription?.unsubscribe();
    this.problem.set(null);
    this.state.set(this.value() === null ? 'loading' : 'refreshing');
    this.subscription = source.pipe(timeout(10_000)).subscribe({
      next: value => {
        this.value.set(value);
        this.checked.set(this.clock());
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = this.problems.explain(err);
        if (err instanceof HttpErrorResponse && ([401, 403, 404].includes(err.status) ||
            invalidated.has(problem.code))) {
          this.clear();
          this.state.set('denied');
        } else this.state.set(this.value() === null ? 'error' : 'stale');
        this.problem.set(problem);
      },
    });
  }
}
