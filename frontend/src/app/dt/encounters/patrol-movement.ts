import * as T from 'three';
import { pose, town, type Simulation, type Unit } from './battles';
import { patrolFire, patrolRun } from './patrol-fire';
import { placeInPatrol } from './patrol-rig';
import { animateWalker, patrolPose } from './patrol';

const smooth=T.MathUtils.smoothstep;

// Evaluate the whole pose at the playback cursor. No accumulated positions
// or timers, so a backward seek restores the same feet, aim and release.
export function animatePatrolMember(w:Parameters<typeof animateWalker>[0],sim:Simulation,u:Unit,
  index:number,t:number,pace:number,reduced:boolean,detailed:boolean,ground?:(x:number,z:number)=>number){
  const frame=patrolPose(sim,u,t,pace,index,reduced,detailed);
  const home=placeInPatrol(u.id,index);
  w.root.position.z=home.z;
  w.root.quaternion.identity();
  const move=detailed&&!reduced&&ground?patrolRun(sim,u,index,t):undefined;
  if(!move||!ground)return animateWalker(w,frame);
  const group=pose(sim,u,t),sign=u.side==='Blue'?1:-1;
  const x=group.x+sign*move.x,z=group.z+sign*move.z;
  const y=town(sim.battle)?.4:ground(x,z);
  const inverse=new T.Quaternion().setFromEuler(new T.Euler(group.bank,group.yaw,group.pitch,'YZX')).invert();
  const local=new T.Vector3(x-group.x,y-group.y,z-group.z).applyQuaternion(inverse);
  w.root.quaternion.copy(inverse).multiply(new T.Quaternion().setFromAxisAngle(
    new T.Vector3(0,1,0),group.yaw+move.yaw));
  w.root.position.z=local.z;
  const moving=move.pace;
  frame.x=local.x;
  frame.stride=.45*Math.sin(move.step)*moving;
  frame.gait=undefined;
  frame.lean=-.11-.21*moving;
  frame.bend=(.67+.28*Math.sin(t*.97+index))*(1-moving);
  frame.turn=.1*Math.sin(t*1.6+index)*(1-moving);
  for(const volley of patrolFire(sim).get(u.id)??[]){
    const time=volley.at+.12+(index-5)*.21;
    const age=t-time;
    if(age<-.45)break;
    if(age>.68||move.x<2.8||Math.abs(move.yaw)>.47)continue;
    const point=volley.point;
    const raised=smooth(age,-.45,-.08)*(1-smooth(age,.23,.68));
    frame.present=raised;
    frame.turn=raised*(Math.atan2(sign*(z-point.z),sign*(point.x-x))-move.yaw);
    frame.elevation=raised*Math.atan2(point.y-y-1.5,Math.hypot(point.z-z,point.x-x));
    frame.bend*=1-raised;
    frame.lean+=(.04+.21*moving)*raised;
    if(age<0||age>=.6)continue;
    frame.recoil=age<.24?Math.sin(Math.sqrt(age/.24)*Math.PI):0;
    const origin=new T.Vector3(x,y+1.5*home.scale,z);
    const axis=new T.Vector3().copy(point).sub(origin).normalize();
    origin.addScaledVector(axis,.66);
    const smoke=origin.clone().addScaledVector(axis,.12+age*.86);
    smoke.y+=age*.53;
    frame.burst={age,origin,axis,smoke};
  }
  const flash=animateWalker(w,frame);
  w.root.position.y+=local.y;
  return flash;
}
