import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Note, ReviewDecisionResponse } from '../../core/openapi';
import { ExerciseCalendar } from '../exercise-time';
import { suggestedChecks } from './follow-ups';
import { OutcomeReportComponent, reportEvidence } from './outcome-report';
import { plannedTeams, teamTime, workChange } from './team-time';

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

const work={projected_staff_min:55,actual_staff_min:30,delta_staff_min:-25};
const reviewed={...review,...work,activities:[{...review.activities[0]!,...work}]};
const plan={id:'run',generation:'g',option_version_id:'plan',status:'succeeded' as const,
  run_generation:'g',deadline_xt:at,staff_min:55,objective_name:'Inspect five training vehicles',
  resources:{max_staff_min:210,max_concurrent_staff:12},
  activities:[{activity_code:'TASK',staff:5,staff_min:55,start_xt:'2026-12-25T09:19:00Z',end_xt:at,
    planned_start_xt:null,planned_end_xt:null,binding:null,delay_cause:null,delay_event_id:null,status:'completed' as const}]};

describe('plain language work in a decision review',()=>{
  it('distinguishes missing work from zero and handles units',()=>{
    expect([null,-1,0,1,60,61,130].map(teamTime)).toEqual([
      'Unknown','Unknown','0 minutes','1 minute','1 hour','1 hour 1 minute','2 hours 10 minutes']);
    expect(workChange(null)).toBe('No comparison available');
    expect(workChange(0)).toBe('Same amount of work');
    expect(workChange(25)).toBe('25 more minutes of work');
  });
  it('shows staffing only when the approved activity and calculated effort match',()=>{
    expect(plannedTeams(reviewed,plan).get('TASK')).toBe('5 people for 11 minutes');
    for(const change of [{id:'other'},{generation:'old'},{option_version_id:'other'},{status:'failed' as const}])
      expect(plannedTeams(reviewed,{...plan,...change}).size).toBe(0);
    for(const change of [{staff:4},{staff_min:54},{start_xt:null},{end_xt:'2026-12-25T09:31:00Z'},
        {status:'incomplete' as const},{activity_code:'OTHER'}])
      expect(plannedTeams(reviewed,{...plan,activities:[{...plan.activities[0]!,...change}]}).size).toBe(0);
  });
  it('does not infer a recorded team size or duration from a total and a finish',()=>{
    TestBed.configureTestingModule({providers:[{provide:ExerciseCalendar,useValue:{offset:()=>null}}]});
    const fixture=TestBed.createComponent(OutcomeReportComponent);
    for(const [key,value] of Object.entries({review:reviewed,projection:plan,exercise:'Test',notes:[]}))
      fixture.componentRef.setInput(key,value);
    fixture.detectChanges();
    fixture.componentInstance.generated.set(true);
    fixture.detectChanges();
    const view:HTMLElement=fixture.nativeElement;
    const columns=view.querySelectorAll('.report-work div');
    expect(columns[0]?.textContent).toContain('5 people for 11 minutes');
    expect(columns[1]?.textContent).toContain('Combined work · 30 minutes');
    expect(columns[1]?.textContent).not.toContain('people');
    expect(view.textContent).toContain('25 fewer minutes of work');
    expect(view.querySelectorAll('.report-checks li')).toHaveLength(4);
    expect(view.querySelector('.report-checks')?.textContent).toContain('Staffing · TASK');
    expect(view.textContent).toContain('2026-12-25 09:30:00 UTC');
    fixture.componentRef.setInput('review',{...reviewed,unlinked_count:1});
    fixture.detectChanges();
    expect(view.querySelector('.outcome-sheet')).toBeNull();
    fixture.componentInstance.generated.set(true);
    fixture.detectChanges();
    expect(view.querySelector('.report-checks')).toBeNull();
    expect(view.textContent).toContain('evidence gaps');
    fixture.componentRef.setInput('stale',true);
    fixture.detectChanges();
    expect(view.querySelector('.outcome-sheet')).toBeNull();
  });
});

describe('suggested follow-ups for the selected attempt',()=>{
  it('uses the measured margin and compares actual work with the approved limit',()=>{
    const results=suggestedChecks({...reviewed,remaining_min:-0.5},
      {...plan,resources:{...plan.resources,max_staff_min:20}},false);
    expect(results.find(c=>c.topic==='Schedule')?.reason).toContain('30 seconds after');
    expect(results.find(c=>c.topic==='Work allocation')?.reason).toContain('exceeded the limit by 10 minutes');
    expect(results.find(c=>c.topic==='Equipment and safety')?.action).toContain('maintenance record');
    expect(results.find(c=>c.topic==='Staffing · TASK')?.reason).toContain('30 minutes against 55 minutes');
    expect(suggestedChecks({...reviewed,remaining_min:5},plan,false)[0]?.reason).toContain('5 minutes before');
  });
  it('selects the largest work change without deriving actual headcount or modifying activities',()=>{
    const second={...reviewed.activities[0]!,activity_code:'SECOND',actual_staff_min:90,delta_staff_min:35};
    const rows=[...reviewed.activities,second];
    const results=suggestedChecks({...reviewed,activities:rows,actual_staff_min:120,projected_staff_min:110,
      delta_staff_min:10},null,false);
    expect(results.find(c=>c.topic==='Staffing · SECOND')?.reason).toContain('1 hour 30 minutes');
    expect(results.some(c=>c.topic==='Staffing · TASK')).toBe(false);
    expect(rows.map(a=>a.activity_code)).toEqual(['TASK','SECOND']);
  });
  it('does not reuse equipment or resource details from a different projection or attempt',()=>{
    for(const change of [{generation:'another'},{run_generation:'other'},{id:'unapproved'},
        {option_version_id:'v2'},{deadline_xt:'2026-12-25T09:31:00Z'},{staff_min:100}]){
      expect(suggestedChecks(reviewed,{...plan,...change},false).map(c=>c.topic)).toEqual(['Schedule','Staffing · TASK']);
    }
    expect(suggestedChecks({...reviewed,execution:null},plan,false)).toEqual([]);
    expect(suggestedChecks(reviewed,plan,true)).toEqual([]);
    expect(suggestedChecks({...reviewed,execution:{...reviewed.execution!,state:'cancelled'}},plan,false)).toEqual([]);
  });
  it('distinguishes zero from absent limits and omits unrelated equipment prompts',()=>{
    const results=suggestedChecks(reviewed,{...plan,objective_name:'Review a training roster',
      resources:{...plan.resources,max_staff_min:null}},false);
    expect(results.map(c=>c.topic)).toEqual(['Schedule','Staffing · TASK']);
    expect(results[0]?.reason).toContain('exactly at the deadline');
    const zero=suggestedChecks(reviewed,{...plan,objective_name:'Check the safety handover',
      resources:{...plan.resources,max_staff_min:0}},false);
    expect(zero.find(c=>c.topic==='Work allocation')?.reason).toContain('exceeded the limit');
    expect(zero.find(c=>c.topic==='Safety review')?.action).toContain('supervisor');
  });
});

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
