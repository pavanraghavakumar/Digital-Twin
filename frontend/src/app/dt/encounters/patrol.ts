import * as T from 'three';
import { type Simulation, type Unit, patrolExchange, pose, town } from './battles';
import { type craft, Parts } from './models';
import { rig, supportBeat } from './patrol-rig';
import { markFor } from './staging';

type Walker=ReturnType<typeof craft>['walkers'][number];
export function patrolSize(sim:Simulation,u:Unit):3|4|5 {
  if(u.kind!=='patrol'||markFor(sim,u).independent)return 3;
  return sim.battle.id==='orchard'||(u.id+sim.run)%2===0?5:4;
}

const ease=(t:number)=>t<=0?0:t>=1?1:t*t*(3-2*t);

// Drive the gesture from the same event as the trace. Lead and supporting
// actors move on different beats, returning to cover between exchanges.
export function patrolPose(sim:Simulation,u:Unit,t:number,pace:number,index:number,reduced:boolean){
  const phase=u.id*1.89+index*2.4+sim.run*.74;
  let present=0,shelter=0,recoil=0,heading=0,elevation=0;
  for(const event of sim.events){
    if(event.at>t+.94)break;
    if(event.end<t-1.7)continue;
    if(event.source===u.id){
      const age=t-event.at;
      shelter=Math.max(shelter,ease((age-.51)/.43)*ease((1.69-age)/.47));
      const frames=patrolExchange(sim,event);
      if(!frames)continue;
      const support=supportBeat(frames[0]!.turn);
      if(index!==0&&index!==support.index)continue;
      const lag=index===0?0:support.delay;
      // Keep both poses through Next exchange, including rounding to 0.1s.
      const hold=.62*(event.end-event.at)+.05;
      const raised=ease((age+.94-lag)/.64)*(1-ease((age-hold)/(.99-hold)));
      if(raised>present){
        present=raised;
        heading=frames[index]!.turn;
        elevation=frames[index]!.elevation;
      }
      const kick=(age-lag)/(index===0?.28:.20);
      if(!reduced&&kick>0&&kick<1)recoil=Math.sin(Math.sqrt(kick)*Math.PI);
    }else if(event.target===u.id){
      shelter=Math.max(shelter,ease((t-event.at+.18)/.43)*ease((event.end+.71-t)/.54));
    }
  }
  // Rest with a knee down and a visible helmet. Stagger small changes of
  // weight between actors without inventing firing events during quiet gaps.
  const scan=reduced?0:ease((Math.sin(phase+t*(.94+.09*index))-.42)/.58);
  const breathing=reduced?0:.024*Math.sin(phase+t*(1.23+.12*index));
  const stride=reduced?0:Math.sin(t*(5.35+.18*index)+phase)*.34*pace;
  const duck=(1-ease(pace*1.54))*(1-present);
  const rest=1.05-.25*scan;
  const bend=(rest+(1.31-rest)*shelter)*duck;
  return {stride,bend,present,recoil,elevation:elevation*present,
    lean:rig.lean-(.23+.19*shelter-.07*scan+breathing)*duck-.1*pace+.096*recoil,
    turn:heading*present+(reduced?0:.17*Math.sin(t*1.8+phase)*(1-present))};
}

export function animateWalker(w:Walker,frame:ReturnType<typeof patrolPose>){
  const {stride,bend,present,lean,turn,recoil}=frame;
  // Stagger the feet so the rear knee drops while the forward knee stays
  // upright. Solve the flexion of two equal segments for the same hip
  // height on either side. Both soles remain on the floor.
  const offset=Math.min(bend*.54,(1.46-bend)*.84);
  w.root.position.y=.846*(Math.cos(bend)*Math.cos(stride)-1)*w.root.scale.y;
  w.chest.rotation.set(0,turn,lean);
  for(const j of [0,1]){
    const swing=stride*(j?-1:1);
    const stance=(j?-offset:offset)+swing;
    const flex=Math.acos(Math.min(1,Math.cos(bend)*Math.cos(stride)/Math.cos(stance)));
    w.legs[j]!.rotation.z=flex+stance;
    w.knees[j]!.rotation.z=-2*flex;
    w.boots[j]!.rotation.z=flex-stance;
    const raised=rig.raise-rig.lean+frame.elevation;
    w.arms[j]!.rotation.z=.13*(1-present)+raised*present-.22*bend-.45*swing+.066*recoil;
  }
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
