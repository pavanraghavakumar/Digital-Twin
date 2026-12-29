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
  it('keeps a verified game through status updates and clears it on a changed or unverified directory',()=>{
    const {menu}=setup();
    const item={...row('a'),package_version:'1.2.0',code:'EX-AI-12345678'};
    const scoped={...item,brief:{title:'a',combat:{name:'Snow valley'}}} as Exercise;
    menu.directory([scoped]);
    expect(menu.current()?.combat?.name).toBe('Snow valley');
    menu.status({...item,stale:1});
    expect(menu.current()?.combat?.name).toBe('Snow valley');
    menu.directory([{...scoped,brief_unavailable:true}]);
    expect(menu.current()?.combat).toBeUndefined();
    menu.directory([{...scoped,name:'Changed'}]);
    expect(menu.current()?.combat).toBeUndefined();
    menu.directory([{...scoped,generation:'different'}]);
    expect(menu.current()).toBeUndefined();
  });
  it('updates review notices only for the assigned generation and drops details on access loss',()=>{
    const {menu,store}=setup();
    const exercise={...row('a'),stale:2,unreported:1,feed:{
      state:'paused',generation:'active',error:null,not_responding:false,
    }} as Exercise;
    menu.directory([exercise,{...exercise,id:'unauthorised'}]);
    expect(menu.choices().map(choice=>choice.review)).toEqual(['2 stale · 1 unreported']);
    expect(menu.current()).not.toHaveProperty('feed');
    menu.status({...exercise,generation:'earlier',stale:9});
    expect(menu.current()?.review).toBe('2 stale · 1 unreported');
    const resolved={...exercise,stale:0,unreported:0};
    menu.status(resolved);
    expect(menu.current()?.review).toBe('');
    menu.status({...resolved,feed:{...resolved.feed,not_responding:true}});
    expect(menu.current()?.review).toBe('No response');
    store.clear();
    expect(menu.choices()).toEqual([]);
  });
  it('uses the first verified assignment on entry and remembers a deliberate switch within the session',()=>{
    const {menu,store}=setup();
    const yard=row('b',['picture','geography','training_areas']);
    menu.directory([row('forbidden'),row('a'),yard]);
    expect(menu.choices().map(x=>x.id)).toEqual(['a','b']);
    expect(menu.current()?.id).toBe('a');
    expect(store.scope()).toBeNull();
    expect(menu.pages().map(x=>x.path)).toContain('information');
    expect(menu.pages().map(x=>x.path)).toContain('geography');
    expect(menu.pages().map(x=>x.path)).not.toContain('training_areas');
    expect(store.select('b','active')).toBe(true);
    menu.rememberSelection();
    expect(menu.current()?.id).toBe('b');
    expect(menu.pages().find(x=>x.path==='training_areas')?.route).toBe('geography');
    expect(menu.pages().map(x=>x.path)).not.toContain('geography');
    store.leaveExercise();
    menu.directory([row('a'),yard]);
    expect(menu.current()?.id).toBe('b');
    expect(store.scope()).toBeNull();
    menu.status({...yard,status:'closed'});
    expect(menu.current()).toBeUndefined();
    expect(menu.pages()).toEqual([]);
    menu.directory([row('a'),{...yard,generation:'other'}]);
    expect(menu.current()).toBeUndefined();
    store.clear();
    expect(menu.choices()).toEqual([]);
    expect(menu.pages()).toEqual([]);
    expect(menu.loaded()).toBe(false);
    setup();
    menu.directory([row('a'),yard]);
    expect(menu.current()?.id).toBe('a');
  });
  it('does not mix stale generations or unsupported Lantern views into the menu',()=>{
    const {menu,store}=setup();
    menu.directory([{...row('a'),generation:'old'},{...row('b'),status:'closed'},row('EX-LANTERN-01')]);
    expect(menu.choices().map(x=>x.id)).toEqual(['EX-LANTERN-01']);
    expect(menu.pages().map(x=>x.path)).not.toContain('adversary');
    expect(store.select('a','active')).toBe(true);
    expect(menu.current()).toBeUndefined();
    expect(store.select('EX-LANTERN-01','active')).toBe(true);
    expect(menu.pages().map(x=>x.path)).toEqual(['twin','picture','geography','unresolved','baselines',
      'options','runs','comparisons','decisions','review']);
    menu.directory([{...row('EX-LANTERN-01'),package_version:'1.1.0'}]);
    expect(menu.pages().map(x=>x.path)).toEqual(['twin','picture','geography','unresolved','baselines',
      'options','runs','comparisons','analysis','decisions','review']);
  });
});
