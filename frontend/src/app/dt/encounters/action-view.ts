import { Box3, MathUtils, Vector3 } from 'three';
import { airImpact, airborne, durationOf, naval, pose, town, trajectory, type Kind, type Setting, type Simulation, type Unit } from './battles';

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

// Distances for a 46° vertical lens. Match the size of the subject in frame
// across a foot patrol, an aircraft and a full flight deck.
const trackingDistance:Record<Kind,number>={patrol:5.95,tank:10.6,rover:8.1,transport:8.8,helicopter:12.3,
  fighter:12.8,interceptor:11.8,bomber:19.5,carrier:30,frigate:16.8,cutter:9.7};
// The moving camera can frame a single subject more tightly than Follow.
// Leave room for the patrol, rotor disc and the ends of a long ship.
export const directorDistance=(kind:Kind)=>kind==='patrol'||kind==='helicopter'?.79:
  naval(kind)?.77:airborne(kind)?.71:.73;
const vertical=new Vector3(0,1,0);
export function trackingFrame(kind:Kind,point:{x:number;y:number;z:number},yaw:number,aspect:number,
  angle:number,pitch:number,scale=1){
  const height=kind==='patrol'?.87:kind==='carrier'?2.8:kind==='frigate'?1.75:
    kind==='cutter'?.94:airborne(kind)?.12:1.24;
  const lead=kind==='patrol'?-.8:kind==='tank'?.78:kind==='rover'?.48:0;
  const target=new Vector3(lead,height,0).applyAxisAngle(vertical,yaw);
  target.x+=point.x;target.y+=point.y;target.z+=point.z;
  const distance=trackingDistance[kind]*scale*Math.max(1,Math.min(2.4,1.25/aspect));
  const position=new Vector3(-Math.cos(angle)*Math.cos(pitch),Math.sin(pitch),Math.sin(angle)*Math.cos(pitch))
    .applyAxisAngle(vertical,yaw).multiplyScalar(distance).add(target);
  return {target,position};
}

interface Take {start:number;unit:Unit;impact:boolean}
const takes=new WeakMap<Simulation,Take[]>();

// Edit on the gaps between exchanges. During a rapid volley, stay with a
// participant shared by both events when possible. Always show a loss.
function battleTakes(sim:Simulation){
  const saved=takes.get(sim);
  if(saved)return saved;
  const list:Take[]=[];
  let holdUntil=0;
  for(let i=0;i<sim.events.length;i++){
    const event=sim.events[i]!,previous=sim.events[i-1],next=sim.events[i+1];
    const cut=previous?previous.end+(event.at-previous.end)*(previous.lost?.72:.54):0;
    // Follow a falling aircraft from the same angle through contact.
    if(!event.lost&&event.end<=holdUntil)continue;
    const start=event.lost?cut:Math.max(cut,Math.min(holdUntil,event.at));
    let id=event.lost||event.hit&&list.length%3===2?event.target:event.source;
    if(next&&!event.lost&&!next.lost&&next.at-event.at<1.8){
      if(next.source===event.source||next.target===event.source)id=event.source;
      else if(next.source===event.target||next.target===event.target)id=event.target;
      i++;
    }
    const prior=list.at(-1);
    // Continue the same tracking move if the unit fires twice in succession.
    if(prior?.unit.id===id&&!event.lost&&start-prior.start<4)continue;
    const unit=sim.units[id]!;
    if(event.lost){
      const landing=airImpact(sim,unit);
      holdUntil=landing?landing.at+.8:0;
    }
    list.push({start,unit,impact:event.lost});
  }
  const last=sim.events.at(-1)!;
  const survivor=sim.units.find(u=>u.lost>durationOf(sim));
  const closing=Math.max(last.end+1.8,holdUntil);
  if(survivor&&closing+.7<durationOf(sim))list.push({start:closing,unit:survivor,impact:false});
  takes.set(sim,list);
  return list;
}

function battleFrame(sim:Simulation,t:number,aspect:number){
  const list=battleTakes(sim);
  let index=0;
  while(index+1<list.length&&list[index+1]!.start<=t)index++;
  const {unit,start,impact}=list[index]!;
  const [azimuth,lift]=direction[sim.battle.id];
  const street=town(sim.battle)&&!airborne(unit.kind);
  const end=list[index+1]?.start??durationOf(sim);
  // Move the camera in 3D so the foreground slides past the background.
  // Ease both ends of a take and shorten the travel during quick exchanges.
  const travel=Math.min(1,(end-start)/2.5);
  const phase=MathUtils.smoothstep(t,start,end);
  const sweep=(phase-.5)*travel;
  const push=Math.sin(Math.PI*phase)*travel;
  const flying=airborne(unit.kind);
  const landing=impact&&flying?airImpact(sim,unit):undefined;
  const fall=landing?MathUtils.smoothstep(t,unit.lost,landing.at):0;
  const style=index%3;
  const side=Math.sign(azimuth)*(index%2?-1:1);
  const arc=style===1?-.54:style===2?.66:.45;
  const profile=style===2&&!flying&&unit.kind!=='carrier';
  const angle=side*(street?.31+.2*sweep:profile?1.44+arc*sweep:
    .49+.26*Math.abs(azimuth)+.1*Math.sin(index*1.7)+arc*sweep);
  const pitch=(street?.39:(naval(unit.kind)?.24:flying?.14:.2)+lift*.21)
    +(style===1?.14:-.16)*sweep+.23*fall;
  // Alternate a dolly in, a pullback and a passing arc. Leave space for
  // debris when an impact takes over the frame.
  const scale=impact?1.06+.19*phase:style===0?1.06-.26*sweep-.045*push:
    style===1?1.06+.23*sweep:1.12-.17*push;
  const point=pose(sim,unit,t);
  const distanceScale=scale*directorDistance(unit.kind);
  // At close range the near edge of a deck or a vehicle fills more of the
  // lower frame. Tilt down slightly while keeping the camera at eye level.
  const tilt=naval(unit.kind)?.12:unit.kind==='patrol'?.08:flying?.04:.065;
  point.y+=fall*1.8-trackingDistance[unit.kind]*distanceScale*tilt*Math.cos(pitch);
  return trackingFrame(unit.kind,point,point.yaw,aspect,angle,pitch+tilt,distanceScale);
}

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
  if(sim.battle.elimination)return battleFrame(sim,t,aspect);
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
  // Move through the shot before solving the camera distance. This keeps
  // both ends of the current exchange framed through every arc.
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
