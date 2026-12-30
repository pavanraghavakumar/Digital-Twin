import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { SessionStore } from '../../core/session';
import type { Run } from '../runs/service';
import { exerciseElapsed } from '../planning/state';
import { sequence, simulationChart } from './activity-chart';
import { type Evaluations, indexEvaluations } from './evaluation';
import { activityRange, OptionCardComponent } from './list';
import type { Option } from './service';

const projection=(id:string,override:Partial<Run>={}):Run=>({
  id,run_generation:'n1',option_id:'a',option_version_id:'v1',version_no:1,option_name:'Current plan',
  created_at:'2026-01-01T10:05:00Z',status:'succeeded',objective_met:true,baseline_id:'b',baseline_name:'Ready',
  can_repeat:true,case_id:null,conditions:{},...override,
} as Run);

function render(execute=false){
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient()]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'viewer',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...(execute?['dt.run.execute']:[])]}]});
  session.select('north','n1');
  const item:Option={id:'a',generation_id:null,is_reference:true,status:'candidate',name:'Current plan',version:1,
    head:{id:'v1',option_id:'a',version_no:1,content_sha256:'hash',created_at:'2026-01-01T10:00:00Z',
      created_by:null,derived_from_id:null,plan:[
        {code:'A',staff:1,duration_min:5,predecessors:[]},
        {code:'B',staff:3,duration_min:null,predecessors:['A']},
      ],rationale:{reason:'Exercise plan',assumptions:[],changes:[],completion_xt:null,staff_min:null,
        reference_version_id:null,delta_min:null,delta_staff_min:null}}};
  const fixture=TestBed.createComponent(OptionCardComponent);
  const show=(option:Option)=>{
    fixture.componentRef.setInput('option',option);
    fixture.detectChanges();
  };
  const history=(rows:Run[],state:Evaluations['state']='ready')=>{
    fixture.componentRef.setInput('history',{state,versions:indexEvaluations(rows,'n1')});
    fixture.detectChanges();
  };
  show(item);
  return {fixture,show,item,history,element:fixture.nativeElement as HTMLElement};
}

describe('Saved option summaries',()=>{
  it('shows elapsed exercise time including seconds and day changes, never time until a wall clock deadline',()=>{
    expect(exerciseElapsed('2026-01-01T08:05Z','2026-01-01T08:30Z')).toBe('25 min');
    expect(exerciseElapsed('2026-01-01T23:55Z','2026-01-02T00:12:31.500Z')).toBe('17 min 31.5 s');
    expect(exerciseElapsed('2026-01-01T23:55Z','2026-01-01T23:55Z')).toBe('0 min');
    expect(exerciseElapsed('2026-01-02T00:05Z','2026-01-01T23:55Z')).toBe('');
    expect(exerciseElapsed('invalid','2026-01-01T23:55Z')).toBe('');
    expect(exerciseElapsed(undefined,'2026-01-01T23:55Z')).toBe('');
  });

  it('lays out parallel work and a join without counting parallel minutes twice',()=>{
    const a={code:'A',duration_min:5,staff:1,predecessors:[]};
    const b={...a,code:'B',duration_min:10};
    const c={...a,code:'C',predecessors:['A','B'],earliest_xt:'2026-01-01T18:30Z'};
    const result=sequence([c,b,a])!;
    expect(result.total).toBe(15);
    expect(result.rows.map(r=>r.start)).toEqual([0,0,10]);
    expect(sequence([a,c])).toBeNull();
    expect(sequence([a,{...b,predecessors:['C']},c])).toBeNull();
    expect(sequence([a,a])).toBeNull();
    expect(sequence([{...a,duration_min:null}])).toBeNull();
  });

  it('uses the exact simulation for a completed chart and never implies missing or unrelated times',()=>{
    const {fixture,item,history,element}=render();
    const at=(minute:number)=>'2026-01-01T08:'+String(minute).padStart(2,'0')+':00Z';
    const activity=(code:string,start:number,end:number)=>({
      activity_code:code,status:'completed',start_xt:at(start),end_xt:at(end),staff:3,
    } as Run['activities'][number]);
    const saved=projection('run',{baseline_xt:at(5),completion_xt:at(30),
      activities:[activity('B',20,30),activity('A',5,10)]});
    const chart=simulationChart(item.head.plan,saved)!;
    expect(chart.rows[1]).toMatchObject({left:60,width:40,minutes:10});
    expect(simulationChart(item.head.plan,{...saved,completion_xt:null})).toBeNull();
    expect(simulationChart(item.head.plan,{...saved,activities:[activity('B',20,30)]})).toBeNull();
    expect(simulationChart(item.head.plan,{...saved,completion_xt:at(28)})).toBeNull();
    fixture.componentRef.setInput('names',new Map([['A','Equipment check']]));
    fixture.componentRef.setInput('baseline','b');
    history([saved]);
    expect(element.querySelector('.sequence')?.textContent).toContain('Equipment check');
    expect(element.querySelector('.summary')?.textContent).toContain('08:05 → 08:30');
    expect(element.querySelector('.summary')?.textContent).toContain('25 min simulated');
    fixture.componentRef.setInput('scale',50);
    fixture.detectChanges();
    const last=element.querySelectorAll<HTMLElement>('.track i')[1]!;
    expect(last.style.left).toBe('30%');
    expect(last.style.width).toBe('20%');
    history([saved],'denied');
    expect(element.querySelector('.sequence')).toBeNull();
    fixture.componentRef.setInput('baseline','another');
    history([saved]);
    expect(element.querySelector('.sequence')).toBeNull();
  });

  it('reports only complete per-activity ranges',()=>{
    expect(activityRange([])).toBeNull();
    expect(activityRange([8,undefined])).toBeNull();
    expect(activityRange([null,15,12])).toBeNull();
    expect(activityRange([2,2])).toBe('2');
    expect(activityRange([9,12,0,8])).toBe('0–12');
  });
  it('keeps the reference and steps visible to a viewer without offering execution',()=>{
    const {fixture,element}=render();
    expect(element.textContent).toContain('Reference');
    expect(element.textContent).toContain('1–3 staff');
    expect(element.textContent).toContain('Mode duration');
    expect(element.textContent).not.toContain('Projected');
    expect(element.querySelector('a.inspect')?.getAttribute('href')).toContain('/options/a?generation=n1');
    expect(element.querySelector('a.cta')).toBeNull();
    expect(element.querySelector('.task-sequence')).toBeNull();
    element.querySelector('button')!.click();
    fixture.detectChanges();
    expect(element.querySelector('.task-sequence')?.textContent).toContain('After A');
  });
  it('updates a dismissed plan without substituting activity values for a partial projection',()=>{
    const {show,item,element}=render();
    show({...item,is_reference:false,status:'dismissed',head:{...item.head,version_no:2,
      rationale:{...item.head.rationale,staff_min:0,assumptions:['Availability assumed']}}});
    expect(element.textContent).toContain('Dismissed');
    expect(element.textContent).not.toContain('Reference');
    expect(element.textContent).toContain('Projected');
    expect(element.textContent).toContain('0 staff-minutes');
    expect(element.textContent).toContain('Unknown finish');
    expect(element.textContent).toContain('1 assumption');
  });
  it('limits completed results to the matching option, generation and exact version',()=>{
    const {show,item,element,history}=render(true);
    show({...item,head:{...item.head,rationale:{...item.head.rationale,staff_min:5}}});
    history([
      projection('old',{run_generation:'archived'}),projection('renumbered',{version_no:2}),
      projection('other',{option_id:'other'}),projection('revision',{option_version_id:'v2'}),
      projection('sample',{case_id:'case-1'}),projection('event',{conditions:{injection_id:'event-1'}}),
    ]);
    expect(element.textContent).toContain('Projected');
    expect(element.textContent).toContain('Not yet run');
    expect(element.querySelector('a.cta')?.getAttribute('aria-label')).toBe('Evaluate Current plan v1');
    expect(element.querySelector('a.cta')?.getAttribute('href')).toBe('/dt/exercises/north/runs?generation=n1&option=a&version=v1');
    history([projection('first'),projection('recent',{created_at:'2026-01-01T10:09:00Z',objective_met:false})]);
    expect(element.textContent).toContain('Run complete');
    expect(element.textContent).toContain('Objective missed');
    expect(element.textContent).not.toContain('Evaluate');
    expect(element.querySelector('a.cta')?.getAttribute('href')).toBe('/dt/exercises/north/runs/recent?generation=n1');
    expect(element.querySelector('a.repeat')?.getAttribute('href')).toBe('/dt/exercises/north/runs/recent?generation=n1&repeat=1');
    show({...item,head:{...item.head,id:'new-head',version_no:2}});
    expect(element.textContent).toContain('Not yet run');
    expect(element.querySelector('a.cta')?.getAttribute('href')).toContain('version=new-head');
    expect(element.querySelector('a.repeat')).toBeNull();
  });
  it('keeps results readable without offering repeat to viewers or for unavailable engines',()=>{
    const {history,element}=render();
    history([projection('review',{objective_met:null})]);
    expect(element.textContent).toContain('Objective not evaluated');
    expect(element.querySelector('a.cta')?.getAttribute('aria-label')).toBe('View results for Current plan v1');
    expect(element.querySelector('a.repeat')).toBeNull();
  });
  it('follows active and failed attempts without discarding the earlier completed result',()=>{
    const {history,element}=render(true);
    for(const status of ['queued','running'] as const){
      history([projection('complete'),projection('pending',{status,created_at:'2026-01-01T11:00:00Z'})]);
      expect(element.querySelector('[aria-label^="Previous results"]')?.getAttribute('href')).toContain('/runs/complete?');
      expect(element.querySelector('[aria-label^="View progress"]')?.getAttribute('href')).toContain('/runs/pending?');
      expect(element.querySelector('a.repeat')).toBeNull();
      expect(element.textContent).not.toContain('Evaluate');
    }
    history([projection('failed',{status:'failed',can_repeat:false})]);
    expect(element.textContent).toContain('Run failed');
    expect(element.textContent).not.toContain('Objective met');
    expect(element.querySelector('a.cta')?.getAttribute('aria-label')).toBe('View failure for Current plan v1');
    expect(element.querySelector('a.repeat')).toBeNull();
  });
  it('withholds first-run and repeat actions while results cannot be verified',()=>{
    const {history,element}=render(true);
    for(const state of ['loading','error','denied','stale','refreshing'] as const){
      history([],state);
      expect(element.textContent).not.toContain('Not yet run');
      expect(element.querySelector('a.cta')).toBeNull();
    }
    history([projection('known')],'stale');
    expect(element.textContent).toContain('out of date');
    expect(element.querySelector('a.cta')?.getAttribute('href')).toContain('/runs/known?');
    expect(element.querySelector('a.repeat')).toBeNull();
  });
});
