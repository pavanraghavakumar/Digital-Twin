import { describe, expect, it } from 'vitest';
import { matchingPlans, newestFirst, selectedRun } from './selection';
import type { Run } from './service';

const sample=(id:string, patch:Partial<Run>={}):Run=>({
  id, status:'succeeded', created_at:'2026-12-20T10:00:00Z', run_generation:'scope-1',
  baseline_id:'b', objective_id:'o', option_version_id:id, conditions_sha256:'same', ...patch,
} as Run);

describe('simulation selection',()=>{
  it('follows the newest submitted run, including in-progress runs, without mutating the API response',()=>{
    const rows=[sample('finished'),sample('waiting',{status:'queued',created_at:'2026-12-20T10:30:00Z'})];
    expect(selectedRun(newestFirst(rows),[])?.id).toBe('waiting');
    expect(rows[0]?.id).toBe('finished');
    expect(selectedRun(newestFirst(rows),['finished'])?.id).toBe('finished');
  });
  it('never substitutes a result for an unavailable or ambiguous pinned ID',()=>{
    const rows=[sample('valid')];
    for(const ids of [['another'],['valid','valid'],[''],['valid','another']]){
      expect(selectedRun(rows,ids)).toBeUndefined();
    }
    expect(selectedRun([],[])).toBeUndefined();
  });
  it('requires a successful anchor and keeps the latest distinct plan versions under identical conditions',()=>{
    const anchor=sample('anchor');
    const rows=[anchor, sample('retry',{option_version_id:'anchor'}), sample('second'),
      sample('newer',{option_version_id:'second',created_at:'2026-12-20T10:05:00Z'}),
      sample('other',{run_generation:'scope-2'}),sample('old',{baseline_id:'older'}),
      sample('different',{objective_id:'another'}),sample('changed',{conditions_sha256:'different'}),
      sample('missing',{conditions_sha256:''}),sample('failed',{status:'failed'}),sample('running',{status:'running'})];
    expect(matchingPlans(rows,anchor).map(row=>row.id)).toEqual(['anchor','newer']);
    expect(matchingPlans(rows,undefined)).toEqual([]);
    expect(matchingPlans(rows,sample('failed',{status:'failed'}))).toEqual([]);
    expect(matchingPlans(rows,sample('missing',{conditions_sha256:''}))).toHaveLength(1);
  });
});
