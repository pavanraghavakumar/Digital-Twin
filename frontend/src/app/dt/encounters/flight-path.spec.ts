import { describe, expect, it } from 'vitest';
import { airborne, airImpact, battles, extendedBattle, pose, simulate, snapshot, terrain, water, type Pose } from './battles';

const air=battles.filter(b=>b.domain==='Air');

describe('air library animation',()=>{
  it('lands lost aircraft on the correct surface without scoring a second hit or changing a rewind',()=>{
    const surfaces=new Set<string>();
    for(const b of battles){
      const sim=simulate(b,1,[0,1,2,0]);
      const score=snapshot(sim,b.seconds);
      for(const u of sim.units){
        const hit=airImpact(sim,u);
        if(!airborne(u.kind)||!Number.isFinite(u.lost)){
          expect(hit).toBeUndefined();
          continue;
        }
        if(!hit)throw Error('No descent for '+b.name+' unit '+u.id);
        surfaces.add(hit.water?'water':'land');
        expect(hit.at).toBeGreaterThan(u.lost);
        expect(hit.at).toBeLessThan(b.seconds);
        expect(hit.start).toEqual(pose(sim,u,u.lost));
        const midway=(u.lost+hit.at)/2,frame=pose(sim,u,midway);
        expect(frame.y).toBeLessThan(hit.start.y);
        expect(frame.y).toBeGreaterThan(hit.y);
        const end=pose(sim,u,hit.at);
        expect(end.x).toBeCloseTo(hit.x);
        expect(end.z).toBeCloseTo(hit.z);
        expect(end.y).toBeCloseTo(hit.water?water(end.x,end.z,hit.at,b.id==='storm'):terrain(b,end.x,end.z));
        expect(pose(sim,u,midway)).toEqual(frame);
      }
      expect(snapshot(sim,b.seconds)).toEqual(score);
    }
    expect(surfaces.size).toBe(2);
  });

  it.each(air)('$name keeps the nose tangent to the climb and turn across both laps and seeks',battle=>{
    const sim=simulate(extendedBattle(battle),3,[0,1,2,0]);
    for(const u of sim.units){
      if(!['fighter','interceptor','bomber'].includes(u.kind))continue;
      u.lost=Infinity;
      const first=pose(sim,u,.5);
      let alignment=1;
      for(let t=.5;t<sim.battle.seconds;t+=.5){
        const a=pose(sim,u,t-.001),p=pose(sim,u,t),b=pose(sim,u,t+.001);
        const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
        const forward=(dx*Math.cos(p.yaw)-dz*Math.sin(p.yaw))*Math.cos(p.pitch)+dy*Math.sin(p.pitch);
        alignment=Math.min(alignment,forward/Math.hypot(dx,dy,dz));
      }
      expect(alignment).toBeGreaterThan(.99999);
      expect(pose(sim,u,.5)).toEqual(first);
    }
  });

  it('retains the characteristic motion of each setting',()=>{
    function trace(id:string,side='Blue'){
      const sim=simulate(extendedBattle(air.find(b=>b.id===id)!),3,[0,1,2,0]);
      const plane=sim.units.find(u=>u.side===side&&u.kind==='fighter')!;
      plane.lost=Infinity;
      return Array.from({length:sim.battle.seconds*4},(_,i)=>pose(sim,plane,i/4));
    }
    function span(path:Pose[],axis:keyof Pose){
      const values=path.map(p=>p[axis]);
      return Math.max(...values)-Math.min(...values);
    }
    const canyon=trace('canyon'),escort=trace('escort');
    expect(span(canyon,'bank')).toBeGreaterThan(.7);
    expect(span(escort,'bank')).toBeLessThan(.2);
    // The two diagonal tracks slope in opposite directions.
    for(const side of ['Blue','Red']){
      const path=trace('sunset',side);
      const tilt=path.reduce((sum,p)=>sum+p.x*p.z,0)/path.length;
      expect(tilt*(side==='Blue'?1:-1)).toBeGreaterThan(150);
    }
    const glacier=trace('glacier');
    expect(glacier.filter((p,i)=>i&&p.pitch>0&&glacier[i-1]!.pitch<=0).length).toBeGreaterThan(8);
    expect(span(trace('runway'),'z')).toBeLessThan(35);
    const moon=trace('moon');
    const peaks=moon.filter((p,i)=>i&&i+1<moon.length&&moon[i-1]!.x<p.x&&moon[i+1]!.x<=p.x);
    expect(span(peaks,'x')).toBeGreaterThan(6);
    const coast=trace('coast');
    expect(span(coast,'z')).toBeGreaterThan(span(coast,'x')+10);
    const crossing=trace('breakaway').filter(p=>Math.abs(p.x+6)<2&&Math.abs(p.z)<4);
    expect(span(crossing,'y')).toBeGreaterThan(6);
  });
});
