import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { type Session, SessionStore } from './session';

function session(): Session {
  return {
    actor: 'operator', csrf: 'x', expiresAt: Date.now() + 300_000, permissions: [],
    grants: [{ exercise: 'x', generation: 'g', version: 'v', permissions: ['dt.exercise.read'],
      links: { picture:'area', compare:'c1', replay:'r1', review:'d1' }, options: ['o1'], decisions: ['d1'] }],
  };
}

describe('session boundaries', () => {
  it('does not restore protected drafts to changed identities, grants, generations or content', () => {
    const original = session();
    for (const mutate of [
      (s: Session) => s.actor = 'bob',
      (s: Session) => s.grants[0]!.generation = 'g2',
      (s: Session) => s.grants[0]!.version = 'v2',
      (s: Session) => s.grants[0]!.permissions = [],
    ]) {
      const store = new SessionStore();
      store.establish(original);
      store.select('x', 'g');
      store.remember({key:'r', text:'protected', version:1});
      store.tick(original.expiresAt - 120_000);
      expect(store.warning()).toBe(true);
      store.tick(original.expiresAt);
      expect(store.draft()).toBeNull();
      expect(store.links()).toHaveLength(0);
      store.establish(original);
      expect(store.draft()?.text).toBe('protected');
      const replacement = session();
      mutate(replacement);
      store.establish(replacement);
      expect(store.draft()).toBeNull();
      expect(store.links()).toHaveLength(0);
    }
  });

  it('exposes only available evidence for the selected, permitted generation', () => {
    const store = new SessionStore();
    const actor = session();
    store.establish(actor);
    expect(store.links()).toHaveLength(0);
    expect(store.select('x','old')).toBe(false);
    expect(store.select('x','g')).toBe(true);
    expect(store.links().map((l) => l.label)).toEqual(['Site picture', 'Compare', 'Run replay', 'Review']);
    store.establish({...actor, grants:[{...actor.grants[0]!, links:{ picture: 'present' }}]});
    expect(store.links().map((l) => l.label)).toEqual(['Site picture']);
    store.clear();
    expect(store.links()).toEqual([]);
  });

  it('resolves only unique authorised legacy links and rejects generation changes', async () => {
    TestBed.configureTestingModule({providers:[provideRouter(routes), provideHttpClient(), provideHttpClientTesting()]});
    const router = TestBed.inject(Router);
    const store = TestBed.inject(SessionStore);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/users');
    expect(router.url).toBe('/login');
    const identity = session();
    store.establish(identity);
    await harness.navigateByUrl('/dt/options/o1');
    expect(router.url).toBe('/dt/exercises/x/options/o1?generation=g');
    await harness.navigateByUrl('/dt/exercises/x/picture?generation=old');
    expect(router.url).toBe('/dt/exercises');
    store.establish({...identity, grants: [...identity.grants, {...identity.grants[0]!, exercise: 'x2'}]});
    await harness.navigateByUrl('/dt/decisions/d1');
    expect(router.url).toBe('/dt/exercises');
    await harness.navigateByUrl('/dt/options/hidden');
    expect(router.url).toBe('/dt/exercises');
    await harness.navigateByUrl('/admin/users');
    expect(router.url).toBe('/denied');
  });
});
