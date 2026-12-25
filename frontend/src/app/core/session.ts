import { Injectable, computed, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Subject } from 'rxjs';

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
  expiresAt: number;
  csrf: string;
  permissions: readonly string[];
  grants: readonly ScopeGrant[];
}

export interface Draft { key: string; text: string; version: number }

function fingerprint(s: Session) {
  return JSON.stringify([s.actor, s.permissions, s.grants.map((g) =>
    [g.exercise, g.generation, g.version, g.permissions])]);
}

/** The identity adapter passes only grants verified by the server. No browser persistence. */
@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly active = signal<Session | null>(null);
  private readonly current = signal<string | null>(null);
  private readonly note = signal<Draft | null>(null);
  private previous = '';
  private epoch = 0;
  private readonly lost = new Subject<void>();
  readonly accessLost = this.lost.asObservable();
  get revision() { return this.epoch; }
  readonly session = this.active.asReadonly();
  readonly draft = computed(() => this.session() ? this.note() : null);
  readonly warning = signal(false);
  readonly scope = computed(() =>
    this.session()?.grants.find((g) => g.exercise === this.current()) ?? null);
  readonly links = computed(() => {
    const g = this.scope();
    if (!g || !g.permissions.includes('dt.exercise.read')) return [];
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
    this.epoch++;
    this.previous = key;
    this.active.set(next);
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
      this.note.set(null);
    }
    this.current.set(exercise);
    return true;
  }

  remember(draft: Draft) { if (this.session()) this.note.set(draft); }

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

  clearSelection() {
    if (this.current()) this.epoch++;
    this.current.set(null);
    this.note.set(null);
  }

  invalidateScope() {
    const session = this.session();
    const selected = this.current();
    this.clearSelection();
    if (session && selected) {
      // The old grant can no longer authorise another lookup or restore a draft.
      const next = { ...session, grants: session.grants.filter((g) => g.exercise !== selected) };
      this.previous = fingerprint(next);
      this.active.set(next);
      this.lost.next();
    }
  }

  clear() {
    this.previous = '';
    this.clearSelection();
    this.expire();
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly store = inject(SessionStore);
  allowed(permission: string) {
    const s = this.store.session();
    if (!s) return false;
    if (permission === 'signed-in') return true;
    return s.permissions.includes(permission) ||
      (permission === 'dt.exercise.read' && s.grants.some((g) => g.permissions.includes(permission)));
  }
}

export const requireAccess: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  auth.store.tick(Date.now());
  if (!auth.store.session()) return router.parseUrl('/login');
  if (!auth.allowed(route.data['permission'])) return router.parseUrl('/denied');
  const xid = route.paramMap.get('xid');
  if (!xid) {
    if (route.data['permission'] === 'dt.exercise.read') auth.store.clearSelection();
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
