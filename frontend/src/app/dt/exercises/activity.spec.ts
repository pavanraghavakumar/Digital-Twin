import { describe, expect, it } from 'vitest';
import type { Exercise } from '../api';
import { activity, overview } from './activity';

function row(id:string, state:Exercise['feed']['state']='paused'):Exercise {
  return {id, generation:id, status:'open', code:'EX-BRIDGE-01', name:'River crossing', package_version:'1.0.0',
    feed:{generation:id, state, error:null, not_responding:false}, stale:0, unreported:0} as Exercise;
}

describe('authorised exercise overview',()=>{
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
});
