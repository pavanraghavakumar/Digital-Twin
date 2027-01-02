import * as T from 'three';
import { type Simulation, type Unit, patrolExchange, pose, town, trajectory } from './battles';
import { type craft, Parts } from './models';
import { middleActor, middleBeat, placeInPatrol, rig, supportBeat } from './patrol-rig';
import { markFor } from './staging';
import { patrolFire } from './patrol-fire';

type Walker=ReturnType<typeof craft>['walkers'][number];
export function patrolSize(sim:Simulation,u:Unit,webgl=false):3|4|5|7|8 {
  if(u.kind!=='patrol'||markFor(sim,u).independent)return 3;
  // The software fallback projects every triangle on the CPU.
  const large=sim.battle.id==='orchard'||(u.id+sim.run)%2===0;
  return webgl?(large?8:7):(large?5:4);
}

const ease=(t:number)=>t<=0?0:t>=1?1:t*t*(3-2*t);

// The Cinema follow shot travels on a short arc beside the group. The
// cursor drives it directly so pausing and scrubbing never introduce drift.
export function patrolCinema(sim:Simulation,u:Unit,t:number,aspect:number){
  const street=town(sim.battle),mark=markFor(sim,u);
  const phase=.43*t+.76*u.id+sim.run*.31;
  const paired=street&&mark.count>5;
  // Look from inside the street. In custom scenes with two groups on a
  // road, keep the lens on the selected group's half of that road.
  const side=street?(mark.rank<5?1:-1):((u.id+sim.run)%2?1:-1);
  return {
    x:(paired?-5.85:-3.26)+.73*Math.sin(phase),
    y:1.58+.17*Math.cos(phase*.79),
    z:side*(paired?1.95:street?5.13:5.54),
    zoom:Math.max(.48,Math.min(1.32,aspect*.94)),
  };
}

// Move one boot at a time in the group's local coordinates. The second
// boot passes the planted foot exactly at the sampled gesture, so the
// actor is still walking while the prop is at the correct release point.
function patrolGait(id:number,index:number,t:number,stepTime:number,phase:number,shelter:number){
  const {x,scale}=placeInPatrol(id,index);
  if(index===0)return undefined;
  const rear=index>=5;
  // Offset the rear figures' arrivals and short steps back into cover.
  const arrival=Math.min((t-.12-(index-5)*.24)/1.04,1-shelter);
  const distance=rear?.4:index===1?.54:index===2?.48:.32;
  const first=rear?ease(arrival*2):ease((stepTime+.84)/.42);
  const second=rear?ease(arrival*2-1):ease((stepTime+.42)/.56);
  const passing=rear?second:second/ease(.42/.56);
  const sign=Math.sin(phase)<0?-1:1;
  const lift=(f:number)=>.096*4*f*(1-f);
  return {
    x:x-distance*(1-(first+passing)/2),
    split:sign*(first-passing)*distance/(2*scale),
    left:lift(sign>0?first:second),right:lift(sign>0?second:first),
    step:ease(first*3)*ease((1-second)*3),
  };
}

// Drive the gesture from the same event as the trace. Lead and supporting
// actors move on different beats, returning to cover between exchanges.
export function patrolPose(sim:Simulation,u:Unit,t:number,pace:number,index:number,reduced:boolean,detailed=false){
  const phase=u.id*1.89+index*2.4+sim.run*.74;
  const reaction=detailed&&index>=3?.07*((index+sim.run+u.id)%5):0;
  let present=0,shelter=0,recoil=0,heading=0,elevation=0,stepTime=-1;
  let burst:{age:number;smoke:T.Vector3;origin:T.Vector3;axis:T.Vector3}|undefined;
  for(const event of sim.events){
    if(event.at>t+.94)break;
    if(event.end<t-1.7)continue;
    if(event.source===u.id){
      const age=t-event.at;
      shelter=Math.max(shelter,ease((age-.51-reaction)/.43)*ease((1.69+reaction-age)/.47));
      const frames=patrolExchange(sim,event);
      if(!frames)continue;
      const duration=event.end-event.at;
      const support=supportBeat(frames[0]!.turn,duration);
      const lag=index===0?0:index===support.index?support.delay:
        index===middleActor(frames[0]!.turn,detailed)?middleBeat(duration):undefined;
      if(lag===undefined)continue;
      const elapsed=t-(event.at+lag);
      // Reverse the two steps after the moving boot has landed.
      stepTime=Math.max(stepTime,Math.min(elapsed,.28-elapsed));
      // Keep the raised poses through the last gesture and Next exchange.
      const hold=support.delay+.17;
      const raised=ease((elapsed+.94)/.64)*(1-ease((age-hold)/(.99-hold)));
      if(raised>present){
        present=raised;
        heading=frames[index]!.turn;
        elevation=frames[index]!.elevation;
      }
      const kick=elapsed/(index===0?.28:.22);
      if(!reduced&&kick>0&&kick<1)recoil=Math.sin(Math.sqrt(kick)*Math.PI);
      if(!reduced&&elapsed>=0&&elapsed<.6){
        const origin=new T.Vector3().copy(frames[index]!.tip);
        const axis=new T.Vector3().copy(trajectory(sim,event,1)).sub(origin).normalize();
        const smoke=origin.clone().addScaledVector(axis,.13+elapsed*.73);
        smoke.y+=elapsed*.58;
        burst={age:elapsed,smoke,origin,axis};
      }
    }else if(event.target===u.id){
      shelter=Math.max(shelter,ease((t-event.at+.18-reaction)/.43)*ease((event.end+.71+reaction-t)/.54));
    }
  }
  if(!reduced&&index<5){
    for(const volley of patrolFire(sim).get(u.id)??[]){
      if(volley.at>t+.85)break;
      if(volley.at<t-1.94)continue;
      const order=volley.actors.indexOf(index);
      if(order<0)continue;
      const elapsed=t-(volley.at+order*volley.spacing);
      const raised=ease((elapsed+.84)/.62)*(1-ease((elapsed-.33)/.43));
      const frame=volley.aim[index]!;
      if(raised>present){
        present=raised;heading=frame.turn;elevation=frame.elevation;
        stepTime=Math.max(stepTime,Math.min(elapsed,.36-elapsed));
      }
      // A short double pulse from the first rifle, then single responses
      // from neighbouring actors. Resolve from the clock even after seeking.
      const age=elapsed-(order===0&&elapsed>=.18?.18:0);
      if(age<0||age>=.59)continue;
      recoil=Math.max(recoil,age<.18?.85*Math.sin(Math.sqrt(age/.18)*Math.PI):0);
      const origin=new T.Vector3().copy(frame.tip);
      const axis=new T.Vector3().copy(volley.point).sub(origin).normalize();
      const smoke=origin.clone().addScaledVector(axis,.12+.84*age);
      smoke.y+=age*.54;
      burst={age,smoke,origin,axis};
    }
  }
  // Rest with a knee down and a visible helmet. Stagger small changes of
  // weight between actors without inventing firing events during quiet gaps.
  const scan=reduced?0:ease((Math.sin(phase+t*(.94+.09*index))-.42)/.58);
  const breathing=reduced?0:.024*Math.sin(phase+t*(1.23+.12*index));
  const stride=reduced?0:Math.sin(t*(5.35+.18*index)+phase)*.34*pace;
  const duck=(1-ease(pace*1.54))*(1-present);
  const rest=1.05-(index>=5?.53:.25)*scan;
  const gait=detailed&&!reduced?patrolGait(u.id,index,t,stepTime,phase,shelter):undefined;
  const bend=(rest+(1.31-rest)*shelter)*duck*(1-.51*(gait?.step??0))+.2*recoil;
  return {stride,bend,present,recoil,burst,gait,x:gait?.x??placeInPatrol(u.id,index).x,elevation:elevation*present,
    lean:rig.lean-(.23+.19*shelter-.07*scan+breathing)*duck-.1*pace+.096*recoil,
    turn:heading*present+(reduced?0:.17*Math.sin(t*1.8+phase)*(1-present))};
}

export interface PatrolBurst {
  size?:number;
  tip:T.Vector3;direction:T.Vector3;light:number;smoke:T.Vector3;age:number;
  origin:T.Vector3;axis:T.Vector3;
}

export function animateWalker(w:Walker,frame:ReturnType<typeof patrolPose>):PatrolBurst|undefined{
  const {stride,bend,present,lean,turn,recoil,gait}=frame;
  // Stagger the feet so the rear knee drops while the forward knee stays
  // upright. Solve the flexion of two equal segments for the same hip
  // height on either side. The planted sole stays on the floor while
  // the moving leg folds to clear the ground.
  const offset=Math.min(bend*.54,(1.46-bend)*.84);
  const length=.846,rest=length*Math.cos(bend)*Math.cos(stride);
  const spread=rest*Math.tan(offset+stride)*(1-(gait?.step??0))+(gait?.split??0);
  const height=Math.min(rest,Math.sqrt(Math.max(0,length**2-spread**2)));
  w.root.position.x=frame.x;
  w.root.position.y=(height-length)*w.root.scale.y;
  w.chest.rotation.set(0,turn,lean);
  if(w.head){
    // Let the chin settle towards the stock while bringing the prop up.
    // Use the pose only, so pause and reverse seeking give the same gaze.
    const tuck=present*(1-.17*recoil);
    w.head.position.set(.04-.029*tuck,1.53-rig.hip-.008-.039*tuck,.073*tuck);
    w.head.rotation.set(.32*tuck,-turn*.28*(1-present),
      T.MathUtils.clamp(frame.elevation,-.2,.22)-lean*(.66+.34*present));
  }
  for(const j of [0,1]){
    const vertical=height-(gait?(j?gait.right:gait.left):0);
    const stance=Math.atan2(j?-spread:spread,vertical);
    const flex=Math.acos(Math.min(1,Math.hypot(vertical,spread)/length));
    w.legs[j]!.rotation.z=flex+stance;
    w.knees[j]!.rotation.z=-2*flex;
    w.boots[j]!.rotation.z=flex-stance;
    const raised=rig.raise-rig.lean+frame.elevation;
    // Both gloves hold the same prop. Only the legs swing in opposition.
    w.arms[j]!.rotation.z=.13*(1-present)+raised*present-.22*bend-.27*stride*(1-present)+.066*recoil;
  }
  if(!frame.burst)return;
  // Follow the baked prop through the kick. Smoke stays at its release
  // point when the figure drops back down. No frame history is needed.
  const {age}=frame.burst;
  const arm=w.arms[1]!;
  const tip=arm.localToWorld(new T.Vector3(rig.reach,rig.lift,rig.offset-arm.position.z)
    .applyAxisAngle(new T.Vector3(0,0,1),-rig.raise));
  const direction=new T.Vector3(Math.cos(rig.raise),-Math.sin(rig.raise),0).transformDirection(arm.matrixWorld);
  return {tip,direction,light:1-ease((age-.055)/.16),...frame.burst};
}

export interface Cover {owner:number;x:number;z:number;concrete:boolean}
// Local forward is +X. Both teams face along X in opposite directions,
// so the long dimension of each fixed barrier is Z (across the view
// from behind the group). No barriers in a saved activity projection.
export function coverLayout(sim:Simulation):Cover[]{
  const result:Cover[]=[];
  const street=town(sim.battle);
  for(const u of sim.units){
    if(u.kind!=='patrol')continue;
    const mark=markFor(sim,u);
    if(mark.independent)continue;
    const stop=pose(sim,u,1);
    const concrete=street||(mark.rank+Number(u.side==='Red')+sim.run)%3===0;
    result.push({owner:u.id,x:stop.x+1.16*Math.cos(stop.yaw),z:stop.z,concrete});
  }
  return result;
}

function sackGeometry(){
  const geometry=new T.SphereGeometry(1,16,10);
  const points=geometry.getAttribute('position');
  const round=(n:number)=>Math.sign(n)*Math.pow(Math.abs(n),.49);
  for(let i=0;i<points.count;i++){
    const x=round(points.getX(i)),y=round(points.getY(i)),z=round(points.getZ(i));
    // Flatten the contact faces, pinch the stitched ends and give each
    // side a slight crease. The depth direction is the short axis.
    points.setXYZ(i,x*(.333-.037*Math.cos(y*5)-.041*z*z),y*(.161-.029*z*z),z*.456);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function coverMesh(pieces:readonly Cover[],snow:boolean,height:(x:number,z:number)=>number){
  const p=new Parts(),bag=sackGeometry();
  const shades=snow?['#938c7e','#aaa699','#b5b1a1','#99998b']:['#947954','#a98e60','#af976e','#887b55'];
  pieces.forEach(({x,z,concrete},i)=>{
    if(concrete){
      for(const dz of [-1.1,1.1]){
        const y=height(x,z+dz);
        p.box('#77756f',x,y+.05,z+dz,.69,.39,2.18);
        p.box('#979890',x,y+.37,z+dz,.59,.28,2.17);
        p.box('#babbb0',x,y+.515,z+dz,.62,.045,2.18);
        for(const sign of [-1,1]){
          p.box('#696c63',x,y+.4,z+dz+sign*.91,.603,.064,.065);
          p.box('#c79e51',x,y+.35,z+dz+sign*.72,.602,.19,.143,.36);
        }
      }
    }
    // Four low courses across the actors, with short caps on the two
    // outside ends. Leave the central sightline clear when kneeling.
    for(let row=concrete?2:0;row<4;row++){
      const stagger=row%2;
      for(let k=0;k<5+stagger;k++){
        const end=stagger&&(k===0||k===5);
        const offset=end?(k===0?-1:1)*1.98:(k-2-stagger*.5)*.88;
        const seed=i*56+row*17+k;
        const y=height(x,z+offset)+.105+row*.258;
        const sack=bag.clone();
        if(end)sack.scale(1,1,.5);
        p.put(sack,snow&&row===3?'#e4e7df':shades[seed%4]!,
          x+.023*Math.sin(seed),y,z+offset,.04*Math.cos(seed),.045*Math.sin(seed),.05*Math.cos(seed*2));
      }
    }
    for(const sign of [-1,1]){
      const edge=z+1.94*sign;
      p.put(bag.clone().scale(1,.7,.58),snow?'#e4e7df':shades[(i+1)%4]!,
        x,height(x,edge)+1.09,edge,.045*sign,.04*sign);
    }
  });
  bag.dispose();
  const mesh=p.mesh();
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.material.roughness=.94;mesh.material.metalness=.01;
  return mesh;
}
