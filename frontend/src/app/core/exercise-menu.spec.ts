import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ExerciseMenu } from './exercise-menu';
import { SessionStore } from './session';
import type { Exercise } from '../dt/api';

function row(id:string, views=['picture','geography']):Exercise {
  return {id,views,code:id,name:id,status:'open',generation:'active'} as Exercise;
}
function setup() {
  const menu=TestBed.inject(ExerciseMenu),store=TestBed.inject(SessionStore);
  store.establish({actor:'planner',csrf:'test',expiresAt:Date.now()+300_000,permissions:[],
    grants:['a','b','EX-LANTERN-01'].map(exercise=>({exercise,generation:'active',version:'1',
      permissions:['dt.exercise.read'],options:[],decisions:[],links:{}}))});
  return {menu,store};
}

describe('exercise sidebar',()=>{
  it('uses verified open assignments even when no exercise was selected',()=>{
    const {menu,store}=setup();
    menu.directory([row('a'),row('b',['picture','geography','training_areas']),row('forbidden')]);
    expect(menu.current()?.id).toBe('a');
    expect(menu.scenes().map(x=>x.id)).toEqual(['b']);
    expect(menu.pages().map(x=>x.path)).toContain('geography');
    expect(store.select('b','active')).toBe(true);
    expect(menu.current()?.id).toBe('b');
    expect(menu.pages().map(x=>x.path)).not.toContain('geography');
    menu.status({...row('b'),status:'closed'});
    expect(menu.current()).toBeUndefined();
    expect(menu.pages()).toEqual([]);
    expect(menu.scenes()).toEqual([]);
    store.leaveExercise();
    expect(menu.current()?.id).toBe('a');
    store.clear();
    expect(menu.choices()).toEqual([]);
    expect(menu.loaded()).toBe(false);
  });
  it('does not mix stale generations or unsupported Lantern views into the menu',()=>{
    const {menu}=setup();
    menu.directory([{...row('a'),generation:'old'},{...row('b'),status:'closed'},row('EX-LANTERN-01')]);
    expect(menu.choices().map(x=>x.id)).toEqual(['EX-LANTERN-01']);
    expect(menu.pages().map(x=>x.path)).toEqual(['picture','geography','unresolved','baselines',
      'options','runs','comparisons','decisions','review']);
  });
});
