import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { NEVER, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { DecisionFormComponent, consistentEvidence } from '../decisions/form';
import { DtDecisionService } from '../decisions/service';
import type { Member } from '../comparisons/service';
import { searchRuns } from '../comparisons/list';
import { sourceFields, timelineBounds } from '../review/review';
import { RunInputsComponent, parseEffort } from '../runs/inputs';
import type { Activity, Run } from '../runs/service';
import { project, replayClock } from '../run-playback/projection';

const start=Date.parse('2026-12-25T09:30:00Z');
const iso=(min:number)=>new Date(start+min*60000).toISOString();
const member=(id:string)=>({run_id:id,plan_name:id,matched:true,status:'succeeded',study_only:false,
  option_version_id:id+'-version',baseline_id:'snapshot',objective_id:'deadline',finish_xt:iso(20)} as Member);
const run=(id:string)=>({id,status:'succeeded',option_version_id:id+'-version',version_no:1,basis:'projected',
  baseline_id:'snapshot',objective_id:'deadline',baseline_xt:iso(0),deadline_xt:iso(30),horizon_xt:iso(60),
  completion_xt:iso(20),activities:[],assumptions:[],baseline_name:'Readiness',case_id:null} as unknown as Run);

function planning(owner=true){
  const close=new Subject<boolean>();
  const status=signal({name:'North Hall',status:'open'});
  const open=vi.fn((_component:unknown,_settings:{data:{current:()=>boolean}})=>({afterClosed:()=>close}));
  const record=vi.fn(()=>NEVER);
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),
    {provide:MatDialog,useValue:{open}},{provide:DtStreamService,useValue:{status:{value:status}}},
    {provide:DtDecisionService,useValue:{record}},
  ]});
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'owner',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...(owner?['dt.decision.record']:[])]}]});
  store.select('north','n1');
  return {open,close,record,status,store};
}
function approval(owner=true){
  const context=planning(owner);
  const fixture=TestBed.createComponent(DecisionFormComponent);
  fixture.componentRef.setInput('head',null);
  fixture.componentRef.setInput('ready',true);
  fixture.componentRef.setInput('runs',[run('Fast'),run('Lean')]);
  fixture.componentRef.setInput('comparison',{id:'plans',name:'Plans',runs:[member('Fast'),member('Lean')]});
  fixture.detectChanges();
  const component=fixture.componentInstance;
  component.form.patchValue({primary_run_id:'Fast',rationale:'Allow time for handover',
    assumptions:'Evidence reviewed',reconsider_condition:'Staffing changes'});
  fixture.detectChanges();
  return {fixture,component,...context};
}

describe('approval evidence and keyboard recovery',()=>{
  it('checks every selected run against its pinned member, status, basis, and frozen inputs',()=>{
    const entry=member('Lean'),actual=run('Lean');
    expect(consistentEvidence(entry,actual)).toBe(true);
    expect(consistentEvidence({...entry,study_only:true},actual)).toBe(false);
    expect(consistentEvidence(entry,undefined)).toBe(false);
    for(const change of [{status:'failed' as const},{status:'queued' as const},{baseline_id:'new'},
      {objective_id:'new'},{option_version_id:'revised'},{case_id:'sample'},{completion_xt:null}]) {
      expect(consistentEvidence(entry,{...actual,...change})).toBe(false);
    }
  });
  it('keeps the narrative and restores keyboard focus when a supporting run disappears',()=>{
    const {component,fixture,open}=approval();
    expect(component.valid()).toBe(true);
    fixture.componentRef.setInput('runs',[run('Fast')]);
    fixture.detectChanges();
    expect(component.unavailable()).toEqual(['Lean']);
    component.save();
    expect(open).not.toHaveBeenCalled();
    const recovery:HTMLButtonElement=fixture.nativeElement.querySelector('button[data-review-unavailable]');
    expect(recovery.textContent).toContain('Remove unavailable evidence');
    recovery.click();fixture.detectChanges();
    expect(component.form.controls.run_ids.value).toEqual(['Fast']);
    expect(component.form.controls.rationale.value).toBe('Allow time for handover');
    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('select'));
    expect(component.valid()).toBe(true);
  });
  it('invalidates a pending confirmation if the draft changes even when the primary stays the same',()=>{
    const {component,open,record,close}=approval();
    component.save();
    const current=open.mock.calls[0]![1].data.current;
    expect(current()).toBe(true);
    component.form.controls.rationale.setValue('Revised after reviewing the comparison');
    expect(current()).toBe(false);
    close.next(true);
    expect(record).not.toHaveBeenCalled();
  });
  it('prevents approval after a concurrent revision or closure, preserving typed reasons',()=>{
    const {component,fixture,open,record,close,status}=approval();
    fixture.componentRef.setInput('head',{id:'prior',decided_xt:iso(0)});
    fixture.detectChanges();
    expect(component.stale()).toBe(true);
    component.save();expect(open).not.toHaveBeenCalled();
    component.reconcile();
    component.form.controls.revision_reason.setValue('   ');
    component.save();expect(open).not.toHaveBeenCalled();
    component.form.controls.revision_reason.setValue('Verified additional handover time');
    component.save();expect(open).toHaveBeenCalledOnce();
    status.set({name:'North Hall',status:'closed'});
    close.next(true);expect(record).not.toHaveBeenCalled();
    expect(component.form.controls.rationale.value).toBe('Allow time for handover');
  });
  it('rejects an unauthorised direct submit, duplicate evidence and oversized assumption lists',()=>{
    const {component,open}=approval(false);
    component.save();expect(open).not.toHaveBeenCalled();
    component.form.controls.run_ids.setValue(['Fast','Fast']);
    expect(component.valid()).toBe(false);
    const control=component.form.controls.assumptions;
    control.setValue('a'.repeat(2001));expect(control.invalid).toBe(true);
    control.setValue('a\n'.repeat(101));expect(control.invalid).toBe(true);
    control.setValue('a\n'.repeat(100));expect(control.valid).toBe(true);
  });
});

describe('review and comparison controls',()=>{
  it('searches run names, evidence, status, versions and identifiers without changing the source list',()=>{
    const fast={...run('id1'),option_name:'Fast',objective_name:'Check handover',version_no:2};
    const lean={...run('id2'),option_name:'Lean',baseline_name:'Restricted',status:'failed' as const};
    const rows=[fast,lean];
    for(const q of [' id1 ', 'fast','readiness','V2','HANDOVER']){
      expect(searchRuns(rows,q)).toEqual([fast]);
    }
    expect(searchRuns(rows,'Failed')).toEqual([lean]);
    expect(searchRuns(rows,'unknown')).toEqual([]);
    expect(searchRuns(rows,'  ')).toBe(rows);
    expect(rows).toEqual([fast,lean]);
  });
  it('treats timeline filter endpoints as inclusive exercise time and rejects reversed or invalid limits',()=>{
    expect(timelineBounds('','')).toEqual({first:-Infinity,last:Infinity});
    expect(timelineBounds('2026-12-25T09:30','2026-12-25T09:30:00')).toEqual({first:start,last:start});
    expect(timelineBounds('2026-12-25T09:30:01','2026-12-25T09:30')).toBeNull();
    expect(timelineBounds('','not-a-date')).toBeNull();
  });
  it('preserves each historical field’s own source, zero values and missing provenance',()=>{
    const raw={fields:{staff:0,availability:'known_limited',name:null},field_sources:{
      staff:{report_id:'duty',source:'Team',observed_xt:iso(-4),received_xt:iso(2)},
      availability:{report_id:'site',source:'Office',observed_xt:iso(-8),received_xt:iso(6)},
    }};
    expect(sourceFields(raw)).toMatchObject([
      {name:'staff',value:'0',source:'Team',report:'duty',observed:iso(-4),received:iso(2)},
      {name:'availability',value:'known_limited',source:'Office',report:'site',observed:iso(-8),received:iso(6)},
      {name:'name',value:'Unknown',observed:null,received:null},
    ]);
    expect(sourceFields({fields:null})).toEqual([]);
  });
});

describe('run limits and projected timelines',()=>{
  it('explains an invalid horizon before blur or submission and clears it on correction',()=>{
    planning();
    const fixture=TestBed.createComponent(RunInputsComponent);
    fixture.componentRef.setInput('purpose','run');
    const catalog={templates:[],baselines:[{id:'b',name:'Ready',baseline_xt:iso(0)}],
      objectives:[{id:'o',name:'Complete',current:true,completion:['REPORT'],deadline_xt:iso(30),
        max_concurrent_staff:9,max_staff_min:150}]};
    fixture.componentRef.setInput('catalog',catalog);
    fixture.detectChanges();
    const input:HTMLInputElement=fixture.nativeElement.querySelector('[formControlName="horizon"]');
    const edit=(value:string)=>{
      input.value=value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      fixture.detectChanges();
    };
    input.focus();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    for(const value of ['0','','-1','1.5','5256001']){
      edit(value);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(fixture.nativeElement.textContent).toContain('The horizon must be after the baseline');
      expect(document.activeElement).toBe(input);
      expect(fixture.componentInstance.form.controls.horizon.touched).toBe(false);
    }
    fixture.componentRef.setInput('catalog',{...catalog});
    fixture.detectChanges();
    expect(fixture.componentInstance.read()).toBeNull();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Check the baseline');
    edit('10');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(fixture.componentInstance.read()?.horizon_xt).toBe(iso(10));
  });
  it('keeps defaults visible, checks the service bound and rejects a deadline before the evidence',()=>{
    planning();
    const fixture=TestBed.createComponent(RunInputsComponent);
    fixture.componentRef.setInput('purpose','run');
    fixture.componentRef.setInput('catalog',{templates:[],baselines:[{id:'b',name:'Ready',baseline_xt:iso(0)}],
      objectives:[{id:'o',name:'Complete',current:true,completion:['REPORT'],deadline_xt:iso(30),
        max_concurrent_staff:9,max_staff_min:150}]});
    fixture.detectChanges();
    const component=fixture.componentInstance;
    component.form.patchValue({staff:null,effort:'',deadline:'2026-12-25T09:29'});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('150 staff-minutes (objective default)');
    expect(fixture.nativeElement.textContent).toContain('9 concurrent staff (objective default)');
    expect(component.read()).toBeNull();
    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('[formControlName="deadline"]'));
    component.form.patchValue({deadline:'2026-12-25T09:30',staff:2147483648});
    expect(component.read()).toBeNull();
    component.form.patchValue({staff:null});
    expect(component.read()).toEqual({baseline_id:'b',objective_id:'o',deadline_xt:iso(0),horizon_xt:iso(60)});
    expect(parseEffort('2147483647','minutes')).toBe(2147483647);
    expect(parseEffort('2147483648','minutes')).toBeNull();
    expect(parseEffort('1','days')).toBeNull();
  });
  it('restores the absolute exercise instant and speed after recovering an earlier comparison choice',()=>{
    const saved=run('Fast');
    const recovered={...run('Current'),baseline_xt:iso(-10)};
    const {start:origin,clock}=replayClock([saved,recovered],{at:start+20*60000,rate:4});
    expect(clock.position).toBe(30);
    expect(origin+clock.position*60000).toBe(start+20*60000);
    expect(clock.rate).toBe(4);
    expect(clock.playing).toBe(false);
  });
  it('holds incomplete progress at the cutoff and never turns missing starts into completions',()=>{
    const stage={start_xt:iso(10),end_xt:iso(20),planned_start_xt:iso(10),planned_end_xt:iso(30),status:'incomplete'} as Activity;
    expect(project(stage,start+25*60000,start+20*60000)).toMatchObject({state:'Incomplete at horizon',percent:50,finished:false});
    expect(project({...stage,status:'completed',start_xt:null},start+25*60000,start+20*60000).finished).toBe(false);
    const blocked={...stage,status:'not_started' as const,planned_start_xt:null,start_xt:null,delay_cause:'No access'};
    expect(project(blocked,start-1,start+20*60000,start).state).toBe('Waiting');
    expect(project(blocked,start,start+20*60000,start).state).toBe('Delayed');
  });
});
