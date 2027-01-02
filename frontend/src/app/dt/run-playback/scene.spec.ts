import { describe, expect, it } from 'vitest';
import { battles, pose } from '../encounters/battles';
import type { Site } from '../exercise-scene/locations';
import type { Activity, Run } from '../runs/service';
import { activityStats, project, projectedEvents, replayClock, rowsAt } from './projection';
import { activityScene, defaultScene, followActivity, groupSize, laneOrder, mapMarkers, mapPaths, mapPoint, replayTags, sceneMotion, siteMarkers } from './scene';
import { stationLayout } from './station-layout';

const start=Date.parse('2026-12-25T09:30:00Z');
const minute=(m:number)=>start+60_000*m;
const iso=(m:number)=>new Date(minute(m)).toISOString();
const task=(code:string,changes:Partial<Activity>={}):Activity=>({
  activity_code:code,status:'completed',planned_start_xt:iso(0),planned_end_xt:iso(20),
  start_xt:iso(0),end_xt:iso(20),delay_cause:null,staff:3,staff_min:60,binding:null,...changes,
} as Activity);
const sample=(activity:Activity,t:number)=>project(activity,minute(t),minute(60),start);

describe('saved scene motion',()=>{
  it('keeps work areas fixed and reserves map paths for explicit travel in every environment',()=>{
    const tasks=[task('SAIL',{activity_name:'Verify delivery receipts'}),
      task('ACTION-2',{activity_name:'Inspect safety kits'}),task('UNKNOWN'),
      task('ACTION-4',{activity_name:'Drive the truck to the depot'})];
    for(const b of battles){
      const sim=activityScene(b,tasks),paths=mapPaths(sim);
      expect(sim.pads.map(p=>p?.kind)).toEqual(['review','inspect','progress',undefined]);
      expect(paths.slice(0,3)).toEqual(['','','']);
      expect(paths[3]).toBeTruthy();
      for(const unit of sim.units.slice(0,3)){
        expect(mapPoint(sim,unit,0)).toEqual(mapPoint(sim,unit,b.seconds));
      }
    }
  });
  it('keeps co-located baseline positions fixed, with separate labels and progress',()=>{
    const sites=Array.from({length:5},(_,i)=>({index:i+1,key:String(i),x:10,y:20,tone:'working',progress:i/5} as Site));
    const markers=siteMarkers(sites,'2');
    expect(markers).toHaveLength(5);
    expect(markers[0]).toMatchObject({selected:true,id:2,x:160,y:78,cx:160,cy:78,progress:.4});
    expect(markers.every(m=>m.x===160 && m.y===78)).toBe(true);
    expect(new Set(markers.map(m=>m.cx+'-'+m.cy)).size).toBe(5);
    expect(siteMarkers([],null)).toEqual([]);
  });
  it('keeps the entire dense roster on the map and reveals the selected vehicle without hiding stations',()=>{
    const sites=Array.from({length:60},(_,i)=>({index:i+1,key:String(i),label:'Item '+i,
      x:i<6?i*60:10+i%6,y:i<6?i*25:10+Math.floor(i/6),tone:'unknown'} as Site));
    const markers=siteMarkers(sites,'55'),labels=markers.filter(m=>!m.compact);
    expect(markers).toHaveLength(sites.length);
    expect(labels.map(m=>m.id)).toEqual([55,0,1,2,3,4,5]);
    expect(labels[0]).toMatchObject({selected:true,label:'Item 55'});
    expect(markers.filter(m=>m.compact).every(m=>m.x===m.cx && m.y===m.cy)).toBe(true);
    expect(labels.every(m=>labels.every(n=>n===m || Math.hypot(n.cx-m.cx,n.cy-m.cy)>=21))).toBe(true);
    expect(siteMarkers(sites,null).filter(m=>!m.compact)).toHaveLength(6);
  });
  it('projects every map point from the same model clock across all environments and keeps badges apart',()=>{
    const tasks=Array.from({length:groupSize},(_,i)=>task('A'+i,{start_xt:iso(i)}));
    for(const b of battles){
      const sim=activityScene(b,tasks);
      expect(mapPaths(sim)).toHaveLength(tasks.length);
      for(const t of [0,7,10.25,20,7]){
        const rows=tasks.map(a=>sample(a,t)),pins=mapMarkers(sim,rows,2);
        expect(pins).toHaveLength(tasks.length);
        for(const p of pins){
          expect(p).toMatchObject(mapPoint(sim,sim.units[p.id]!,sceneMotion(b,rows)[p.id]!.time));
          expect(pins.every(q=>p===q || Math.hypot(p.cx-q.cx,p.cy-q.cy)>=21)).toBe(true);
          expect(p.done).toBe(t===20);
        }
      }
    }
  });
  it('fits separated work pads into wide and narrow stage layouts',()=>{
    for(const aspect of [.55,1.5,3.4]){
      const pads=stationLayout(18,aspect);
      expect(pads).toHaveLength(18);
      for(const a of pads)expect(pads.every(b=>a===b || Math.abs(a.x-b.x)>4.6 || Math.abs(a.z-b.z)>8)).toBe(true);
    }
    const columns=(aspect:number)=>new Set(stationLayout(12,aspect).map(p=>p.x)).size;
    expect(columns(3.4)).toBeGreaterThan(columns(.55));
  });
  it('shares prepared event times, partial intervals and reversible staffing counts with the log',()=>{
    const run={id:'plan',baseline_xt:iso(0),horizon_xt:iso(30),deadline_xt:iso(24),completion_xt:null,
      conditions:{injection_id:'event',injection_xt:iso(3)},activities:[
        task('FIRST'),task('SECOND',{planned_start_xt:iso(5),start_xt:iso(10),delay_cause:'Wait',staff:2,
          status:'incomplete',end_xt:iso(30),planned_end_xt:iso(35)}),
      ]} as unknown as Run;
    const log=projectedEvents(run);
    const {clock}=replayClock([run]);
    expect(clock.events).toEqual([0,3,5,10,20,24,30]);
    expect(log.map(e=>e.text)).toEqual(['Projection starts','Started','Prepared event','Delayed · Wait',
      'Started','Completed','Objective deadline','Projection horizon']);
    const stats=(at:number)=>activityStats(rowsAt(run,minute(at)));
    expect(stats(6)).toMatchObject({assigned:3,working:1,delayed:1,complete:0});
    expect(stats(12)).toMatchObject({assigned:5,working:2,delayed:0});
    expect(stats(30)).toMatchObject({assigned:0,working:0,complete:1,total:2});
    expect(stats(6)).toMatchObject({assigned:3,working:1,delayed:1,complete:0});
  });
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
  it('leaves vertically clipped models in the blueprint when their centres are off screen',()=>{
    const rows=['A','B','C'].map(code=>sample(task(code),10));
    const boxes=[-10,40,94].map((top,id)=>({id,x:50,y:top,bounds:{left:45,right:55,top,bottom:top+16}}));
    expect(replayTags(boxes,rows,0,480,300).map(t=>t.id)).toEqual([1]);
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
