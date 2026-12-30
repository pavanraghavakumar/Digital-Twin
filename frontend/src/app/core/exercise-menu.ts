import { computed, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionStore } from './session';
import type { Exercise, Management } from '../dt/api';
import { activity } from '../dt/exercises/activity';
import type { CombatBrief, StoredBrief } from './openapi';

// Keep only navigation fields and a short review summary, never the raw feed.
type Entry = Pick<Exercise, 'id' | 'name' | 'code' | 'generation' | 'status' | 'views' | 'package_version'> & {
  review:string;
  combat?:CombatBrief;
  domain?:StoredBrief['domain'];
};
function entry(row:Exercise): Entry {
  const {id, name, code, generation, status, views, package_version} = row;
  const {alert, state, review, stale, unreported} = activity(row);
  const reason = [alert && state, stale && stale+' stale', unreported && unreported+' unreported'].filter(Boolean).join(' · ');
  const brief=package_version==='1.2.0' && /^EX-AI-[A-Z0-9]{8}$/.test(code) &&
    !row.brief_unavailable && row.brief?.title===name ? row.brief : null;
  return {id, name, code, generation, status, views, package_version, ...(brief?.combat?{combat:brief.combat}:{}),
    ...(brief?.domain?{domain:brief.domain}:{}),
    review:review ? reason || 'Report counts unavailable' : ''};
}

export const exercisePages = ([
  {path:'twin', label:'Digital twin', icon:'layers', group:'Situation'},
  {path:'picture', label:'Site picture', icon:'overview', group:'Situation'},
  {path:'information', label:'Live records', icon:'pulse', group:'Situation'},
  {path:'geography', label:'Area map', icon:'location', group:'Situation'},
  {path:'training_areas', label:'3D scene', icon:'building', group:'Situation'},
  {path:'unresolved', label:'Report conflicts', icon:'search', group:'Situation'},
  {path:'baselines', label:'Baselines', icon:'clock', group:'Planning'},
  {path:'options', label:'Plan options', icon:'sliders', group:'Planning'},
  {path:'runs', label:'Simulation runs', icon:'vehicle', group:'Planning'},
  {path:'comparisons', label:'Compare results', icon:'panel', group:'Planning'},
  {path:'analysis', label:'Scenario analysis', icon:'flask', group:'Planning'},
  {path:'adversary', label:'Adversary model', icon:'bounds', group:'Planning'},
  {path:'decisions', label:'Decisions', icon:'edit', group:'Review'},
  {path:'review', label:'Decision review', icon:'history', group:'Review'},
] as const).map(page => ({...page, route:page.path === 'training_areas' ? 'geography' : page.path}));
type Page = typeof exercisePages[number];

function supports(row: Entry, page: Page) {
  if (page.path === 'training_areas') return row.views.includes('training_areas');
  if (page.path === 'geography') return row.views.includes('geography') && !row.views.includes('training_areas');
  if (page.path === 'analysis' && row.code === 'EX-LANTERN-01' && row.package_version === '1.1.0') return true;
  return row.code !== 'EX-LANTERN-01' || !['analysis','adversary','information'].includes(page.path);
}

@Injectable({providedIn:'root'})
export class ExerciseMenu {
  private readonly store = inject(SessionStore);
  private readonly entries = signal<Entry[] | null>(null);
  private readonly lastOpened = signal<{exercise:string; generation:string} | null>(null);
  readonly loaded = computed(() => this.entries() !== null);
  readonly choices = computed(() => {
    const session = this.store.session();
    if (!session || session.forced) return [];
    return (this.entries() ?? []).filter(row => row.status === 'open' &&
      session.grants.some(grant => grant.exercise === row.id && grant.generation === row.generation &&
        grant.permissions.includes('dt.exercise.read')));
  });
  readonly current = computed(() => {
    const scope = this.store.scope() ?? this.lastOpened();
    // Use the first verified open assignment until the user opens one. Never substitute
    // another assignment for an existing selection that has closed or changed generation.
    return scope ? this.choices().find(row => row.id === scope.exercise && row.generation === scope.generation) : this.choices()[0];
  });
  readonly pages = computed(() => {
    const row = this.current();
    return row ? exercisePages.filter(page => supports(row, page)) : [];
  });

  rememberSelection() {
    const scope = this.store.scope();
    if (scope) this.lastOpened.set({exercise:scope.exercise, generation:scope.generation});
  }

  constructor() {
    this.store.accessLost.pipe(takeUntilDestroyed()).subscribe(() => {
      this.entries.set(null);
      this.lastOpened.set(null);
    });
  }

  directory(rows: (Exercise | Management)[]) {
    this.entries.set(rows.filter((row): row is Exercise => 'views' in row && Array.isArray(row.views)).map(entry));
  }

  status(row: Exercise) {
    this.entries.update(rows => {
      const old = rows?.find(item => item.id === row.id && item.generation === row.generation);
      if (!rows || !old) return rows;
      const next=entry(row);
      // The fast status endpoint omits the signed brief. Carry it forward
      // only for the same immutable package, until the next directory read.
      if (!('brief' in row) && !row.brief_unavailable && old.name===next.name &&
          old.code===next.code && old.package_version===next.package_version){
        if(old.combat)next.combat=old.combat;
        if(old.domain)next.domain=old.domain;
      }
      if (old.status === row.status && old.name === row.name && old.review === next.review &&
          old.code === row.code && old.views.join() === row.views.join() &&
          old.package_version===next.package_version && old.combat===next.combat && old.domain===next.domain) return rows;
      return rows.map(item => item === old ? next : item);
    });
  }
}
