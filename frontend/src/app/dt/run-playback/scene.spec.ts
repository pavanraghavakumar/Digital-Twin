import { describe, expect, it } from 'vitest';
import { battles, pose } from '../encounters/battles';
import type { Activity } from '../runs/service';
import { project } from './projection';
import { activityScene, defaultScene, followActivity, groupSize, laneOrder, replayTags, sceneMotion } from './scene';

const start=Date.parse('2026-12-25T09:30:00Z');
const minute=(m:number)=>start+60_000*m;
const iso=(m:number)=>new Date(minute(m)).toISOString();
const task=(code:string,changes:Partial<Activity>={}):Activity=>({
  activity_code:code,status:'completed',planned_start_xt:iso(0),planned_end_xt:iso(20),
  start_xt:iso(0),end_xt:iso(20),delay_cause:null,staff:3,staff_min:60,binding:null,...changes,
} as Activity);
const sample=(activity:Activity,t:number)=>project(activity,minute(t),minute(60),start);

describe('saved scene motion',()=>{
  it('moves a name below the hull if it would cover another hull, or defers to the legend',()=>{
    const rows=['EQUIP','INSPECT','REPORT'].map(code=>sample(task(code),10));
    const hull=(id:number,top:number)=>({id,x:50,y:top,bounds:{left:40,right:60,top,bottom:top+10}});
    const pair=[hull(0,30),hull(1,44)];
    const shown=replayTags(pair,rows,1,480,300);
    expect(shown.map(({id,y,below})=>({id,y,below}))).toEqual([
      {id:1,y:191,below:true},{id:0,y:83,below:false},
    ]);
    expect(replayTags([...pair,hull(2,58)],rows,1,480,300).map(t=>t.id)).toEqual([0,2]);
  });
  it('keeps projected labels in bounds, prioritizes focus and preserves the displayed frame',()=>{
    const rows=['EQUIP','INSPECT','REPORT'].map(code=>sample(task(code),10));
    const tags=[{id:0,x:40,y:40},{id:1,x:50,y:45},{id:2,x:80,y:80}];
    const shown=replayTags(tags,rows,1,420,240);
    expect(shown.map(t=>t.id)).toEqual([1,2]);
    expect(shown[0]).toMatchObject({x:210,y:108,row:{percent:50}});
    expect(shown.every(t=>t.x-t.width/2>=4 && t.x+t.width/2<=416)).toBe(true);
    expect(replayTags([...tags,{id:9,x:40,y:40}],rows,0,0,0)).toEqual([]);
    expect(replayTags([{id:0,x:1,y:55},{id:1,x:50,y:1},{id:9,x:10,y:60}],rows,0,320,240)).toEqual([]);
    expect(replayTags(tags,rows,0,420,240)[0]?.id).toBe(0);
    expect(rows[1]?.percent).toBe(50);
  });
  it('follows the active model and holds the last finish through gaps and the end of a replay',()=>{
    const tasks=[task('B',{start_xt:iso(25),end_xt:iso(35)}),task('A')];
    const focus=(at:number)=>followActivity(tasks.map(a=>sample(a,at)));
    expect([10,22,29,60,22].map(focus)).toEqual([1,1,0,0,1]);
  });
  it('keeps whole percentages accurate while models move through the last fraction of an interval',()=>{
    const task100=task('TRACK',{end_xt:iso(100)});
    const at=(minuteOffset:number)=>project(task100,minute(minuteOffset),minute(120),start);
    expect(at(29).percent).toBe(29);
    expect(at(99.5)).toMatchObject({percent:99,progress:.995,finished:false});
    expect(at(100)).toMatchObject({percent:100,progress:1,finished:true});
  });
  it('never shows a finished pose when a delayed activity outlasts its planned duration',()=>{
    const b=battles[0]!;
    for(const end_xt of [null,iso(15)]){
      const work=task('EXTENDED',{status:'incomplete',delay_cause:'Additional time',planned_end_xt:iso(10),end_xt});
      const at=(time:number)=>project(work,minute(time),minute(15),start);
      expect(at(15)).toMatchObject({state:'Incomplete at horizon',finished:false,percent:99,progress:.99});
      expect(sceneMotion(b,[at(15)])[0]).toEqual({time:b.seconds*.99,moving:false});
      expect(sceneMotion(b,[at(12)])[0]).toEqual({time:b.seconds*.99,moving:false});
      expect(at(9).progress).toBe(.9);
      expect(at(16)).toEqual(at(15));
    }
  });
  it('opens the source environment and keeps the same lanes when a plan reorders activity times',()=>{
    expect(defaultScene('cloud-field').domain).toBe('Air');
    expect(defaultScene('blue-quay').domain).toBe('Sea');
    expect(defaultScene('yard-scene').domain).toBe('Land');
    const tasks=[task('INSPECT'),task('EQUIP'),task('REPORT')];
    const lanes=(a:Activity[])=>laneOrder(a).map(i=>a[i]!.activity_code);
    expect(lanes(tasks)).toEqual(lanes([...tasks].reverse()));
  });
  it('uses independent saved intervals on all land, sea and air stages without creating game events',()=>{
    const tasks=[task('INSPECT'),task('EQUIP',{start_xt:iso(10),end_xt:iso(30)}),
      task('REPORT',{status:'not_started',delay_cause:'Missing evidence',start_xt:null,end_xt:null})];
    const before=JSON.stringify(tasks);
    expect(battles).toHaveLength(24);
    for(const b of battles){
      const scene=activityScene(b,tasks);
      expect(scene.events).toEqual([]);
      expect(scene.phases).toEqual([]);
      expect(scene.units.map(u=>u.name)).toEqual(['INSPECT','EQUIP','REPORT']);
      const frame=sceneMotion(b,tasks.map(a=>sample(a,20)));
      expect(frame).toEqual([{time:b.seconds,moving:false},{time:b.seconds/2,moving:true},{time:0,moving:false}]);
      for(const [i,unit] of scene.units.entries()){
        const position=pose(scene,unit,frame[i]!.time);
        expect(Object.values(position).every(Number.isFinite)).toBe(true);
        if(i===2)expect(position).toEqual(pose(scene,unit,0));
        else expect(position).not.toEqual(pose(scene,unit,0));
      }
    }
    expect(JSON.stringify(tasks)).toBe(before);
  });
  it('keeps a delayed model at the start, seeks reversibly and holds each final pose',()=>{
    const b=battles[0]!,delayed=task('LATE',{start_xt:iso(5),end_xt:iso(25),delay_cause:'Wait'});
    const state=(t:number)=>sceneMotion(b,[sample(delayed,t)])[0]!;
    expect(state(4)).toEqual({time:0,moving:false});
    expect(state(15)).toEqual({time:b.seconds/2,moving:true});
    expect(state(25)).toEqual(state(65));
    expect(state(15)).toEqual({time:b.seconds/2,moving:true});
    const partial=task('PARTIAL',{status:'incomplete',start_xt:iso(50),end_xt:iso(60),planned_start_xt:iso(50),planned_end_xt:iso(70)});
    expect(sceneMotion(b,[sample(partial,75)])[0]).toEqual({time:b.seconds/2,moving:false});
  });
  it('supports concurrent tasks without relying on a location binding or the number of models in a preset',()=>{
    const tasks=Array.from({length:groupSize},(_,i)=>task('TASK-'+i));
    for(const b of battles){
      const actors=activityScene(b,tasks).units;
      expect(actors).toHaveLength(groupSize);
      expect(new Set(actors.map(u=>u.lane)).size).toBe(groupSize);
      expect(actors.every(u=>b.blue.includes(u.kind))).toBe(true);
    }
  });
});
