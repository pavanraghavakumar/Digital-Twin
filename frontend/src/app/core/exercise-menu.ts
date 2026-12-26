import { computed, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionStore } from './session';
import type { Exercise, Management } from '../dt/api';

// Keep only the navigation fields from verified directory and status responses.
type Entry = Pick<Exercise, 'id' | 'name' | 'code' | 'generation' | 'status' | 'views'>;
function entry({id, name, code, generation, status, views}: Exercise): Entry {
  return {id, name, code, generation, status, views};
}

export const exercisePages = [
  {path:'picture', label:'Site picture', icon:'overview', group:'Situation'},
  {path:'information', label:'Live records', icon:'pulse', group:'Situation'},
  {path:'geography', label:'Area map', icon:'location', group:'Situation'},
  {path:'unresolved', label:'Report conflicts', icon:'search', group:'Situation'},
  {path:'baselines', label:'Baselines', icon:'clock', group:'Planning'},
  {path:'options', label:'Plan options', icon:'sliders', group:'Planning'},
  {path:'runs', label:'Simulation runs', icon:'vehicle', group:'Planning'},
  {path:'comparisons', label:'Compare results', icon:'panel', group:'Planning'},
  {path:'analysis', label:'Scenario analysis', icon:'flask', group:'Planning'},
  {path:'adversary', label:'Adversary model', icon:'bounds', group:'Planning'},
  {path:'decisions', label:'Decisions', icon:'edit', group:'Review'},
  {path:'review', label:'Decision review', icon:'history', group:'Review'},
] as const;

@Injectable({providedIn:'root'})
export class ExerciseMenu {
  private readonly store = inject(SessionStore);
  private readonly entries = signal<Entry[] | null>(null);
  readonly loaded = computed(() => this.entries() !== null);
  readonly choices = computed(() => {
    const session = this.store.session();
    if (!session || session.forced) return [];
    return (this.entries() ?? []).filter(row => row.status === 'open' &&
      session.grants.some(grant => grant.exercise === row.id && grant.generation === row.generation &&
        grant.permissions.includes('dt.exercise.read')));
  });
  readonly current = computed(() => {
    const scope = this.store.scope();
    return scope ? this.choices().find(row => row.id === scope.exercise) : this.choices()[0];
  });
  readonly scenes = computed(() => this.choices().filter(row => row.views.includes('training_areas')));
  readonly pages = computed(() => {
    const row = this.current();
    if (!row) return [];
    return exercisePages.filter(page => {
      if (page.path === 'geography') return row.views.includes('geography') && !row.views.includes('training_areas');
      return row.code !== 'EX-LANTERN-01' || !['analysis','adversary','information'].includes(page.path);
    });
  });

  constructor() {
    this.store.accessLost.pipe(takeUntilDestroyed()).subscribe(() => this.entries.set(null));
  }

  directory(rows: (Exercise | Management)[]) {
    this.entries.set(rows.filter((row): row is Exercise => 'views' in row && Array.isArray(row.views)).map(entry));
  }

  status(row: Exercise) {
    this.entries.update(rows => {
      const old = rows?.find(item => item.id === row.id && item.generation === row.generation);
      if (!rows || !old || (old.status === row.status && old.name === row.name &&
          old.code === row.code && old.views.join() === row.views.join())) return rows;
      return rows.map(item => item === old ? entry(row) : item);
    });
  }
}
