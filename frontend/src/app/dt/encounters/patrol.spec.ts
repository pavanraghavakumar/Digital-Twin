import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { airborne, battles, extendedBattle, pose, simulate, type Simulation } from './battles';
import { craft } from './models';
import { animateWalker, coverLayout, coverMesh, patrolPose, patrolSize } from './patrol';

const orchard=battles.find(b=>b.id==='orchard')!;
const trial=simulate(orchard,1,[0,1,2,0]);

describe('Foot patrol animation',()=>{
  it('bends the knees independently, plants feet and returns to the same pose after seeking',()=>{
    const actor=trial.units[0]!,size=patrolSize(trial,actor);
    expect(size).toBe(5);
    const {group,walkers}=craft(actor,size);
    const bounds=new Box3();
    let triangles=0;
    group.traverse(n=>{if(n instanceof Mesh)triangles+=n.geometry.getAttribute('position').count/3;});
    expect(triangles).toBeLessThanOrEqual(11000);
    let deepest=0;
    const frame=(t:number)=>{
      const {pace}=pose(trial,actor,t);
      walkers.forEach((w,i)=>{
        const state=patrolPose(trial,actor,t,pace,i,false);
        deepest=Math.max(state.bend,deepest);animateWalker(w,state);
      });
      group.updateMatrixWorld();
      bounds.expandByObject(group,true);
      return walkers.map(w=>w.chest.matrixWorld.toArray());
    };
    const before=frame(9);
    for(let i=0;i<90;i++){
      frame(i*.25);
      for(const w of walkers)for(const boot of w.boots){
        const floor=new Box3().setFromObject(boot,true).min.y;
        if(Math.abs(floor)>.012)throw new Error('Foot left the ground at '+i*.25);
      }
    }
    expect(frame(9)).toEqual(before);
    expect(deepest).toBeGreaterThan(1.1);
    expect(bounds.min.x).toBeGreaterThan(-2.2);
    expect(bounds.max.x).toBeLessThan(.6);
    expect(bounds.max.y).toBeLessThan(1.9);
    expect(Math.max(-bounds.min.z,bounds.max.z)).toBeLessThan(2);
    expect(new Set(walkers.map(w=>w.chest.rotation.z)).size).toBeGreaterThan(1);
    const shot=trial.events.find(e=>e.source===actor.id)!;
    expect(patrolPose(trial,actor,shot.at,0,0,false).present).toBe(1);
    expect(patrolPose(trial,actor,7,1,1,true).stride).toBe(0);
  });
  it('keeps cover in the same place through order changes and clear of the travelled lanes',()=>{
    for(const b of battles.filter(b=>b.domain==='Land')){
      for(const run of [1,3,11])for(const game of [b,extendedBattle(b)]){
        const sim=simulate(game,run,[0,1,0,2]);
        const layout=coverLayout(sim);
        expect(layout).toEqual(coverLayout(simulate(game,run,[1,2,2,0])));
        for(const u of sim.units){
          if(airborne(u.kind))continue;
          for(let i=0;i<=160;i++){
            const p=pose(sim,u,game.seconds*i/160);
            for(const wall of layout){
              if(Math.abs(wall.x-p.x)>9)continue;
              // Local width includes the boots, pack, and turning body.
              const margin=u.kind==='patrol'?1.72+2.2*Math.abs(Math.sin(p.yaw)):1.9+6.2*Math.abs(Math.sin(p.yaw));
              if(Math.abs(p.z-wall.z)<margin+.35)throw new Error([b.id,u.name,run,i].join(' '));
            }
          }
        }
      }
    }
  });
  it('varies scenery, with no walls or extra people in a saved projection',()=>{
    const layout=coverLayout(trial);
    expect(layout.some(w=>w.concrete)&&layout.some(w=>!w.concrete)).toBe(true);
    const snow=coverMesh(layout,true,()=>0);
    expect(snow.geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
    snow.geometry.dispose();snow.material.dispose();
    const saved:Simulation={...trial,units:trial.units.filter(u=>u.side==='Blue'),events:[],phases:[]};
    expect(coverLayout(saved)).toHaveLength(0);
    expect(patrolSize(saved,saved.units[0]!)).toBe(3);
  });
});
