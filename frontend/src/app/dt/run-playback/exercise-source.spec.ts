import { describe, expect, it } from 'vitest';
import type { Objective, Run, Template } from '../runs/service';
import type { Site } from '../exercise-scene/locations';
import { exerciseSource, objectiveSteps, taskSiteKeys } from './exercise-source';

const objective={id:'now',current:true,completion:['finish'],created_at:'2026-12-25T10:00:00Z'} as Objective;
const run=(id:string,minute:number,patch:Partial<Run>={})=>({
  id,created_at:'2026-12-25T10:0'+minute+':00Z',objective_id:'now',run_generation:'current',
  status:'succeeded',activities:[{activity_code:'finish'}],...patch,
} as Run);
const task=(code:string,...predecessors:string[])=>({code,predecessors} as Template);

describe('exercise-specific simulation',()=>{
  it('selects the newest playable run for a current objective in this generation',()=>{
    const match=run('match',2);
    const runs=[run('older',1),run('archived',3,{run_generation:'old'}),run('queued',4,{status:'queued'}),
      run('empty',5,{activities:[]}),run('former objective',6,{objective_id:'former'}),match];
    expect(exerciseSource('current',[objective,{...objective,id:'former',current:false}],runs)).toEqual({run:match});
    expect(exerciseSource('current',[objective],runs.slice(1,-1))).toEqual({objective});
    expect(exerciseSource('current',[],runs)).toBeNull();
  });
  it('pins a decision to its saved objective without substituting a newer plan or a preview',()=>{
    const pinned=run('chosen',1,{objective_id:'former'});
    const runs=[run('latest',2),pinned];
    expect(exerciseSource('current',[objective],runs,'chosen')).toEqual({run:pinned});
    expect(exerciseSource('current',[objective],runs,'missing')).toBeNull();
    expect(exerciseSource('another',[objective],runs,'chosen')).toBeNull();
  });
  it('includes prerequisites exactly once and excludes unrelated tasks',()=>{
    const steps=[task('finish','a','b'),task('a','shared'),task('b','shared'),task('shared'),task('unrelated')];
    expect(objectiveSteps(objective,steps).map(t=>t.code)).toEqual(['shared','a','b','finish']);
    expect(objectiveSteps(objective,[task('finish','missing')])).toEqual([]);
    expect(objectiveSteps(objective,[task('finish','a'),task('a','finish')])).toEqual([]);
  });
  it('uses the referenced site and never sends the cart to a team or vehicle',()=>{
    const task={required_refs:['REEF-22','REEF-07','REEF-04','REEF-02']} as Template;
    const sites=[{key:'REEF-22',index:22,resource:'transport'},{key:'REEF-07',index:7,resource:'team'},
      {key:'REEF-04',index:4},{key:'REEF-02',index:2}] as Site[];
    expect(taskSiteKeys([task],sites,'EX-AI-12345678')).toEqual(['REEF-02']);
    expect(taskSiteKeys([task],sites.slice(0,3),'EX-AI-12345678')).toEqual([undefined]);
    expect(taskSiteKeys([task],sites,'EX-REEF-01')).toEqual(['REEF-04']);
  });
});
