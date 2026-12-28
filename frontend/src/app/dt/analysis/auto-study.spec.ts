import { describe, expect, it } from 'vitest';
import { rankStudies } from './auto-study';

function choice(met:number,median:number|null,evaluated=24,total=24){
  return {met,total,evaluated,effort_staff_min:{median,count:evaluated,mean:null,p05:null,p95:null,
    minimum:null,maximum:null,distribution:[]}};
}

describe('automatic study ranking',()=>{
  it('ranks paired outcomes by attainment and then effort, preserving equal ranks and source order',()=>{
    const plans=[choice(10,20),choice(21,120),choice(21,75),choice(21,75),choice(21,null)];
    const prior=[...plans];
    const ranked=rankStudies(plans);
    expect(ranked.map(row=>row.rank)).toEqual([1,1,3,4,5]);
    expect(ranked.map(row=>row.plan)).toEqual([plans[2],plans[3],plans[1],plans[4],plans[0]]);
    expect(plans).toEqual(prior);
  });
  it('withholds rank on mismatched, failed, incomplete or empty samples',()=>{
    const first=choice(3,100);
    for(const other of [choice(1,75,0),choice(0,null,0,0),choice(1,75,20,20),choice(22,40,23)]){
      expect(rankStudies([first,other])).toEqual([{plan:first,rank:null},{plan:other,rank:null}]);
    }
    expect(rankStudies([first])[0]?.rank).toBeNull();
    expect(rankStudies([])).toEqual([]);
  });
});
