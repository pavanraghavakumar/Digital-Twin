import { Box3, Vector3 } from 'three';
import { airborne, naval, pose, town, trajectory, type Kind, type Setting, type Simulation, type Unit } from './battles';

// The opener follows the objective unit. Between chapters, follow other
// participants in this trial only while the previous exchange has settled.
type Direction=[azimuth:number, lift:number, second:Kind, third:Kind, fourth:Kind];
const direction:Record<Setting,Direction>={
  ridge:[.93,.38,'helicopter','rover','patrol'],
  town:[-.24,.28,'patrol','helicopter','rover'],
  pass:[1.14,.24,'rover','helicopter','tank'],
  orchard:[.34,.32,'rover','tank','patrol'],
  station:[.18,.66,'patrol','tank','rover'],
  mesa:[-1.07,.41,'rover','helicopter','tank'],
  snow:[-.54,.85,'patrol','helicopter','rover'],
  outpost:[-1.02,.52,'helicopter','transport','rover'],
  strait:[.59,.52,'frigate','fighter','carrier'],
  isles:[-1.2,.32,'helicopter','frigate','cutter'],
  storm:[-.54,.24,'cutter','helicopter','frigate'],
  harbour:[.35,.68,'frigate','cutter','helicopter'],
  reef:[1.04,.76,'helicopter','cutter','frigate'],
  fog:[-.93,.29,'frigate','helicopter','cutter'],
  narrows:[.18,.24,'frigate','cutter','cutter'],
  flagship:[-1.12,.4,'fighter','frigate','helicopter'],
  canyon:[.28,.2,'fighter','interceptor','fighter'],
  escort:[-.9,.31,'interceptor','fighter','bomber'],
  sunset:[1.29,.17,'interceptor','fighter','interceptor'],
  glacier:[-.48,.76,'interceptor','fighter','interceptor'],
  runway:[-.78,.53,'fighter','interceptor','helicopter'],
  moon:[.84,.44,'fighter','interceptor','interceptor'],
  coast:[-.28,.28,'fighter','helicopter','interceptor'],
  breakaway:[.39,.66,'interceptor','fighter','bomber'],
};
const range:Record<Kind,number>={patrol:7.4,tank:13,rover:11,transport:12,helicopter:16,
  fighter:15,interceptor:15,bomber:23,carrier:40,frigate:23,cutter:14};
interface Shot { start:number; points:Vector3[]; centre:Vector3; index:number }
interface Cutaway { start:number; end:number; unit:Unit; chapter:number }
const reel=new WeakMap<Simulation,{action:Shot[]; close:Cutaway[]}>();

function cutaways(sim:Simulation){
  const b=sim.battle,style=direction[b.id];
  const close:Cutaway[]=[];
  for(const [i,phase] of sim.phases.entries()){
    const next=sim.events.findIndex(e=>e.at>=phase.at);
    const first=sim.events[next];
    if(!first||first.at>=phase.at+b.seconds/4)continue;
    const start=Math.max(0,first.at-4.6,(sim.events[next-1]?.end??-1)+.7);
    const end=first.at-.12;
    if(end-start<(i===0?.7:1.8))continue;
    const kind=i===0?b.key:style[i+1];
    const unit=sim.units.find(u=>u.lost>end&&u.kind===kind)??
      sim.units.find(u=>u.lost>end&&u.kind===b.key)??sim.units[first.source];
    if(unit&&unit.lost>end)close.push({start,end,unit,chapter:i});
  }
  // A short trial may run out of exchanges well before the clock ends.
  // Keep following a survivor instead of cutting back to a lost participant.
  const last=sim.events.at(-1);
  const survivor=sim.units.find(u=>u.lost>b.seconds&&u.kind===b.key)??sim.units.find(u=>u.lost>b.seconds);
  if(last&&survivor&&last.end+1.6<b.seconds){
    close.push({start:last.end+1.6,end:b.seconds+.01,unit:survivor,chapter:4});
  }
  return close;
}

function followShot(sim:Simulation,shot:Cutaway,t:number,aspect:number){
  const {unit,chapter}=shot,kind=unit.kind;
  const {x,y,z,yaw}=pose(sim,unit,t);
  const [azimuth,lift]=direction[sim.battle.id];
  const progress=(t-shot.start)/(shot.end-shot.start);
  const street=town(sim.battle)&&!airborne(kind);
  const angle=(chapter%2?-azimuth:azimuth)+(progress-.5)*(street?.12:.32);
  const aim=kind==='patrol'?.96:kind==='carrier'?2.75:naval(kind)?1.65:airborne(kind)?.15:1.24;
  const distance=range[kind]*(1.08-.1*progress)*Math.max(1,Math.min(2.4,1.34/aspect));
  const target=new Vector3(x,y+aim,z);
  const position=new Vector3(-Math.cos(angle),lift,Math.sin(angle))
    .applyAxisAngle(new Vector3(0,1,0),yaw).multiplyScalar(distance).add(target);
  return {target,position};
}

// Group nearby exchanges into stable shots. A seek, replay or variation
// derives the identical camera from the trial and clock, without camera state.
function shots(sim:Simulation){
  const previous=reel.get(sim);
  if(previous)return previous;
  const result:Shot[]=[];
  for(let i=0;i<sim.events.length;){
    const first=sim.events[i]!,last=sim.events[i-1];
    // Keep one angle through nearby exchanges without framing unrelated
    // participants from the next chapter or cutting during an impact.
    const boundary=(Math.floor(first.at*4/sim.battle.seconds)+1)*sim.battle.seconds/4;
    const group=sim.events.slice(i,i+3).filter(e=>e.at<boundary&&e.at-first.at<3.4);
    i+=group.length;
    const points:Vector3[]=[];
    for(const event of group){
      // The projectile alone doesn't describe the movement of a ship or
      // aircraft. Fit both participants through the exchange, even on a miss.
      for(const id of [event.source,event.target])for(const t of [event.at,(event.at+event.end)/2,event.end]){
        const {x,y,z}=pose(sim,sim.units[id]!,t);
        points.push(new Vector3(x,y+1,z));
      }
      for(const f of [0,.25,.5,.75,1]){
        const {x,y,z}=trajectory(sim,event,f);
        points.push(new Vector3(x,y,z));
      }
    }
    const start=last?last.end+(first.at-last.end)*.65:first.at-.25;
    result.push({start,points,index:result.length,centre:new Box3().setFromPoints(points).getCenter(new Vector3())});
  }
  const frames={action:result,close:cutaways(sim)};
  reel.set(sim,frames);
  return frames;
}

export function directorFrame(sim:Simulation,t:number,aspect:number,verticalFov:number){
  if(!sim.events.length)return;
  const {action:list,close}=shots(sim);
  const subject=close.find(s=>t>=s.start&&t<s.end);
  if(subject)return followShot(sim,subject,t,aspect);
  if(!list.length||t<list[0]!.start||t>sim.events.at(-1)!.end+1.6)return;
  let shot=list[0]!;
  for(const item of list){
    if(item.start>t)break;
    shot=item;
  }
  // A narrow phone benefits from a higher angle along the formation.
  const narrow=Math.max(0,Math.min(1,(1.48-aspect)/.72));
  const field=sim.battle.domain==='Land'&&!town(sim.battle);
  const [angle,lift]=direction[sim.battle.id];
  const beat=angle+shot.index*1.47;
  const pitch=(town(sim.battle)?.83:field?.48:sim.battle.domain==='Air'?.21:.31)
    +.17*(lift-.4)+.084*Math.sin(beat)+narrow*.28;
  const yaw=(.58*Math.sin(beat)+.18*Math.sin(t*.19+angle))*(1-narrow)+1.16*narrow;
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
