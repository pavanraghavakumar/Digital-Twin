import { describe, expect, it } from 'vitest';
import { optionTotals } from '../options/list';
import type { Option } from '../options/service';
import { runSummary } from '../runs/runs';
import { comparisonSummary } from './list';
import type { Comparison, Member } from './service';

describe('Exercise planning summaries',()=>{
  it('keeps generation and revision history independent of dismissal',()=>{
    const totals=optionTotals([
      {status:'candidate',generation_id:null,head:{version_no:1}},
      {status:'candidate',generation_id:'gen-a',head:{version_no:2}},
      {status:'dismissed',generation_id:'gen-a',head:{version_no:1}},
    ] as Option[]);
    expect(totals.map(item=>item.count)).toEqual([2,2,1,1]);
  });

  it('separates pending jobs and unknown outcomes from objective misses',()=>{
    const stats=runSummary([
      {status:'queued',objective_met:null},{status:'running',objective_met:null},
      {status:'failed',objective_met:null},{status:'succeeded',objective_met:null},
      {status:'succeeded',objective_met:true},{status:'succeeded',objective_met:false},
    ]);
    expect(stats.totals.map(item=>item.count)).toEqual([3,1,1,1]);
    expect(stats).toMatchObject({queued:1,running:1,unevaluated:1});
  });

  it('deduplicates shared projections but checks input differences relative to each reference',()=>{
    const member=(id:string,matched=true)=>({run_id:id,plan_name:'Plan '+id,matched} as Member);
    const summary=comparisonSummary([
      {reference_run_id:'B',runs:[member('A'),member('B')]},
      {reference_run_id:'A',runs:[member('A'),member('C',false)]},
    ] as Comparison[]);
    expect(summary.totals.map(item=>item.count)).toEqual([2,3,1,1]);
    expect(summary.cards.map(card=>card.reference)).toEqual(['Plan B','Plan A']);
    expect(summary.cards.map(card=>card.mixed)).toEqual([false,true]);
  });
});
