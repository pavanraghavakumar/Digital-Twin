import { describe, expect, it } from 'vitest';
import { describeSuggestion } from './suggestion';

const standard={
  name:'Standard',option_version_id:'one',feasible:true,support:'synthetic_only',limitations:[] as string[],
  score:0.6,score_min:0.4,score_max:0.7,staff_min:75,deadline_margin_min:5,completion_xt:'2026-12-28T09:55:00Z',
};
const fast={...standard,name:'Fast',option_version_id:'two',score:0.8,staff_min:120,
  score_min:0.6,score_max:0.95,completion_xt:'2026-12-28T09:50:00Z'};

describe('saved recommendation summary',()=>{
  it('explains the recorded choice and never promotes a candidate from a score alone',()=>{
    const choices=[standard,fast];
    const result=describeSuggestion('two',choices)!;
    expect(result.plan).toBe(fast);
    expect(result.summary).toContain('5 min earlier and uses 45 more staff-minutes');
    expect(result.overlap).toBe(true);
    expect(choices).toEqual([standard,fast]);
    expect(describeSuggestion('one',choices)?.summary).toContain('5 min later and uses 45 fewer staff-minutes');
    for(const id of [null,'','stale'])expect(describeSuggestion(id,choices)).toBeNull();
    expect(describeSuggestion('one',[standard,standard])).toBeNull();
  });
  it('leaves unsupported or infeasible options out of the comparison',()=>{
    for(const patch of [{feasible:false},{support:'insufficient_support'},{limitations:['Capacity']}]){
      const choices=[standard,{...fast,...patch}];
      expect(describeSuggestion('two',choices)).toBeNull();
      expect(describeSuggestion('one',choices)?.summary).toContain('Only this plan');
    }
  });
  it('chooses a comparable plan by score then effort, including ties and missing times',()=>{
    const other={...standard,option_version_id:'x',name:'Other',staff_min:76};
    const picked={...fast,score_min:0.75,completion_xt:null};
    const result=describeSuggestion('two',[other,picked,standard])!;
    expect(result.summary).toContain('Compared with Standard');
    expect(result.summary).not.toContain('finishes');
    expect(result.overlap).toBe(false);
    expect(describeSuggestion('one',[standard,other])?.summary).toContain('same time and uses 1 fewer staff-minute ');
    expect(describeSuggestion('one',[standard,{...other,staff_min:75}])?.summary).toContain('same staff time');
  });
});
