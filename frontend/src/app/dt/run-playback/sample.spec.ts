import { describe, expect, it } from 'vitest';
import type { Cell, GetBatchAnalysisResponse as Study, GetRunPlaybackResponse as Run } from '../../core/openapi';
import { matchesSample, rankedSamples, sampleSource } from './sample';

const iso=(minute:number)=>new Date(Date.UTC(2026,11,25,9,minute)).toISOString();
function result(plan:string,n:number,minute:number|null,overrides:Partial<Cell>={}):Cell {
  const id=plan+'-'+n;
  return {case_id:'case-'+n,case_no:n,name:'C'+n,sample_id:'sample-'+n,run_id:id,
    option_version_id:plan,changes:[],objective_met:minute!==null && minute<=25,staff_min:60,
    completion_xt:minute==null?null:iso(minute),status:'succeeded',version:1,retryable:false,
    failure_reasons:[],attempts:[{id,status:'succeeded',version:1,input_sha256:'input-'+id,
      result_sha256:'result-'+id,error_code:null,retry_of_run_id:null}],...overrides};
}
function study(cells:Cell[]):Study {
  return {id:'batch',generation:'g',case_set_id:'set',baseline_id:'base',objective_id:'goal',
    case_set:{id:'set',method:'seeded',name:'Draws',seed:0,cases:cells.filter(c=>c.option_version_id==='A')
      .map(c=>({id:c.case_id,case_no:c.case_no,sample_id:c.sample_id}))},
    horizon_xt:iso(60),cells,option_version_ids:['A','B'],alternatives:[{name:'First',option_version_id:'A'}]} as unknown as Study;
}

describe('representative sample replay',()=>{
  it('ranks observed finishes for just this plan, preserves evidence order, and allows a partial run by ID',()=>{
    const cells=Array.from({length:21},(_,i)=>result('A',i+1,30-i));
    cells.push(result('A',22,null),result('A',23,4,{status:'failed'}),result('B',1,1),
      result('A',24,3,{status:'cancelled'}),result('A',25,2,{status:'running'}));
    const data=study(cells),before=JSON.stringify(data);
    const ranked=rankedSamples(data,'A');
    expect(ranked.picks.map(p=>[p.label,p.cell.run_id])).toEqual([
      ['Favourable','A-20'],['Typical','A-11'],['Delayed','A-2'],
    ]);
    expect(ranked.count).toBe(21);
    expect(ranked.evaluated).toHaveLength(22);
    expect(sampleSource(data,'A-22')?.cell.completion_xt).toBeNull();
    expect(sampleSource(data,'A-23')).toBeNull();
    expect(JSON.stringify(data)).toBe(before);
  });

  it('distinguishes tied, missing and non-calculated finishes without interpolating a run',()=>{
    const ties=study([result('A',3,20),result('A',1,20),result('A',2,20)]);
    expect(rankedSamples(ties,'A').picks.map(p=>p.cell.case_no)).toEqual([1,2,3]);
    expect(rankedSamples(ties,'A').tied).toBe(true);
    expect(rankedSamples(study([result('A',1,null)]),'A').picks).toEqual([]);
    expect(rankedSamples(study([result('A',1,null,{status:'queued'})]),'A').evaluated).toEqual([]);
  });

  it('limits switching to the identical case and sample and checks the current saved attempt',()=>{
    const data=study([result('A',1,20),result('B',1,25),result('A',2,20),result('B',2,25),
      result('B',1,30,{run_id:'wrong',sample_id:'other'}),result('B',1,null,{run_id:'failed',status:'failed'})]);
    const sample=sampleSource(data,'A-1','Typical')!;
    expect(sample.members.map(c=>c.run_id)).toEqual(['A-1','B-1']);
    expect(sampleSource(data,'wrong')).toBeNull();
    const run={id:'B-1',status:'succeeded',basis:'projected',generation:'g',run_generation:'g',case_id:'case-1',
      option_version_id:'B',baseline_id:'base',objective_id:'goal',horizon_xt:iso(60),completion_xt:iso(25),
      objective_met:true,staff_min:60,input_sha256:'input-B-1',result_sha256:'result-B-1',
      conditions:{case_set_id:'set',sample_id:{case_no:1,method:'seeded',seed:0}}} as unknown as Run;
    expect(matchesSample(sample,run)).toBe(true);
    for(const mismatch of [
      {id:'B-2'},{case_id:'other'},{baseline_id:'old'},{objective_id:'other'},{option_version_id:'A'},
      {generation:'other'},{run_generation:'old'},{horizon_xt:iso(30)},{completion_xt:iso(26)},
      {result_sha256:'new-result'},{input_sha256:'new-input'},{staff_min:59},{objective_met:false},
      {conditions:{...run.conditions,injection_id:'event'}},
      {conditions:{...run.conditions,sample_id:{case_no:1,method:'seeded',seed:1}}},
    ])expect(matchesSample(sample,{...run,...mismatch})).toBe(false);
  });
});
