import { describe, expect, it } from 'vitest';
import { of } from 'rxjs';
import { parseEffort } from '../runs/inputs';
import type { Run, Template, Activity } from '../runs/service';
import type { Member } from '../comparisons/service';
import { planErrors } from '../options/editor';
import { project, replayClock } from '../run-playback/projection';
import { adjacent, minutesRemaining } from '../review/review';
import { eligibleEvidence, eligiblePrimary } from '../decisions/form';
import { tradeoff } from '../comparisons/comparison';
import { collect, effortChange, margin, timeChange } from './state';
import { ScopedApi } from '../api';

const origin=Date.parse('2026-12-25T09:30:00Z');
const at=(minutes:number)=>origin+60_000*minutes;
const iso=(minutes:number)=>new Date(at(minutes)).toISOString();
const step=(code:string,predecessors:string[]=[])=>({code,staff:2,duration_min:15,predecessors});
const templates:Template[]=['INSPECT','EQUIP','REPORT'].map(code=>({
  code,name:code,predecessors:code==='REPORT'?['INSPECT','EQUIP']:[],
  modes:[{staff:2,duration_min:15}],required_refs:[],accepts_limited:false,
}));
const member=(plan_name:string,duration:number,staff_min:number,overrides:Partial<Member>={})=>
  ({plan_name,finish_xt:iso(duration),staff_min,status:'succeeded',matched:true,study_only:false,...overrides} as Member);
const activity=(overrides:Partial<Activity>={}):Activity=>({
  activity_code:'REPORT',binding:null,start_xt:iso(15),end_xt:iso(20),
  planned_start_xt:iso(15),planned_end_xt:iso(20),staff:3,staff_min:15,
  status:'completed',delay_cause:null,delay_event_id:null,...overrides,
});

describe('planning inputs',()=>{
  it('preserves exact integer staff minutes across units, including fractional hours',()=>{
    expect(parseEffort('1.25','hours')).toBe(75);
    expect(parseEffort('1.7500','hours')).toBe(105);
    expect(parseEffort('60','minutes')).toBe(60);
    for(const value of ['0','-1','0.01','1e5','Infinity','NaN','5.001','0.333333','999999999999999999'])
      expect(parseEffort(value,'hours')).toBeNull();
    expect(parseEffort('0.5','minutes')).toBeNull();
  });
  it('shows unknown, duplicated, missing, repeated and cyclic predecessors at affected rows',()=>{
    const invalid=planErrors([step('INSPECT',['REPORT']),step('EQUIP',['NO','NO']),step('REPORT',['INSPECT'])],templates);
    expect(invalid[0]?.join()).toContain('Dependency cycle');
    expect(invalid[1]?.join()).toContain('Missing predecessor NO');
    expect(invalid[1]?.join()).toContain('repeated');
    expect(invalid[2]?.join()).toContain('Required predecessor EQUIP');
    expect(planErrors([step('X'),step('X')],templates)[1]?.join()).toContain('only once');
  });
  it('accepts the acyclic package modes and rejects duration and staff mismatches',()=>{
    expect(planErrors([step('INSPECT'),step('EQUIP'),step('REPORT',['INSPECT','EQUIP'])],templates)).toEqual([[],[],[]]);
    expect(planErrors([{...step('INSPECT'),staff:0}],templates)[0]?.length).toBeGreaterThan(0);
  });
});
describe('comparable decision evidence',()=>{
  it('keeps unlike, failed and incomplete runs out of the headline and primary choice',()=>{
    const fast=member('Fast',20,120),lean=member('Lean',25,75),current=member('Current plan',45,75);
    const others=[member('Other',10,110,{matched:false}),member('Failed',11,121,{status:'failed'}),
      member('Partial',0,10,{finish_xt:null})];
    expect(tradeoff([current,lean,...others,fast])).toBe('Fast saves 5 minutes for 45 extra staff-minutes compared with Lean.');
    expect(others.map(eligiblePrimary)).toEqual([false,false,false]);
    expect(others.map(eligibleEvidence)).toEqual([false,false,true]);
    expect(eligiblePrimary(fast)).toBe(true);
    expect(tradeoff(others)).toBe('');
  });
  it('uses signed differences and never implies zero for missing observations',()=>{
    expect(timeChange(4)).toBe('4 min later');
    expect(timeChange(-5)).toBe('5 min earlier');
    expect(timeChange(null)).toBe('No comparable finish');
    expect(effortChange(null)).toBe('No comparable effort');
    expect(minutesRemaining(6)).toBe('6 min remaining');
    expect(minutesRemaining(null)).toBe('No outcome observed');
    expect(margin(iso(45),iso(30))).toBe('15 min late');
    expect(margin(iso(20),iso(30))).toBe('10 min early');
  });
});
describe('immutable playback',()=>{
  it('samples both projections at the exact same instant and holds the final pose',()=>{
    const fast=activity(),lean=activity({end_xt:iso(25),start_xt:iso(20)});
    expect(project(fast,at(19),at(60)).state).toBe('In progress');
    expect(project(fast,at(20),at(60))).toMatchObject({state:'Complete',percent:100});
    expect(project(lean,at(20),at(60))).toMatchObject({state:'In progress',remaining:5});
    expect(project(fast,at(70),at(60))).toMatchObject({state:'Complete',percent:100});
  });
  it('distinguishes waiting, delay, missing starts and unfinished intervals',()=>{
    const wait=activity({status:'not_started',start_xt:null,end_xt:null,delay_cause:'Missing access'});
    expect(project(wait,at(14),at(60)).state).toBe('Waiting');
    expect(project(wait,at(15),at(60)).state).toBe('Delayed');
    expect(project(wait,at(60),at(60))).toMatchObject({state:'Never started',percent:0,finished:false});
    const partial=activity({status:'incomplete',end_xt:iso(60)});
    expect(project(partial,at(60),at(60))).toMatchObject({state:'Incomplete at horizon',finished:false});
  });
  it('keeps all option boundaries in one comparison window',()=>{
    const runs=[20,25].map((m,i)=>({id:String(i),baseline_xt:iso(0),horizon_xt:iso(60+i),deadline_xt:iso(30),
      completion_xt:iso(m),activities:[activity({end_xt:iso(m)})]} as Run));
    const {clock,start}=replayClock(runs);
    expect(start).toBe(origin);
    expect(clock.duration).toBe(61);
    clock.seek(20);clock.speed(4);clock.step(1);
    expect(clock.position).toBe(25);
  });
  it('steps by receipt and does not repeat ties or create a future event',()=>{
    const events=[at(0),at(10),at(10),at(15)];
    expect(adjacent(events,at(0),1)).toBe(at(10));
    expect(adjacent(events,at(10),-1)).toBe(at(0));
    expect(adjacent(events,at(15),1)).toBeUndefined();
  });
  it('collects all cursor pages without issuing unbounded retries',()=>{
    let calls=0;
    const api={get:()=>of({items:[++calls],next_cursor:calls===1?'next':null})} as unknown as ScopedApi;
    const rows:number[][]=[];
    collect<number>(api,'/runs').subscribe(data=>rows.push(data));
    expect(rows).toEqual([[1,2]]);
    calls=0;
    const bad={get:()=>of({items:[++calls],next_cursor:'next'})} as unknown as ScopedApi;
    let failed=false;
    collect<number>(bad,'/runs').subscribe({error:()=>failed=true});
    expect(failed).toBe(true);expect(calls).toBe(2);
  });
});
