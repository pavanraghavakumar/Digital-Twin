import {describe,expect,it} from 'vitest';
import {Vector3} from 'three';
import {duration,exchange,opening,position,units,volley} from './scenario';
import {forestCamera,tankMotion,valleyCamera} from './valley-motion';
import {impactCloud} from '../encounters/impact-cloud';

describe('Valley camera and vehicle animation',()=>{
  const clash=exchange(opening,'press');
  it('staggered starts and reversing tracks preserve the end of each turn',()=>{
    expect(tankMotion(0,.12,clash,false).distance).toBeGreaterThan(0);
    expect(tankMotion(2,.12,clash,false).distance).toBe(0);
    expect(tankMotion(0,5,clash,false).velocity).toBeLessThan(0);
    expect(tankMotion(0,5,clash,false).east).toBe(tankMotion(0,4,clash,false).x);
    for(const [i] of units.entries()){
      expect(tankMotion(i,duration,clash,false)).toMatchObject({...position(i,0),pace:0,pitch:0,recoil:0});
    }
  });

  it('animates just the firing barrel, with no kick or dust in reduced motion',()=>{
    for(const red of [false,true]){
      const shot=volley(clash,red),time=shot.start+.1;
      const sample=()=>units.map((_,i)=>tankMotion(i,time,clash,false));
      const baseline=sample();
      expect(baseline.filter(u=>u.recoil>0)).toEqual([baseline[shot.index]]);
      expect(baseline[shot.index]!.aim).toBeCloseTo(shot.angle);
      expect(tankMotion(shot.index,time,clash,true)).toMatchObject({recoil:0,pace:0,pitch:0});
      tankMotion(shot.index,duration,clash,false);
      expect(sample()).toEqual(baseline);
    }
    const quiet=exchange({...opening,red:0},'rest');
    expect(units.every((_,i)=>tankMotion(i,1.55,quiet,false).recoil===0)).toBe(true);
  });

  it('holds one screen direction while cutting between shots and after seeking',()=>{
    const flat=()=>0;
    for(const lane of [0,1,2]){
      const turn=exchange({...opening,turn:lane},'press');
      const shot=(t:number)=>valleyCamera(turn,t,1.8,flat);
      const initial=shot(1.4);
      expect(initial.target.x).toBeLessThan(0);
      expect(shot(2.2).target.x).toBeGreaterThan(0);
      expect(shot(4.06).target.x).toBeLessThan(0);
      for(let tick=0;tick<=60;tick++){
        const {eye,target}=shot(tick/10);
        expect(eye.distanceTo(target)).toBeGreaterThan(7.5);
        expect(eye.distanceTo(target)).toBeLessThan(19);
        expect(Math.sign(eye.z-target.z)).toBe(Math.sign(initial.eye.z-initial.target.z));
      }
      expect(shot(1.4)).toEqual(initial);
    }
  });

  it('keeps the high pass continuous across successive turns and visible on a narrow stage',()=>{
    const next=exchange(clash.after,'hold');
    const end=forestCamera(clash,duration,1.5);
    expect(end).toEqual(forestCamera(next,0,1.5));
    expect(end.eye.x).toBeGreaterThan(forestCamera(clash,0,1.5).eye.x);
    expect(forestCamera(clash,duration,.85).eye.y).toBeGreaterThan(end.eye.y);
  });
  it('replays the same dust and impact without leaving particles on a paused or idle field',()=>{
    const cloud=impactCloud(true),origin=new Vector3();
    const frame=()=>{
      cloud.begin();
      cloud.treads(origin,0,-.85,.3,1,false);
      cloud.hit(origin,.25,5,.83,'fire');
      cloud.finish();
      return cloud.mesh.instanceMatrix.array.slice(0,cloud.mesh.count*16);
    };
    const initial=frame();
    expect(initial.length).toBeGreaterThan(0);
    cloud.begin();
    cloud.treads(origin,0,0,1.3,1,false);
    cloud.hit(origin,2.4,5,.83,'fire');
    cloud.finish();
    expect(cloud.mesh.visible).toBe(false);
    expect(frame()).toEqual(initial);
    cloud.mesh.geometry.dispose();
    cloud.mesh.material.dispose();
    cloud.dispose();
  });
});
