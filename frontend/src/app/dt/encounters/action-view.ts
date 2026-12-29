import { Box3, Vector3 } from 'three';
import { pose, town, trajectory, type Simulation } from './battles';

interface Shot { start:number; points:Vector3[]; centre:Vector3 }
const reel=new WeakMap<Simulation,Shot[]>();

// Group nearby exchanges into stable shots. A seek, replay or variation
// derives the identical camera from the trial and clock, without camera state.
function shots(sim:Simulation){
  const previous=reel.get(sim);
  if(previous)return previous;
  const result:Shot[]=[];
  for(let i=0;i<sim.events.length;i+=3){
    const points:Vector3[]=[];
    for(const event of sim.events.slice(i,i+3)){
      if(sim.battle.domain==='Land'&&!town(sim.battle)){
        // A muzzle or a missed shot can be several metres from the hull.
        // Keep both actors in frame, including while they are moving.
        for(const id of [event.source,event.target])for(const t of [event.at,event.end]){
          const {x,y,z}=pose(sim,sim.units[id]!,t);
          points.push(new Vector3(x,y+1,z));
        }
      }
      for(const f of [0,.25,.5,.75,1]){
        const {x,y,z}=trajectory(sim,event,f);
        points.push(new Vector3(x,y,z));
      }
    }
    const first=sim.events[i]!,last=sim.events[i-1];
    const start=last?last.end+(first.at-last.end)*.65:first.at-.25;
    result.push({start,points,centre:new Box3().setFromPoints(points).getCenter(new Vector3())});
  }
  reel.set(sim,result);
  return result;
}

export function directorFrame(sim:Simulation,t:number,aspect:number,verticalFov:number){
  const list=shots(sim);
  if(!list.length||t<list[0]!.start||t>sim.events.at(-1)!.end+1.6)return;
  let shot=list[0]!;
  for(const item of list){
    if(item.start>t)break;
    shot=item;
  }
  // A narrow phone benefits from a higher angle along the formation.
  const narrow=Math.max(0,Math.min(1,(1.48-aspect)/.72));
  const field=sim.battle.domain==='Land'&&!town(sim.battle);
  const pitch=(town(sim.battle)?.78:field?.54:sim.battle.domain==='Air'?.25:.36)+narrow*.28;
  const yaw=(field?.23:.32)*Math.sin(t*.17)*(1-narrow)+1.16*narrow;
  const back=new Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
  const right=new Vector3(Math.cos(yaw),0,-Math.sin(yaw));
  const up=new Vector3().crossVectors(back,right);
  const dy=Math.tan(verticalFov*Math.PI/360),dx=dy*aspect;
  if(field){
    // Solve both edges of the perspective frustum. The nearer team appears
    // larger, so a centred box wastes room and pushes the camera too far out.
    const horizontal=dx/1.16,vertical=dy/1.18;
    let left=-Infinity,rightEdge=-Infinity,top=-Infinity,bottom=-Infinity;
    const delta=new Vector3();
    for(const point of shot.points){
      delta.subVectors(point,shot.centre);
      const depth=delta.dot(back),x=delta.dot(right),y=delta.dot(up);
      left=Math.max(left,4.6-x+depth*horizontal);
      rightEdge=Math.max(rightEdge,4.6+x+depth*horizontal);
      top=Math.max(top,6.5+y+depth*vertical);
      bottom=Math.max(bottom,3.6-y+depth*vertical);
    }
    const distance=Math.max(25,(left+rightEdge)/2/horizontal,(top+bottom)/2/vertical);
    const centre=Math.max((top-bottom)/2,Math.min(1,distance*vertical-bottom));
    const target=shot.centre.clone().addScaledVector(right,(rightEdge-left)/2)
      .addScaledVector(up,centre);
    return {target,position:back.multiplyScalar(distance).add(target)};
  }
  let distance=32;
  const offset=new Vector3();
  for(const point of shot.points){
    offset.subVectors(point,shot.centre);
    // Fit the participants and the arc, including perspective foreshortening.
    const extent=Math.max((Math.abs(offset.dot(right))+7)/dx,(Math.abs(offset.dot(up))+6)/dy);
    distance=Math.max(distance,offset.dot(back)+extent*1.16);
  }
  return {target:shot.centre.clone(),position:back.multiplyScalar(distance).add(shot.centre)};
}
