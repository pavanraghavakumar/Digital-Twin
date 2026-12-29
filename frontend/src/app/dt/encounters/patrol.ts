import * as T from 'three';
import { type Simulation, type Unit, pose, town } from './battles';
import { type craft, Parts } from './models';
import { markFor } from './staging';

type Walker=ReturnType<typeof craft>['walkers'][number];
export function patrolSize(sim:Simulation,u:Unit):3|4|5 {
  if(u.kind!=='patrol'||markFor(sim,u).independent)return 3;
  return sim.battle.id==='orchard'||(u.id+sim.run)%2===0?5:4;
}

const ease=(t:number)=>t<=0?0:t>=1?1:t*t*(3-2*t);

// A pose depends only on the displayed trial and cursor. Only the lead
// figure has to match the existing exchange origin. The rest take turns
// looking up. No animation can cause a hit or change the game clock.
export function patrolPose(sim:Simulation,u:Unit,t:number,pace:number,index:number,reduced:boolean){
  const phase=u.id*1.89+index*2.4+sim.run*.74;
  let present=0,shelter=0;
  for(const event of sim.events){
    if(event.at>t+.72)break;
    if(event.end<t-.55)continue;
    if(event.source===u.id){
      const start=event.at+(index===0?0:(index%3)*.16);
      present=Math.max(present,ease((t-start+.49)/.44)*ease((event.end+.25-t)/.44));
    }else if(event.target===u.id){
      shelter=Math.max(shelter,ease((t-event.at+.12)/.37)*ease((event.end+.55-t)/.48));
    }
  }
  const peeking=reduced?0:ease((Math.sin(phase+t*(1.23+.12*index))-.2)*1.7);
  const stride=reduced?0:Math.sin(t*(5.35+.18*index)+phase)*.34*pace;
  const duck=(1-ease(pace*1.54))*(1-present)*(1-.9*peeking*(1-shelter));
  const bend=1.24*duck;
  return {stride,bend,present,lean:-.07-.29*duck-.1*pace,
    turn:reduced?0:.13*Math.sin(t*1.8+phase)*(1-present)};
}

export function animateWalker(w:Walker,frame:ReturnType<typeof patrolPose>){
  const {stride,bend,present,lean,turn}=frame;
  // Two equal leg segments. Lower the pelvis by the exact loss in vertical
  // reach, flex each knee and counter-rotate the boot to plant its sole.
  w.root.position.y=.846*(Math.cos(bend)*Math.cos(stride)-1)*w.root.scale.y;
  w.chest.rotation.set(0,turn,lean);
  for(const j of [0,1]){
    const swing=stride*(j?-1:1);
    w.legs[j]!.rotation.z=bend+swing;
    w.knees[j]!.rotation.z=-2*bend;
    w.boots[j]!.rotation.z=bend-swing;
    w.arms[j]!.rotation.z=.13+.23*present-.22*bend-.45*swing;
  }
}

export interface Cover {x:number;z:number;concrete:boolean}
// Place scenery on the margins of the same reserved lanes as the actors.
// Positions use the opening pose only. Trial changes, orders and scrubbing
// must never drag a wall along with a person or move it into a vehicle lane.
export function coverLayout(sim:Simulation):Cover[]{
  const result:Cover[]=[];
  const street=town(sim.battle);
  for(const u of sim.units){
    if(u.kind!=='patrol')continue;
    const mark=markFor(sim,u);
    if(mark.independent)continue;
    const start=pose(sim,u,0).x,side=Math.sign(start);
    const centre=street?mark.road:mark.centre;
    for(let i=0;i<7;i++){
      const x=start-side*(i*5.2-.65);
      if(Math.abs(x)<14)break;
      const edge=(i+u.id+sim.run)%2?1:-1;
      const concrete=street?i%3!==1:sim.battle.id==='outpost'?i%2===0:i%4===3;
      result.push({x,z:centre+edge*(street?2.29:3.04),concrete});
    }
  }
  return result;
}

function sackGeometry(){
  const geometry=new T.SphereGeometry(1,8,5);
  const points=geometry.getAttribute('position');
  const round=(n:number)=>Math.sign(n)*Math.pow(Math.abs(n),.49);
  for(let i=0;i<points.count;i++){
    const x=round(points.getX(i)),y=round(points.getY(i)),z=round(points.getZ(i));
    points.setXYZ(i,x*.464,y*(.161-.03*x*x),z*.274);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function coverMesh(pieces:readonly Cover[],snow:boolean,height:(x:number,z:number)=>number){
  const p=new Parts(),bag=sackGeometry();
  const shades=snow?['#938c7e','#aaa699','#b5b1a1','#99998b']:['#947954','#a98e60','#af976e','#887b55'];
  pieces.forEach(({x,z,concrete},i)=>{
    if(concrete){
      for(const dx of [-.98,.98]){
        const y=height(x+dx,z);
        p.box('#77756f',x+dx,y+.09,z,1.94,.37,.54);
        p.box('#adaea6',x+dx,y+.47,z,1.91,.46,.37);
        p.box('#bdbcb2',x+dx,y+.89,z,1.9,.44,.245);
        p.box(snow?'#e7edf1':'#cbc9bc',x+dx,y+1.11,z,1.91,.04,.254);
        for(const sign of [-1,1]){
          p.box('#726e66',x+dx+sign*.74,y+.92,z,.065,.072,.253);
          p.box('#b88f46',x+dx+sign*.48,y+.57,z,.17,.21,.385,0,0,.42);
        }
      }
    }else{
      for(let row=0;row<5;row++){
        const count=5-row%2;
        for(let k=0;k<count;k++){
          const offset=(k-(count-1)/2)*.892;
          const seed=i*56+row*17+k;
          const y=height(x+offset,z)+.082+row*.257;
          p.put(bag.clone(),snow&&row===4?'#e4e7df':shades[seed%4]!,
            x+offset,y,z+.027*Math.sin(seed),.054*Math.cos(seed),.065*Math.sin(seed),.042*Math.cos(seed*2));
        }
      }
    }
  });
  bag.dispose();
  const mesh=p.mesh();
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.material.roughness=.94;mesh.material.metalness=.01;
  return mesh;
}
