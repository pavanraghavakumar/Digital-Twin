import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { verifiedIdentity, InvalidPayload } from './identity';
import { platformDashboards } from './pages';
import type {
  BootstrapData, BootstrapResponse, LoginData, LoginResponse, GetCurrentUserData, GetCurrentUserResponse,
  ChangePasswordData, LogoutData,
} from './openapi';
import { CanActivateFn, Router } from '@angular/router';
import { Subject, catchError, map, of, tap, timeout } from 'rxjs';

export interface ScopeGrant {
  exercise: string;
  generation: string;
  version: string;
  permissions: readonly string[];
  options: readonly string[];
  decisions: readonly string[];
  links: Partial<Record<'picture' | 'compare' | 'replay' | 'review', string>>;
}

export interface Session {
  actor: string;
  platformRoles?: readonly string[];
  displayName?: string;
  username?: string;
  forced?: boolean;
  userVersion?: number;
  roleKey?: string;
  absolute?: number;
  assignments?: { scope: string; roles: string[] }[];
  expiresAt: number;
  csrf: string;
  permissions: readonly string[];
  grants: readonly ScopeGrant[];
}

export interface Draft { key: string; text: string; version: number; exercise?:string; generation?:string }

function fingerprint(s: Session) {
  return JSON.stringify([s.actor, s.userVersion, s.roleKey, s.forced, s.permissions, s.grants.map((g) =>
    [g.exercise, g.generation, g.version, g.permissions])]);
}

/** The identity adapter passes only grants verified by the server. No browser persistence. */
@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly active = signal<Session | null>(null);
  private readonly current = signal<string | null>(null);
  private readonly notes = signal(new Map<string,Draft>());
  private previous = '';
  private epoch = 0;
  private readonly lost = new Subject<void>();
  readonly accessLost = this.lost.asObservable();
  get revision() { return this.epoch; }
  readonly session = this.active.asReadonly();
  private visible(note: Draft) {
    const scope = this.scope();
    return !!this.session() && !this.session()?.forced && (!note.exercise ||
      (scope?.exercise===note.exercise && scope.generation===note.generation));
  }
  readonly draft = computed(() => [...this.notes().values()].filter(d=>this.visible(d)).at(-1) ?? null);
  recall(key: string) {
    const note=this.notes().get(key);
    return note && this.visible(note) ? note : undefined;
  }
  readonly warning = signal(false);
  readonly scope = computed(() =>
    this.session()?.grants.find((g) => g.exercise === this.current()) ?? null);
  readonly links = computed(() => {
    const g = this.scope();
    if (this.session()?.forced || !g || !g.permissions.includes('dt.exercise.read')) return [];
    const paths = [
      ['picture', 'Site picture', 'picture'],
      ['compare', 'Compare', 'comparisons'],
      ['replay', 'Run replay', 'runs'],
      ['review', 'Review', 'review'],
    ] as const;
    return paths.flatMap(([key, label, path]) => {
      const id = g.links[key];
      if (!id) return [];
      const commands = ['/dt/exercises', g.exercise, path];
      if (key === 'compare' || key === 'replay') commands.push(id);
      return [{ label, commands, query: { generation: g.generation } }];
    });
  });

  establish(next: Session, now = Date.now()): void {
    if (!next.actor?.trim() || !Number.isFinite(next.expiresAt) || next.expiresAt <= now ||
        next.grants.some((g) => !g.exercise || !g.generation || !g.version) ||
        new Set(next.grants.map((g) => g.exercise)).size !== next.grants.length) {
      this.clear();
      return;
    }
    const key = fingerprint(next);
    if (this.previous !== key) this.clear();
    if (this.active()?.csrf !== next.csrf) this.epoch++;
    this.previous = key;
    this.active.set(next);
    this.tick(now);
  }

  updateIdle(iso: string | null, now = Date.now()) {
    const current = this.active();
    if (!current?.absolute || !iso) return;
    const idle = Date.parse(iso);
    if (!Number.isFinite(idle)) return;
    // Concurrent reads may arrive out of order. The absolute lifetime can never move.
    const expiresAt = Math.min(current.absolute, Math.max(current.expiresAt, idle));
    this.active.set({ ...current, expiresAt });
    this.tick(now);
  }

  select(exercise: string, generation: string) {
    if (!this.session()?.grants.some((g) => g.exercise === exercise &&
        g.generation === generation && g.permissions.includes('dt.exercise.read'))) {
      this.clearSelection();
      return false;
    }
    if (this.current() !== exercise) {
      this.epoch++;
      this.notes.set(new Map([...this.notes()].filter(([,note]) =>
        note.exercise===exercise && note.generation===generation)));
    }
    this.current.set(exercise);
    return true;
  }

  remember(draft: Draft) {
    if (this.session() && !this.session()?.forced) {
      const notes = new Map(this.notes());
      notes.delete(draft.key);
      notes.set(draft.key, draft);
      this.notes.set(notes);
    }
  }

  forget(key: string) {
    const notes = new Map(this.notes());
    notes.delete(key);
    this.notes.set(notes);
  }

  tick(now: number) {
    const expires = this.session()?.expiresAt;
    if (expires === undefined) return;
    if (now >= expires) this.expire();
    else this.warning.set(expires - now <= 120_000);
  }

  expire() {
    if (this.active()) {
      this.epoch++;
      this.active.set(null);
      this.warning.set(false);
      this.lost.next();
    }
  }

  leaveExercise() {
    if (this.current()) this.epoch++;
    this.current.set(null);
  }

  clearSelection() {
    if (this.current()) this.epoch++;
    this.current.set(null);
    this.notes.set(new Map());
  }

  invalidateScope() {
    const session = this.session();
    const selected = this.current();
    this.clearSelection();
    if (session && selected) {
      // The old grant can no longer authorise another lookup or restore a draft.
      const next = {
        ...session, grants: session.grants.filter((g) => g.exercise !== selected),
        assignments: session.assignments?.filter(item => item.scope !== selected),
      };
      this.previous = fingerprint(next);
      this.active.set(next);
      this.lost.next();
    }
  }

  clear() {
    // A signed-out tab may still have a login or a session restore in flight.
    if (!this.active()) this.epoch++;
    this.previous = '';
    this.clearSelection();
    this.expire();
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly store = inject(SessionStore);
  private readonly http = inject(HttpClient);
  readonly notice = signal('');
  readonly changedElsewhere = signal(false);
  private readonly channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('aimi-auth');

  constructor() {
    if (this.channel) {
      // Cookies are shared across tabs. Broadcast only a signal, never an identity or a credential.
      this.channel.onmessage = () => {
        this.changedElsewhere.set(true);
        this.store.clear();
        this.notice.set('Your sign-in changed in another tab. Reload to verify the current account.');
      };
      inject(DestroyRef).onDestroy(() => this.channel?.close());
    }
  }

  bootstrap() {
    return this.http.get<BootstrapResponse>('/api/v1/auth/bootstrap' satisfies BootstrapData['url']).pipe(
      timeout(10_000), map(response => {
        if (response?.data_origin !== 'synthetic' || !response.csrf_token?.trim()) throw new InvalidPayload();
        return response.csrf_token;
      }),
    );
  }

  login(body: LoginData['body'], token: string) {
    return this.http.post<LoginResponse>('/api/v1/auth/login' satisfies LoginData['url'], body,
      { headers: { 'X-CSRF-Token': token } }).pipe(
      timeout(15_000), map(user => verifiedIdentity(user)), tap(user => {
        this.store.establish(user);
        this.notice.set('');
        this.channel?.postMessage('changed');
      }),
    );
  }

  refresh() {
    return this.http.get<GetCurrentUserResponse>('/api/v1/auth/me' satisfies GetCurrentUserData['url']).pipe(
      timeout(10_000), map(user => verifiedIdentity(user)), tap(user => {
        const previous = this.store.session();
        // A missed tab notification may leave a different cookie on this origin.
        // A refresh must never transfer a mounted workspace to another identity.
        if (previous && (previous.csrf !== user.csrf || fingerprint(previous) !== fingerprint(user))) {
          this.store.clear();
          this.notice.set('Your access changed. Sign in again to continue.');
          throw new InvalidPayload();
        }
        this.store.establish(user);
        this.notice.set('');
      }),
    );
  }

  restore() {
    if (!document.querySelector('app-root[data-has-session="true"]')) return;
    return this.refresh().pipe(catchError((err: unknown) => {
      this.store.clear();
      this.notice.set(err instanceof HttpErrorResponse && err.status === 401
        ? 'Your session ended. Sign in again to continue.'
        : 'Could not verify the current account. Reload to try again or sign in.');
      return of(null);
    }));
  }

  password(body: ChangePasswordData['body']) {
    return this.http.post<void>('/api/v1/auth/password' satisfies ChangePasswordData['url'], body).pipe(
      timeout(15_000), tap(() => this.end('Password changed. Sign in with your new password.')),
    );
  }

  logout() {
    return this.http.post<void>('/api/v1/auth/logout' satisfies LogoutData['url'], null).pipe(
      timeout(10_000),
      catchError((err: unknown) => {
        // The server already ended this session. An explicit logout still discards suspended drafts.
        if (err instanceof HttpErrorResponse && err.status === 401) return of(undefined);
        throw err;
      }),
      tap(() => this.end('You signed out.')),
    );
  }

  accessChanged() {
    this.end('Your access changed. Sign in again to continue.');
  }

  private end(message: string) {
    this.store.clear();
    this.notice.set(message);
    this.channel?.postMessage('changed');
  }

  landing() {
    if (!this.store.session()) return '/login';
    if (this.store.session()?.forced) return '/account/password';
    for (const page of platformDashboards) {
      if (this.allowed(page.permission)) return '/admin/' + page.path;
    }
    if (this.allowed('core.config.manage')) return '/admin/settings';
    if (this.allowed('dt.exercise.read')) return '/dt/dashboard';
    return '/denied';
  }

  allowed(permission: string) {
    const s = this.store.session();
    if (!s) return false;
    if (permission === 'signed-in') return true;
    if (s.forced) return false;
    return s.permissions.includes(permission) ||
      (permission === 'dt.exercise.read' && (!!s.assignments?.length ||
        s.grants.some((g) => g.permissions.includes(permission))));
  }
}

export const signedOut: CanActivateFn = () => {
  const auth = inject(AuthService);
  auth.store.tick(Date.now());
  return !auth.store.session() || inject(Router).parseUrl(auth.landing());
};

export const requireAccess: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  auth.store.tick(Date.now());
  if (!auth.store.session()) return router.parseUrl('/login');
  if (route.data['requiredResetOnly'] && !auth.store.session()?.forced) return router.parseUrl(auth.landing());
  if (auth.store.session()?.forced && (route.data['permission'] !== 'signed-in' || route.data['requiresWorkspace'])) return router.parseUrl('/account/password');
  if (!auth.allowed(route.data['permission'])) return router.parseUrl('/denied');
  const xid = route.paramMap.get('xid');
  if (!xid) {
    if (route.data['permission'] === 'dt.exercise.read') auth.store.leaveExercise();
    return true;
  }
  const scope = auth.store.session()?.grants.find((g) => g.exercise === xid);
  const versions = route.queryParamMap.getAll('generation');
  if (!scope || versions.length > 1 || (versions.length === 1 && versions[0] !== scope.generation) ||
      !auth.store.select(xid, scope.generation)) {
    auth.store.clearSelection();
    return router.parseUrl('/dt/exercises');
  }
  return true;
};

export const legacyRedirect: CanActivateFn = (route) => {
  const store = inject(SessionStore);
  const router = inject(Router);
  store.tick(Date.now());
  if (!store.session()) return router.parseUrl('/login');
  if (store.session()?.forced) return router.parseUrl('/account/password');
  const kind: 'options' | 'decisions' = route.data['kind'];
  const id = route.paramMap.get('id')!;
  const matches = store.session()!.grants.filter((g) =>
    g.permissions.includes('dt.exercise.read') && g[kind].includes(id));
  const owner = matches[0];
  const versions = route.queryParamMap.getAll('generation');
  if (matches.length !== 1 || !owner || versions.length > 1 ||
      (versions.length === 1 && versions[0] !== owner.generation)) {
    store.clearSelection();
    return router.parseUrl('/dt/exercises');
  }
  return router.createUrlTree(['/dt/exercises', owner.exercise, kind, id], {
    queryParams: { generation: owner.generation },
  });
};
