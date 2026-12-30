import { Euler, Matrix3, Matrix4, Vector3 } from 'three';
import { OBB } from 'three/examples/jsm/math/OBB.js';
import { describe, expect, it } from 'vitest';
import { airImpact, airborne, battles, extendedBattle, naval, pose, simulate, town, type Kind, type Simulation } from './battles';

// The measured model envelopes include wheels, barrels, mast tips, flight
// decks and the swept rotor. Rotate each full box as the viewer does.
const bounds:Record<Kind,[number,number,number,number,number]>={
  patrol:[2.75,.61,2,.02,1.9],tank:[3.7,6.2,1.9,0,4.4],rover:[2.6,3.9,1.55,0,3.5],
  transport:[3.3,3.5,1.85,0,3.1],helicopter:[5.6,5.6,5.6,1.12,2.1],
  fighter:[5,5.4,3.7,.6,2.2],interceptor:[4.3,4.7,2.7,.53,1.9],bomber:[6.8,7.6,7.5,1.1,3],
  cutter:[4.5,4.5,.9,.56,2.8],frigate:[7.7,7.7,1.6,1,4.9],carrier:[15,13.4,4,1.7,8.4],
};

function verify(sim:Simulation,clock:(id:number)=>number){
  const boxes:OBB[]=[];
  for(const u of sim.units){
    const t=clock(u.id),age=t-u.lost;
    if(age>=0 && (u.kind==='patrol'||(airborne(u.kind)&&t>=(airImpact(sim,u)?.at??Infinity))||(naval(u.kind)&&age>13)))continue;
    const p=pose(sim,u,t);
    const [rear,front,width,bottom,top]=bounds[u.kind];
    const rotation=new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromEuler(new Euler(p.bank,p.yaw,p.pitch,'YZX')));
    const centre=new Vector3((front-rear)/2,(top-bottom)/2,0).applyMatrix3(rotation).add(new Vector3(p.x,p.y,p.z));
    const box=new OBB(centre,new Vector3((front+rear)/2,(top+bottom)/2,width),rotation);
    if(!Object.values(p).every(Number.isFinite))throw new Error('Non-finite position for '+u.name);
    if(town(sim.battle)&&!airborne(u.kind)&&Math.abs(p.z-16*Math.round(p.z/16))+width>=5.2)
      throw new Error('Outside the street for '+u.name);
    for(const [j,other] of boxes.entries())if(other&&box.intersectsOBB(other)){
      throw new Error([sim.battle.id,sim.run,t,u.name,u.kind,sim.units[j]!.name,sim.units[j]!.kind].join(' '));
    }
    boxes[u.id]=box;
  }
}

describe('3D staging and clearances',()=>{
  it('checks every distinct training scene',()=>{
    expect(battles).toHaveLength(24);
    expect(new Set(battles.map(b=>b.id)).size).toBe(24);
  });
  // Keep all three seeds, both casualty states and every frame. Give each
  // environment its own result so a failed clearance identifies the scene.
  it.each([...battles,...battles.map(extendedBattle)])('$id extended=$extended separates complete model envelopes, including disabled vehicles and independently turning aircraft',battle=>{
    for(const run of [1,3,11]){
      const sim=simulate(battle,run,[0,1,2,0]);
      const active={...sim,units:sim.units.map(u=>({...u,lost:Infinity}))};
      const frames=battle.extended?360:180;
      for(let tick=0;tick<=frames;tick++){
        const time=battle.seconds*tick/frames;
        verify(sim,()=>time);
        verify(active,()=>time);
      }
    }
  });
  it('keeps a paused actor clear when the rest of a blue-only scene has independent clocks',()=>{
    for(const b of battles){
      const sim=simulate(b,1,[0,0,0,0]);
      sim.units=Array.from({length:6},(_,i)=>({...sim.units[i%b.blue.length]!,id:i,slot:i,lost:Infinity}));
      for(let n=0;n<60;n++)verify(sim,i=>i%3===0?0:i%3===1?n/60*b.seconds:b.seconds);
    }
    expect(battles).toHaveLength(24);
  });
});
