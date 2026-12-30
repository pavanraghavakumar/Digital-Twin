import { Box3, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { airborne, battles, extendedBattle, patrolExchange, pose, simulate, snapshot, trajectory, type Simulation } from './battles';
import { craft } from './models';
import { animateWalker, coverLayout, coverMesh, patrolPose, patrolSize } from './patrol';
import { rig, supportBeat } from './patrol-rig';
import { nextExchange } from './picture';

const orchard=battles.find(b=>b.id==='orchard')!;
const trial=simulate(orchard,1,[0,1,2,0]);

describe('Foot patrol animation',()=>{
  it('holds the firing stance at every patrol exchange stop in both library lengths',()=>{
    let observed=0;
    for(const b of battles.filter(b=>b.domain==='Land'))for(const game of [b,extendedBattle(b)]){
      const sim=simulate(game,1,[0,1,2,0]);
      for(const event of sim.events){
        const u=sim.units[event.source]!;
        if(u.kind!=='patrol')continue;
        const stop=nextExchange(sim,event.at)!;
        const state=(t:number,reduced=false)=>patrolPose(sim,u,t,pose(sim,u,t).pace,0,reduced);
        expect(state(event.at).present).toBe(1);
        expect(state(event.at+.1).recoil).toBeGreaterThan(.5);
        expect(state(event.at+.1,true).recoil).toBe(0);
        expect(state(stop).present).toBe(1);
        expect(state(stop).recoil).toBe(0);
        expect(state(event.at+1).present).toBe(0);
        expect(state(event.at+1).bend).toBeGreaterThan(1.2);
        observed++;
      }
    }
    expect(observed).toBeGreaterThan(20);
  });

  it('aligns both visible barrels to their exchange in the rotated scene without a second impact',()=>{
    const directions=new Set<string>();
    let diagonal=0,elevated=0;
    for(const b of battles.filter(b=>b.domain==='Land')){
      const sim=simulate(b,1,[0,1,2,0]);
      const actors=new Map<number,ReturnType<typeof craft>>();
      for(const shot of sim.events){
        const actor=sim.units[shot.source]!;
        if(actor.kind!=='patrol')continue;
        directions.add(actor.side);
        expect(shot.effect).toBe('burst');
        const frames=patrolExchange(sim,shot)!;
        const support=supportBeat(frames[0]!.turn);
        const model=actors.get(actor.id)??craft(actor,patrolSize(sim,actor));
        actors.set(actor.id,model);
        const target=trajectory(sim,shot,1);
        if(Math.abs(frames[0]!.turn)>.1)diagonal++;
        if(Math.abs(frames[0]!.elevation)>.06)elevated++;
        for(const i of [0,support.index]){
          const time=shot.at+(i?support.delay:0);
          const unit=pose(sim,actor,time);
          model.group.position.set(unit.x,unit.y,unit.z);
          model.group.rotation.set(unit.bank,unit.yaw,unit.pitch,'YZX');
          const w=model.walkers[i]!;
          const frame=patrolPose(sim,actor,time,unit.pace,i,false);
          expect(frame.present).toBe(1);
          animateWalker(w,frame);
          const tip=(length:number)=>w.arms[1]!.localToWorld(new Vector3(length,rig.lift,rig.offset-.267)
            .applyAxisAngle(new Vector3(0,0,1),-rig.raise));
          const muzzle=tip(rig.reach),start=i?frames[i]!.tip:trajectory(sim,shot,0);
          expect(muzzle.distanceTo(new Vector3().copy(start))).toBeLessThan(1e-6);
          const axis=muzzle.clone().sub(tip(.3)).normalize();
          expect(axis.dot(new Vector3().copy(target).sub(muzzle).normalize())).toBeCloseTo(1,7);
          expect(patrolPose(sim,actor,time+.06,0,i,false).recoil).toBeGreaterThan(.65);
          expect(patrolPose(sim,actor,time+.06,0,i,true).recoil).toBe(0);
          expect(patrolPose(sim,actor,time,0,i,false)).toEqual(frame);
        }
        expect(patrolPose(sim,actor,shot.at+.06,0,support.index,false).recoil).toBe(0);
        expect(snapshot(sim,shot.end-.001).impacts).not.toContain(shot);
        expect(snapshot(sim,shot.end).impacts.filter(s=>s===shot)).toHaveLength(1);
      }
      for(const model of actors.values())model.group.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    }
    expect(directions.size).toBe(2);
    expect(diagonal).toBeGreaterThan(0);
    expect(elevated).toBeGreaterThan(0);
  });

  it('leaves the top of a kneeling figure visible through the middle and clears the weapon when raised',()=>{
    for(const wall of coverLayout(trial)){
      const actor=trial.units[wall.owner]!;
      const team=craft(actor,patrolSize(trial,actor));
      const lead=team.walkers[0]!;
      const cover=coverMesh([wall],false,()=>0);
      const vertices=cover.geometry.getAttribute('position');
      let middle=0;
      for(let i=0;i<vertices.count;i++){
        if(Math.abs(vertices.getZ(i)-wall.z)<1.6)middle=Math.max(middle,vertices.getY(i));
      }
      expect(middle).toBeGreaterThan(.95);
      expect(middle).toBeLessThan(1.1);
      const idle={...trial,events:[]};
      animateWalker(lead,patrolPose(idle,actor,4,0,0,false));
      const kneeling=new Box3().setFromObject(lead.root,true).max.y;
      expect(kneeling).toBeGreaterThan(middle+.16);
      const first=trial.events.find(e=>e.source===actor.id)!;
      animateWalker(lead,patrolPose(trial,actor,first.at,0,0,false));
      const standing=new Box3().setFromObject(lead.root,true).max.y;
      expect(standing).toBeGreaterThan(middle+.68);
      expect(standing).toBeGreaterThan(kneeling+.22);
      const point=pose(trial,actor,first.at);
      team.group.position.set(point.x,point.y,point.z);
      team.group.rotation.set(point.bank,point.yaw,point.pitch,'YZX');
      team.group.updateMatrixWorld();
      const forward=lead.arms[1]!.children[0] as Mesh;
      const positions=forward.geometry.getAttribute('position');
      const tip=trajectory(trial,first,0);
      let error=Infinity;
      for(let j=0;j<positions.count;j++){
        const v=forward.localToWorld(new Vector3().fromBufferAttribute(positions,j));
        error=Math.min(error,Math.hypot(v.x-tip.x,v.y-tip.y,v.z-tip.z));
      }
      expect(error).toBeLessThan(.032);
      for(const root of [cover,team.group])root.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    }
  });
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
  it('keeps fixed barriers across each patrol front and out of all moving vehicle lanes',()=>{
    for(const b of battles.filter(b=>b.domain==='Land')){
      for(const run of [1,3,11])for(const game of [b,extendedBattle(b)]){
        const sim=simulate(game,run,[0,1,0,2]);
        const layout=coverLayout(sim);
        expect(layout).toEqual(coverLayout(simulate(game,run,[1,2,2,0])));
        expect(layout.map(w=>w.owner)).toEqual(sim.units.filter(u=>u.kind==='patrol').map(u=>u.id));
        for(const u of sim.units){
          if(airborne(u.kind))continue;
          for(let i=0;i<=160;i++){
            const p=pose(sim,u,game.seconds*i/160);
            for(const wall of layout){
              if(wall.owner===u.id){
                const forward=(wall.x-p.x)*Math.cos(p.yaw);
                // Allow .6 for the leading actor, .4 for the deepest sack
                // and a gap that is maintained even during the approach.
                if(forward<1.1||forward>2.25||p.z!==wall.z||(i>=3&&forward>1.2))
                  throw new Error('Patrol crossed or left its barrier '+[b.id,run,u.name,i].join(' '));
                continue;
              }
              if(Math.abs(wall.x-p.x)>9)continue;
              // Include the width of the whole transverse barrier, plus
              // the boots and pack or the vehicle and its turning fittings.
              const margin=u.kind==='patrol'?2+2.2*Math.abs(Math.sin(p.yaw)):1.9+6.2*Math.abs(Math.sin(p.yaw));
              if(Math.abs(p.z-wall.z)<margin+2.3)throw new Error([b.id,u.name,run,i].join(' '));
            }
          }
        }
      }
    }
  });
  it('checks the rendered bodies and barriers from both directions, through a crouch, rise and return',()=>{
    for(const wall of coverLayout(trial)){
      const actor=trial.units[wall.owner]!;
      const group=craft(actor,patrolSize(trial,actor));
      const cover=coverMesh([wall],false,()=>0);
      const obstacle=new Box3().setFromObject(cover,true);
      expect(obstacle.max.x-obstacle.min.x).toBeLessThan(.84);
      expect(obstacle.max.z-obstacle.min.z).toBeGreaterThan(4.28);
      const shot=trial.events.find(e=>e.source===actor.id)!;
      // Flatten the terrain for a direct comparison of body and wall heights.
      const body=(t:number)=>{
        const p=pose(trial,actor,t);
        group.group.position.set(p.x,0,p.z);
        group.group.rotation.y=p.yaw;
        group.walkers.forEach((w,i)=>animateWalker(w,patrolPose(trial,actor,t,p.pace,i,false)));
        const box=new Box3().setFromObject(group.group,true);
        expect(box.intersectsBox(obstacle)).toBe(false);
        expect(box.max.z).toBeLessThan(obstacle.max.z);
        expect(box.min.z).toBeGreaterThan(obstacle.min.z);
        return box.max.y;
      };
      for(const t of [0,.34,.76,shot.at-.21,shot.at+.27])body(t);
      const raised=body(shot.at);
      expect(raised).toBeGreaterThan(obstacle.max.y+.35);
      expect(trajectory(trial,shot,0).y-pose(trial,actor,shot.at).y).toBeGreaterThan(obstacle.max.y);
      expect(body(shot.at+1)).toBeLessThan(obstacle.max.y);
      expect(body(shot.at)).toBe(raised);
      cover.geometry.dispose();cover.material.dispose();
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
