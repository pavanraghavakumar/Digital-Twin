import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { airborne, battles, mountPose, pose, simulate, snapshot, trajectory } from './battles';
import { craft } from './models';
import { picture } from './picture';

describe('fictional battle movement',()=>{
  it('advances then holds ground vehicles and ships on their own side even if everyone survives',()=>{
    for(const b of battles)for(const run of [1,4,9]){
      const sim=simulate(b,run,[0,1,2,0]);
      const all={...sim,units:sim.units.map(u=>({...u,lost:Infinity}))};
      for(const u of all.units){
        if(airborne(u.kind))continue;
        const direction=u.side==='Blue'?-1:1;
        let previous=Infinity,paused=0,advancing=0;
        for(let i=0;i<=b.seconds*3;i++){
          const p=pose(all,u,i/3),distance=direction*p.x;
          if(distance<14||distance>previous+1e-8)throw new Error(b.id+' crossed or reversed '+u.name);
          if(p.pace===0)paused++;else advancing++;
          previous=distance;
        }
        expect(paused).toBeGreaterThan(advancing);
        expect(advancing).toBeGreaterThan(0);
        expect(pose(all,u,b.seconds).pace).toBe(0);
        for(const e of sim.events.filter(e=>e.source===u.id||e.target===u.id)){
          const before=pose(all,u,e.at-.25),after=pose(all,u,e.end+.5);
          if(before.pace||after.pace||before.x!==after.x||before.z!==after.z){
            throw new Error(b.id+' moved during an exchange '+u.name);
          }
        }
      }
    }
  });

  it('gives each helicopter its own turns and hover times independent of surface orders and exchanges',()=>{
    for(const battle of battles)for(const run of [1,4,9]){
      const sim=simulate(battle,run,[0,0,1,2]);
      const active={...sim,units:sim.units.map(u=>({...u,lost:Infinity}))};
      const noSurfaceClock={...active,events:[],phases:[]};
      const hovers=new Set<string>();
      const aircraft=active.units.filter(u=>u.kind==='helicopter');
      for(const heli of aircraft){
        const hover:number[]=[];
        let moving=0,whileHeld=0,near=Infinity,far=0,low=Infinity,high=0;
        const ground=active.units.filter(u=>!airborne(u.kind));
        for(let tick=0;tick<battle.seconds*5;tick++){
          const t=tick/5,p=pose(active,heli,t),independent=pose(noSurfaceClock,heli,t);
          if(p.x!==independent.x||p.y!==independent.y||p.z!==independent.z||p.yaw!==independent.yaw)
            throw new Error(battle.id+' followed the surface clock '+heli.name);
          const distance=(heli.side==='Blue'?-1:1)*p.x;
          near=Math.min(near,distance);far=Math.max(far,distance);
          low=Math.min(low,p.y);high=Math.max(high,p.y);
          if(!p.pace){hover.push(tick);continue;}
          const a=pose(active,heli,t-.001),c=pose(active,heli,t+.001);
          const dx=c.x-a.x,dz=c.z-a.z;
          if(p.pace>.05&&(dx*Math.cos(p.yaw)-dz*Math.sin(p.yaw))/Math.hypot(dx,dz)<.999)
            throw new Error(battle.id+' flew sideways '+heli.name);
          moving++;
          if(ground.every(u=>!pose(active,u,t).pace))whileHeld++;
        }
        expect(near).toBeGreaterThan(14);
        expect(far-near).toBeGreaterThan(20);
        expect(high-low).toBeGreaterThan(3);
        expect(hover.length).toBeGreaterThan(0);
        expect(moving).toBeGreaterThan(hover.length*5);
        expect(whileHeld).toBeGreaterThan(0);
        hovers.add(hover.join(','));
      }
      expect(hovers.size).toBe(aircraft.length);
    }
  });

  it('rotates eligible participants in air scenes without requiring vehicle motion',()=>{
    let airborneExchanges=0;
    for(const battle of battles)for(const run of [1,3,8]){
      const sim=simulate(battle,run,[0,1,2,0]);
      if(!sim.units.some(u=>airborne(u.kind)))continue;
      const turns=sim.units.map(()=>0);
      for(const e of sim.events){
        const actor=sim.units[e.source]!;
        const peers=sim.units.filter(u=>u.side===actor.side&&u.lost>e.at&&
          !['transport','carrier','bomber'].includes(u.kind));
        expect(peers).toContain(actor);
        expect(turns[actor.id]).toBe(Math.min(...peers.map(u=>turns[u.id]!)));
        turns[actor.id]=turns[actor.id]!+1;
        const surface=sim.units.filter(u=>!airborne(u.kind)&&u.lost>e.at);
        if(actor.kind==='helicopter'&&pose(sim,actor,e.at).pace>0&&surface.length&&
          surface.every(u=>!pose(sim,u,e.at).pace))airborneExchanges++;
      }
    }
    expect(airborneExchanges).toBeGreaterThan(0);
  });

  it('keeps hovering rotors clear of vehicles and ships in the overhead view',()=>{
    for(const battle of battles){
      const sim=simulate(battle,1,[0,1,2,0]);
      for(const heli of sim.units.filter(u=>u.kind==='helicopter')){
        const surface=sim.units.filter(u=>u.side===heli.side&&!airborne(u.kind));
        for(let t=0;t<=battle.seconds;t+=.5){
          const p=pose(sim,heli,t);
          for(const unit of surface){
            const q=pose(sim,unit,t);
            const clearance=5.6+(unit.kind==='carrier'?4:2);
            if(Math.abs(p.z-q.z)<clearance)throw new Error(battle.id+' obscured '+unit.name);
          }
        }
      }
    }
  });

  it('keeps each plane on a distinct continuous path with its nose aligned to travel',()=>{
    for(const b of battles){
      const sim=simulate(b,3,[0,0,1,2]);
      const planes=sim.units.filter(u=>airborne(u.kind)&&u.kind!=='helicopter');
      const routes=new Set<string>();
      for(const u of planes){
        const path=[];
        for(let t=.01;t<Math.min(b.seconds,u.lost)-.01;t+=.3){
          const a=pose(sim,u,t-.01),c=pose(sim,u,t+.01),p=pose(sim,u,t);
          const dx=c.x-a.x,dz=c.z-a.z,speed=Math.hypot(dx,dz);
          if(speed<.01||(dx*Math.cos(p.yaw)-dz*Math.sin(p.yaw))/speed<.9999){
            throw new Error(b.id+' stalled or slid sideways '+u.name);
          }
          path.push([p.x,p.y,p.z].map(n=>n.toFixed(1)));
        }
        routes.add(JSON.stringify(path));
      }
      expect(routes.size).toBe(planes.length);
    }
  });

  it('replays a stop and a turn identically after seeking past the impact',()=>{
    const sim=simulate(battles[0]!,1,[0,0,0,0]);
    for(const kind of ['tank','rover'] as const){
      const shot=sim.events.find(e=>sim.units[e.source]!.kind===kind)!;
      const u=sim.units[shot.source]!,t=shot.at;
      const p=pose(sim,u,t);
      const state=picture(sim,t,snapshot(sim,t).hp);
      expect(state.units[u.id]!.movement).toBe('Holding');
      const model=craft(u);
      const mount=model.mount!;
      const pos=model.hull.geometry.getAttribute('position');
      const rest=pos.array.slice();
      const {angle}=mountPose(sim,u,t);
      mount(angle,0);
      const tip=kind==='tank'?6.186:4.9;
      model.group.position.set(p.x,p.y,p.z);
      model.group.rotation.set(p.bank,p.yaw,p.pitch,'YZX');
      const muzzle=model.group.localToWorld(new Vector3(tip*Math.cos(angle),2.16,-tip*Math.sin(angle)));
      const start=trajectory(sim,shot,0);
      expect(muzzle.distanceTo(new Vector3(start.x,start.y,start.z))).toBeLessThan(.00001);
      const during=mountPose(sim,u,t+.08);
      expect(during.recoil).toBeGreaterThan(0);
      mount(during.angle,during.recoil);
      expect(pos.array.some((n,i)=>n!==rest[i])).toBe(true);
      model.group.rotation.set(0,0,0);model.group.position.set(0,0,0);
      for(const turn of [-.27,.27]){
        mount(turn,0);
        const box=new Box3().setFromObject(model.group,true);
        expect(Math.max(box.max.z,-box.min.z)).toBeLessThanOrEqual(kind==='tank'?1.9:1.55);
      }
      mount(0,0);
      expect(pos.array.every((n,i)=>n===rest[i])).toBe(true);
      expect(picture(sim,t,snapshot(sim,t).hp)).toEqual(state);
      model.hull.geometry.dispose();
      model.hull.material.dispose();
    }
  });
});
