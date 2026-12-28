import { describe, expect, it } from 'vitest';
import type { Note, ReviewDecisionResponse } from '../../core/openapi';
import { reportEvidence } from './outcome-report';

const at='2026-12-25T09:30:00Z';
const review:ReviewDecisionResponse={
  data_origin:'synthetic',generation:'g',at,exercise_xt:at,seq:8,committed_seq:8,
  decision:{id:'approval',comparison_id:'comparison',current:false,decided_at:at,decided_xt:at,decided_by:'owner',
    option_version_id:'plan',outstanding_assumptions:[],plan_name:'Selected',primary_run_id:'run',run_ids:['run'],
    rationale:'Use verified input',reconsider_condition:'Status changed'},
  execution:{id:'attempt',attempt_no:1,decision_id:'approval',option_version_id:'plan',run_id:'run',state:'completed',
    started_by:'planner',started_xt:at,finished_xt:at,reason:''},
  projected_finish_xt:at,actual_finish_xt:at,projected_staff_min:0,actual_staff_min:0,
  deadline_xt:at,remaining_min:0,delta_min:0,delta_staff_min:0,objective_met:false,
  notes:[],unlinked_count:0,sources:[],
  activities:[{activity_code:'TASK',observation:'Recorded',projected_finish_xt:at,actual_finish_xt:at,
    projected_staff_min:0,actual_staff_min:0,delta_min:0,delta_staff_min:0,
    source_report_id:'ref',outcome_id:'outcome',received_xt:at}],
};
const note:Note={id:'selected',created_at:at,created_xt:at,created_by:'reviewer',current:true,decision_id:'approval',
  kind:'follow_up',owner_name:'planner',due_date:'2026-12-30',body:'Review variance'};

describe('after-action report evidence',()=>{
  it('retains zero values, a missed objective and only current approved revision or exercise-event notes',()=>{
    const event={...note,id:'event',decision_id:null,event_entity_id:'receipt'};
    const result=reportEvidence(review,[note,event,{...note,id:'old',current:false},{...note,id:'other',decision_id:'other'}]);
    expect(result).toEqual({gaps:[],related:[note,event]});
  });
  it('rejects mismatched attempts, unrelated projections and missing provenance',()=>{
    for(const change of [{decision_id:'other'},{run_id:'other'},{option_version_id:'other'}])
      expect(reportEvidence({...review,execution:{...review.execution!,...change}},[])).toBeNull();
    expect(reportEvidence({...review,generation:''},[])).toBeNull();
  });
  it('flags missing, partial and cancelled attempts without imputing effort',()=>{
    const result=reportEvidence({...review,execution:null,actual_staff_min:null,unlinked_count:1,
      activities:[{...review.activities[0]!,actual_finish_xt:null}]},[]);
    expect(result?.gaps).toHaveLength(4);
    expect(result?.gaps.join(' ')).toContain('TASK');
    expect(reportEvidence({...review,execution:{...review.execution!,state:'cancelled'}},[])?.gaps).toHaveLength(1);
    expect(reportEvidence({...review,execution:{...review.execution!,state:'active'}},[])?.gaps).toHaveLength(1);
  });
});
