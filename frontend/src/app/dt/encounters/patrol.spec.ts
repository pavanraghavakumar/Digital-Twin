import { Box3, LOD, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { airborne, battles, extendedBattle, patrolExchange, pose, simulate, snapshot, trajectory, type Simulation } from './battles';
import { craft } from './models';
import { animateWalker, coverLayout, coverMesh, patrolCinema, patrolPose, patrolSize } from './patrol';
import { middleActor, middleBeat, patrolStep, rig, supportBeat } from './patrol-rig';
import { nextExchange } from './picture';
import { patrolFire, patrolRun } from './patrol-fire';
import { animatePatrolMember } from './patrol-movement';
import { battleCues, battleMotion } from '../combat-audio/cues';

const orchard=battles.find(b=>b.id==='orchard')!;
const trial=simulate(orchard,1,[0,1,2,0]);

describe('Foot patrol animation',()=>{
  it('adds facial and equipment detail on zoom without moving the joints or the firing socket',()=>{
    const actor=trial.units[0]!,shot=trial.events.find(e=>e.source===actor.id)!;
    const model=craft(actor,8);
    const walker=model.walkers[0]!,camera=new PerspectiveCamera();
    const frame=patrolPose(trial,actor,shot.at,0,0,false,true);
    const close=animateWalker(walker,frame)!;
    const socket=close.tip.clone(),headPose=walker.head!.quaternion.clone();
    const sample=(zoom:number)=>{
      camera.position.z=46;
      camera.zoom=zoom;
      camera.updateMatrixWorld();
      walker.root.updateMatrixWorld();
      walker.root.traverse(o=>{if(o instanceof LOD)o.update(camera);});
      let triangles=0,heads=0;
      walker.root.traverseVisible(node=>{
        if(!(node instanceof Mesh))return;
        const g=node.geometry,n=g.getAttribute('position').count;
        triangles+=n/3;
        expect(g.getAttribute('finish').count).toBe(n);
        expect(g.getAttribute('normal').array.every(Number.isFinite)).toBe(true);
        if(node===walker.head)heads++;
      });
      expect(animateWalker(walker,frame)!.tip.distanceTo(socket)).toBeLessThan(1e-6);
      return {triangles,heads};
    };
    try{
      const far=sample(1),near=sample(3.8);
      expect(far.heads).toBe(0);
      expect(near.heads).toBe(1);
      expect(far.triangles).toBeLessThan(2200);
      expect(near.triangles).toBeGreaterThan(far.triangles);
      expect(near.triangles).toBeLessThan(16000);
      animateWalker(walker,patrolPose(trial,actor,0,0,0,false,true));
      expect(walker.head!.quaternion.equals(headPose)).toBe(false);
      expect(sample(1)).toEqual(far);
      expect(walker.head!.quaternion.equals(headPose)).toBe(true);
      expect(sample(3.8)).toEqual(near);
    }finally{
      model.group.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    }
  });

  it('staggers supporting bursts on both sides without adding impacts, firing after loss or drifting on seek',()=>{
    const sim=simulate(orchard,1,[0,1,2,0]),saved=structuredClone(sim);
    const volleys=patrolFire(sim),sounds=battleCues(sim,true);
    const sides=new Set<string>();
    for(const [id,series] of volleys){
      const actor=sim.units[id]!;
      sides.add(actor.side);
      for(const {at,spacing,actors} of series){
        expect(sounds.some(c=>c.at===at&&c.clip==='burst')).toBe(true);
        expect(new Set(actors).size).toBeGreaterThan(1);
        for(const [i,index] of actors.entries()){
          const time=at+i*spacing+.04;
          expect(time).toBeLessThan(actor.lost);
          const frame=patrolPose(sim,actor,time,0,index,false,true);
          expect(frame.burst?.age).toBeCloseTo(.04);
          expect(frame.present).toBe(1);
          expect(frame.recoil).toBeGreaterThan(.6);
          expect(patrolPose(sim,actor,time,0,index,true,true).burst).toBeUndefined();
          expect(patrolPose(sim,actor,time,0,index,false,true)).toEqual(frame);
        }
      }
    }
    expect(sides.size).toBe(2);
    expect(sim).toEqual(saved);
    expect(patrolFire({...sim,events:[]}).size).toBe(0);
  });
  it('shows both gestures even when one slow 4× frame would skip the whole exchange',()=>{
    let checked=0;
    for(const b of battles.filter(b=>b.domain==='Land'))for(const game of [b,extendedBattle(b)]){
      const sim=simulate(game,1,[0,1,2,0]);
      const shots=sim.events.filter(e=>sim.units[e.source]!.kind==='patrol');
      for(const shot of shots){
        const u=sim.units[shot.source]!;
        const support=supportBeat(patrolExchange(sim,shot)![0]!.turn,shot.end-shot.at);
        let t=shot.at-.05;
        expect(patrolStep(shots,t,.08)).toBe(.08);
        const order=middleBeat(shot.end-shot.at)?[0,3-support.index,support.index]:[0,support.index];
        for(const i of order){
          const dt=patrolStep(shots,t,.33*4);
          expect(dt).toBeGreaterThan(0);
          t+=dt;
          const frame=patrolPose(sim,u,t,pose(sim,u,t).pace,i,false);
          expect(frame.burst?.age).toBeCloseTo(.055);
          expect(frame.recoil).toBeGreaterThan(.8);
          expect(patrolPose(sim,u,t,0,i,true).burst).toBeUndefined();
          expect(snapshot(sim,t).impacts).not.toContain(shot);
        }
        expect(patrolStep(shots,t,.2)).toBe(.2);
        expect(snapshot(sim,shot.end).impacts.filter(e=>e===shot)).toHaveLength(1);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(patrolStep([],0,1.32)).toBe(1.32);
  });

  it('keeps both glove anchors attached during a stride, recoil and a return to cover',()=>{
    const actor=trial.units[0]!;
    const event=trial.events.find(e=>e.source===actor.id)!;
    for(const detailed of [false,true]){
      const model=craft(actor,patrolSize(trial,actor,detailed));
      const walker=model.walkers[0]!;
      const [left,right]=walker.arms;
      const grip=new Vector3(.393,.046,rig.offset).applyAxisAngle(new Vector3(0,0,1),-rig.raise);
      const anchor=(arm:typeof left)=>arm!.localToWorld(grip.clone().sub(new Vector3(0,0,arm!.position.z)));
      for(const offset of [-1,-.8,-.4,0,.06,.25,1,2]){
        const t=event.at+offset;
        animateWalker(walker,patrolPose(trial,actor,t,offset<-.4?1:0,0,false,detailed));
        expect(anchor(left).distanceTo(anchor(right))).toBeLessThan(1e-6);
      }
      model.group.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    }
  });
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

  const footScenes=battles.filter(b=>b.domain==='Land'&&(b.blue.includes('patrol')||b.red.includes('patrol')));
  it.each(footScenes)('routes the moving group around cover on $name without changing the formation marker',b=>{
    const sim=simulate(b,1,[0,0,0,0]);
    for(const u of sim.units.filter(u=>u.kind==='patrol')){
      const positions=new Set<number>();
      let clearance=Infinity;
      for(let index=5;index<patrolSize(sim,u,true);index++){
        for(let i=0;i<300;i++){
          const point=patrolRun(sim,u,index,i/20);
          if(!point)continue;
          const x=Math.max(0,Math.abs(point.x-1.16)-.4),z=Math.max(0,Math.abs(point.z)-2.2);
          clearance=Math.min(clearance,Math.hypot(x,z));
        }
        positions.add(patrolRun(sim,u,index,15)!.x);
      }
      expect(positions.size).toBe(patrolSize(sim,u,true)-5);
      expect(clearance).toBeGreaterThan(.78);
      expect(patrolRun(sim,u,0,10)).toBeUndefined();
    }
  });
  it('replays the runners and their footsteps at the same clock position and resets for reduced motion',()=>{
    const u=trial.units[0]!,model=craft(u,8),runner=model.walkers[5]!;
    const frame=(t:number,reduced=false)=>{
      animatePatrolMember(runner,trial,u,5,t,0,reduced,true,()=>0);
      return runner.root.position.clone();
    };
    const ahead=frame(12);
    expect(ahead.x).toBeGreaterThan(4);
    expect(frame(4).x).toBeLessThan(ahead.x);
    expect(battleMotion(trial,4,true).steps).toBeGreaterThan(0);
    expect(frame(12)).toEqual(ahead);
    expect(frame(12,true).x).toBeLessThan(0);
    model.group.traverse(node=>{if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}});
  });
  it('exercises both teams, diagonal turns and elevation across the foot patrol scenes',()=>{
    const directions=new Set<string>();
    let diagonal=0,elevated=0;
    for(const b of footScenes){
      const sim=simulate(b,1,[0,1,2,0]);
      for(const shot of sim.events){
        const actor=sim.units[shot.source]!;
        if(actor.kind!=='patrol')continue;
        directions.add(actor.side);
        const frame=patrolExchange(sim,shot)![0]!;
        if(Math.abs(frame.turn)>.1)diagonal++;
        if(Math.abs(frame.elevation)>.06)elevated++;
      }
    }
    expect(directions.size).toBe(2);
    expect(diagonal).toBeGreaterThan(0);
    expect(elevated).toBeGreaterThan(0);
  });

  it.each(footScenes)('$name aligns both visible barrels to their exchange in the rotated scene without a second impact',b=>{
    const sim=simulate(b,1,[0,1,2,0]);
    const actors=new Map<number,ReturnType<typeof craft>>();
    try{
      for(const shot of sim.events){
        const actor=sim.units[shot.source]!;
        if(actor.kind!=='patrol')continue;
        expect(shot.effect).toBe('burst');
        const frames=patrolExchange(sim,shot)!;
        const support=supportBeat(frames[0]!.turn,shot.end-shot.at);
        const model=actors.get(actor.id)??craft(actor,patrolSize(sim,actor));
        actors.set(actor.id,model);
        const target=trajectory(sim,shot,1);
        for(const i of [0,support.index]){
          const time=shot.at+(i?support.delay:0);
          const unit=pose(sim,actor,time);
          model.group.position.set(unit.x,unit.y,unit.z);
          model.group.rotation.set(unit.bank,unit.yaw,unit.pitch,'YZX');
          const w=model.walkers[i]!;
          const frame=patrolPose(sim,actor,time,unit.pace,i,false);
          expect(frame.present).toBe(1);
          const flare=animateWalker(w,frame)!;
          const tip=(length:number)=>w.arms[1]!.localToWorld(new Vector3(length,rig.lift,rig.offset-.267)
            .applyAxisAngle(new Vector3(0,0,1),-rig.raise));
          const muzzle=tip(rig.reach),start=i?frames[i]!.tip:trajectory(sim,shot,0);
          expect(muzzle.distanceTo(new Vector3().copy(start))).toBeLessThan(1e-6);
          const axis=muzzle.clone().sub(tip(.3)).normalize();
          expect(flare.tip.distanceTo(muzzle)).toBeLessThan(1e-6);
          expect(flare.direction.dot(axis)).toBeCloseTo(1,7);
          expect(flare.light).toBe(1);
          expect(axis.dot(new Vector3().copy(target).sub(muzzle).normalize())).toBeCloseTo(1,7);
          expect(patrolPose(sim,actor,time+.06,0,i,false).recoil).toBeGreaterThan(.65);
          expect(patrolPose(sim,actor,time+.06,0,i,true).recoil).toBe(0);
          expect(patrolPose(sim,actor,time,0,i,false)).toEqual(frame);
        }
        const stop=nextExchange(sim,shot.at)!;
        const w=model.walkers[support.index]!;
        const at=(t:number,reduced=false)=>animateWalker(w,patrolPose(sim,actor,t,0,support.index,reduced));
        const stopped=at(stop)!;
        expect(stopped.light).toBeGreaterThan(.25);
        expect(at(stop,true)).toBeUndefined();
        expect(at(shot.at)).toBeUndefined();
        expect(at(shot.end+.6)).toBeUndefined();
        expect(at(stop)).toEqual(stopped);
        expect(patrolPose(sim,actor,shot.at+.06,0,support.index,false).recoil).toBe(0);
        expect(snapshot(sim,shot.end-.001).impacts).not.toContain(shot);
        expect(snapshot(sim,shot.end).impacts.filter(s=>s===shot)).toHaveLength(1);
      }
      expect(actors.size).toBeGreaterThan(0);
    }finally{
      for(const model of actors.values())model.group.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    }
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
    expect(patrolSize(saved,saved.units[0]!,true)).toBe(3);
  });

  const scenes=battles.filter(b=>b.domain==='Land'&&[...b.blue,...b.red].includes('patrol'))
    .map(game=>simulate(game,1,[0,0,0,0]));
  it('replays the Cinema arc from the clock and keeps it clear of the next lane',()=>{
    for(const sim of scenes)for(const actor of sim.units.filter(u=>u.kind==='patrol')){
      for(const t of [0,1.1,19,sim.battle.seconds]){
        const frame=patrolCinema(sim,actor,t,2.3);
        const narrow=patrolCinema(sim,actor,t,.68);
        const next=patrolCinema(sim,actor,t+1/30,2.3);
        expect(narrow.zoom).toBeLessThan(frame.zoom);
        expect(Math.hypot(frame.x-next.x,frame.y-next.y)).toBeLessThan(.012);
        expect(Math.abs(frame.z)+.23).toBeLessThan(6);
        expect(frame).toEqual(patrolCinema(sim,actor,t,2.3));
      }
    }
  });
  it('exercises both group sizes, colours and different participants in the longer exchanges',()=>{
    const units=scenes.flatMap(sim=>sim.units.filter(u=>u.kind==='patrol').map(u=>patrolSize(sim,u,true)));
    const shots=scenes.flatMap(sim=>sim.events.filter(e=>sim.units[e.source]!.kind==='patrol').map(e=>({
      side:sim.units[e.source]!.side,
      extra:middleBeat(e.end-e.at)?middleActor(patrolExchange(sim,e)![0]!.turn,true):0,
    })));
    expect(new Set(units)).toEqual(new Set([7,8]));
    expect(new Set(shots.map(s=>s.side)).size).toBe(2);
    expect(shots.length).toBeGreaterThan(10);
    expect(new Set(shots.map(s=>s.extra).filter(Boolean)).size).toBeGreaterThan(1);
  });

  for(const sim of scenes){
    it.each(coverLayout(sim))(`keeps steps grounded, lanes clear and firing repeatable in ${sim.battle.name} for patrol $owner`,wall=>{
      const actor=sim.units[wall.owner]!,size=patrolSize(sim,actor,true);
      const model=craft(actor,size);
      const events=sim.events.filter(e=>e.source===actor.id);
      const poseAt=(t:number)=>{
        const pace=pose(sim,actor,t).pace;
        return model.walkers.map((w,i)=>{
          const frame=patrolPose(sim,actor,t,pace,i,false,true);
          const burst=animateWalker(w,frame);
          return {frame,burst};
        });
      };
      for(const shot of events){
        const frames=patrolExchange(sim,shot)!,duration=shot.end-shot.at;
        const support=supportBeat(frames[0]!.turn,duration),middle=middleBeat(duration);
        const beat=shot.at+support.delay;
        const w=model.walkers[support.index]!;
        poseAt(beat-.96);
        const start=w.root.position.x;
        poseAt(shot.at+.04);
        expect(w.root.position.x).toBeGreaterThan(start);
        const during=w.root.position.x;
        const first=poseAt(beat)[support.index]!;
        expect(w.root.position.x).toBeGreaterThan(during);
        expect(first.burst?.light).toBe(1);
        expect(Math.max(first.frame.gait!.left,first.frame.gait!.right)).toBeGreaterThan(.04);
        expect(poseAt(beat+.06)[support.index]!.frame.x).toBeGreaterThan(first.frame.x);
        expect(poseAt(beat+.36)[support.index]!.frame.x).toBeLessThan(first.frame.x);
        expect(poseAt(beat)[support.index]).toEqual(first);
        expect(patrolPose(sim,actor,beat,0,support.index,true,true).gait).toBeUndefined();
        if(middle!==undefined){
          const extra=poseAt(shot.at+middle)[middleActor(frames[0]!.turn,true)]!;
          expect(extra.burst?.light).toBe(1);
        }
      }
      const shot=events[0];
      for(const t of [0,.42,.67,1,1.25,...(shot?[-.35,0,.17,.32,.48,.69,.92,1.16].map(dt=>shot.at+dt):[])]){
        poseAt(t);
        model.group.updateMatrixWorld();
        const box=new Box3().setFromObject(model.group,true);
        expect(box.max.x).toBeLessThan(.61);
        expect(box.min.x).toBeGreaterThan(-2.75);
        expect(Math.max(-box.min.z,box.max.z)).toBeLessThan(2);
        for(const [i,w] of model.walkers.entries()){
          const feet=w.boots.map(boot=>new Box3().setFromObject(boot,true).min.y);
          expect(Math.abs(Math.min(...feet))).toBeLessThan(.012);
          expect(Math.max(...feet)).toBeLessThan(.105);
          for(const other of model.walkers.slice(i+1)){
            const a=w.root.position,b=other.root.position;
            expect(Math.hypot(a.x-b.x,a.z-b.z)).toBeGreaterThan(.68);
          }
        }
      }
      model.group.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    });
  }
});
