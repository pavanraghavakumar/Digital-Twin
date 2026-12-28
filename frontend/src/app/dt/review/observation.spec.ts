import { describe, expect, it } from 'vitest';
import type { ExerciseStatus, ReviewDecisionResponse } from '../../core/openapi';
import { checkEntry, emptyEntry, exerciseTime, observationWindow } from './observation';

const status={
  id:'air',code:'EX-AIR-01',generation:'g1',package_version:'1.1.0',status:'open',
  clock_state:'paused',clock_xt:'2026-12-25T14:10:00.250Z',feed:{state:'paused',generation:'g1'},
} as ExerciseStatus;
const review={
  generation:'g1',decision:{current:true,id:'d',primary_run_id:'run',option_version_id:'v',plan_name:'Reporting check'},
  execution:{state:'active',id:'attempt',attempt_no:1,decision_id:'d',run_id:'run',option_version_id:'v',started_xt:'2026-12-25T14:08:00Z'},
  activities:[{activity_code:'CHECK',projected_finish_xt:'2026-12-25T14:10:00Z',projected_staff_min:2}],
} as ReviewDecisionResponse;
const entry={completed:'2026-12-25T14:09',staff:'7',note:'  Checked the airbase reporting register.  '};

describe('Manual training observations',()=>{
  it('never treats a projection as a report or prepopulates an input',()=>{
    const window=observationWindow(status,review)!;
    expect(window.activities).toEqual([{code:'CHECK',label:'Airbase reporting check'}]);
    expect(emptyEntry()).toEqual({completed:'',staff:'',note:''});
    expect(checkEntry(window,'CHECK',emptyEntry()).observation).toBeNull();
    expect(checkEntry(window,'CHECK',entry).observation).toEqual({activity_code:'CHECK',
      completed_xt:'2026-12-25T14:09:00.000Z',staff_min:7,summary:'Checked the airbase reporting register.'});
  });

  it('accepts only the current active approved attempt on the three supported paused 1.1.0 packages',()=>{
    for(const [code,activity_code] of [['EX-YARD-01','INSPECT'],['EX-LANTERN-01','LUMA'],['EX-AIR-01','CHECK']] as const){
      expect(observationWindow({...status,code},{...review,activities:[{...review.activities[0]!,activity_code}]})).toBeTruthy();
    }
    for(const change of [
      {status:'closed'},{package_version:'1.0.0'},{code:'EX-PORT-01'},{code:'EX-AI-01234567'},
      {clock_state:'running'},{clock_state:'feed'},{feed:{...status.feed,state:'running'}},
      {feed:{...status.feed,generation:'old'}},{feed:{...status.feed,pending_id:'update'}},
    ])expect(observationWindow({...status,...change} as ExerciseStatus,review)).toBeNull();
    for(const change of [
      {generation:'other'},{execution:null},{decision:{...review.decision,current:false}},
      {execution:{...review.execution!,run_id:'other'}},{execution:{...review.execution!,decision_id:'other'}},
      {execution:{...review.execution!,state:'completed'}},{activities:[...review.activities,...review.activities]},
      {activities:[{...review.activities[0]!,outcome_id:'already-recorded'}]},
    ])expect(observationWindow(status,{...review,...change} as ReviewDecisionResponse)).toBeNull();
  });

  it('uses UTC at both inclusive boundaries, rejecting impossible calendar dates and out-of-window records',()=>{
    const window=observationWindow(status,review)!;
    for(const edge of [window.from,window.through]){
      const result=checkEntry(window,'CHECK',{...entry,completed:exerciseTime(edge)});
      expect(result.observation?.completed_xt).toBe(new Date(edge).toISOString());
    }
    for(const completed of ['2026-12-25T14:07:59.999','2026-12-25T14:10:00.251','2026-12-25T14:09Z','bad'])
      expect(checkEntry(window,'CHECK',{...entry,completed}).observation).toBeNull();
    const year={...window,from:'2026-01-01T00:00:00Z'};
    expect(checkEntry(year,'CHECK',{...entry,completed:'2026-02-30T14:09'}).observation).toBeNull();
  });

  it('requires positive bounded whole staff-minutes and a trimmed note',()=>{
    const window=observationWindow(status,review)!;
    for(const staff of ['1','1000000'])expect(checkEntry(window,'CHECK',{...entry,staff}).observation).toBeTruthy();
    for(const staff of ['0','1.5','-1','1e3','1000001',''])expect(checkEntry(window,'CHECK',{...entry,staff}).observation).toBeNull();
    for(const note of ['  ','x'.repeat(501),'bad\0input'])expect(checkEntry(window,'CHECK',{...entry,note}).observation).toBeNull();
  });
});
