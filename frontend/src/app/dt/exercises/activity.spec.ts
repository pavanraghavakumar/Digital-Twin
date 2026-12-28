import { describe, expect, it } from 'vitest';
import type { Exercise } from '../api';
import { activity, overview, selectActivity } from './activity';

function row(id:string, state:Exercise['feed']['state']='paused'):Exercise {
  return {id, generation:id, status:'open', code:'EX-BRIDGE-01', name:'River crossing', package_version:'1.0.0',
    feed:{generation:id, state, error:null, not_responding:false}, stale:0, unreported:0} as Exercise;
}

describe('authorised exercise overview',()=>{
  it('totals complete current planning snapshots independently from filters and rejects partial counts',()=>{
    const planning={plans:3,completed_runs:1000,studies:1,recommendations:1,comparisons:2,rehearsals:1};
    const active={...row('one'),planning};
    const second={...row('two'),planning};
    const closed={...row('three'),planning,status:'closed' as const};
    expect(overview([active,second,closed]).planning?.map(item=>item.count)).toEqual([6,2000,2,2,4,2]);
    expect(overview([active,row('missing')]).planning).toBeNull();
    expect(overview([active,{...second,generation:'changed'}]).planning).toBeNull();
    expect(overview([{...active,planning:{...planning,completed_runs:-1}}]).planning).toBeNull();
  });
  it('counts each affected exercise once, keeps record totals separate and excludes closed activity',()=>{
    const closed={...row('a'),status:'closed' as const,stale:89,unreported:99};
    const active={...row('b','running'),stale:2,unreported:7};
    const blocked={...row('c','blocked'),stale:1};
    const custom={...row('d'),package_version:'5.0.0'};
    const stats=overview([closed,active,blocked,custom]);
    expect(stats).toMatchObject({total:4,open:3,closed:1,running:1,paused:1,review:2,alerts:1,stale:3,unreported:7});
    expect(stats.groups.map(g=>[g.id,g.count])).toEqual([['land',3],['other',1]]);
  });
  it('does not count a failed, unresponsive or previous generation feed as running',()=>{
    const sample=row('a','running');
    for(const invalid of [{not_responding:true},{error:'failed'},{generation:'old'}]){
      expect(activity({...sample,feed:{...sample.feed,...invalid}})).toMatchObject({review:true,running:false,alert:true});
    }
    expect(activity(row('b','awaiting_confirmation')).alert).toBe(true);
    expect(activity(row('c','pausing')).running).toBe(false);
  });
  it('keeps missing readings unknown and does not manufacture issues for empty directories',()=>{
    expect(overview([{...row('a'),stale:-1}])).toMatchObject({review:1,stale:null,unreported:null});
    expect(overview([])).toMatchObject({entries:[],groups:[],total:0,open:0,running:0,review:0,alerts:0});
  });
  it('combines status, domain and search without exposing objectives of replaced packages',()=>{
    const {entries}=overview([
      {...row('a'),stale:1}, row('b','running'), {...row('c'), package_version:'2.0.0'},
    ]);
    expect(selectActivity(entries,'review','land','BRIDGE 01 shuttle','priority').map(e=>e.row.id)).toEqual(['a']);
    expect(selectActivity(entries,'running','land','river crossing','priority').map(e=>e.row.id)).toEqual(['b']);
    expect(selectActivity(entries,'all','other','River','priority').map(e=>e.row.id)).toEqual(['c']);
    expect(selectActivity(entries,'all','other','relief shuttle','priority')).toEqual([]);
    expect(selectActivity(entries,'open','air','','priority')).toEqual([]);
  });
  it('uses the exercise instant including day and zone, keeps unknown times last and never reorders the snapshot',()=>{
    const {entries}=overview([
      {...row('z'),name:'Zulu',clock_xt:'2026-01-01T23:50:00Z'},
      {...row('a'),name:'Alpha',clock_xt:'2026-01-02T01:00:00+02:00'},
      {...row('b'),name:'Bravo',clock_xt:'2026-01-02T00:00:00Z'},
      {...row('m'),name:'Missing',clock_xt:'invalid',unreported:1},
    ]);
    expect(selectActivity(entries,'all','','','clock').map(e=>e.row.id)).toEqual(['b','z','a','m']);
    expect(selectActivity(entries,'all','','','name').map(e=>e.row.id)).toEqual(['a','b','m','z']);
    expect(selectActivity(entries,'all','','','priority').map(e=>e.row.id)).toEqual(['m','a','b','z']);
    expect(entries.map(e=>e.row.id)).toEqual(['z','a','b','m']);
  });
  it('keeps closed exercises in the domain total without including them in the quality count',()=>{
    const stats=overview([{...row('z'),status:'closed' as const,stale:8,unreported:7}]);
    expect(stats).toMatchObject({open:0,closed:1,review:0,stale:0,unreported:0,groups:[{count:1,id:'land'}]});
    expect(selectActivity(stats.entries,'open','','','priority')).toEqual([]);
  });
});
