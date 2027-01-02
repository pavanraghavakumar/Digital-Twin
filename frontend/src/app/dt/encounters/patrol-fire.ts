import { airborne, durationOf, pose, town, type Simulation, type Unit } from './battles';
import { patrolFrames, placeInPatrol } from './patrol-rig';
import { markFor } from './staging';

// Supporting fire is part of the animation of an existing exchange. Never
// append to the event stream or feed these gestures into damage or scoring.
interface Volley {
  at:number;
  actors:number[];
  spacing:number;
  point:{x:number;y:number;z:number};
  aim:ReturnType<typeof patrolFrames>;
}
const cache=new WeakMap<Simulation,Map<number,Volley[]>>();
export function patrolFire(sim:Simulation){
  const prior=cache.get(sim);
  if(prior)return prior;
  const result=new Map<number,Volley[]>();
  for(const u of sim.units){
    if(u.kind!=='patrol'||markFor(sim,u).independent)continue;
    const volleys:Volley[]=[];
    const primary=sim.events.filter(e=>e.source===u.id);
    let ready=1;
    for(const [i,event] of sim.events.entries()){
      if(event.source===u.id)continue;
      const incoming=sim.units[event.source]!.side!==u.side;
      const other=sim.units[incoming?event.source:event.target]!;
      // A group ducks first on receiving fire. Teams react at different
      // points in the exchange and take turns rising above the barrier.
      const beat=(sim.run+u.id*5+i*7)%11;
      const at=(event.target===u.id?event.end+.93:event.at+(incoming?.54:.14))+.043*beat;
      if(at<ready||airborne(other.kind)||at+.94>=Math.min(u.lost,other.lost,durationOf(sim)))continue;
      if(primary.some(e=>at>e.at-2.1&&at<e.at+2.32))continue;
      const from=pose(sim,u,at),to=pose(sim,other,at);
      if(from.pace>0)continue;
      to.y+=1.24;
      const aim=patrolFrames(u.id,from,to);
      const flank=beat%2?1:2;
      // Leave the rear rank low when a diagonal turn would put a prop
      // through the soldier in front. The outer pair have a clear line.
      const middle=Math.abs(aim[0]!.turn)<.31?3+volleys.length%2:0;
      const actors=beat%3===0?[middle,flank,3-flank]:[flank,middle];
      volleys.push({at,actors,aim,point:to,spacing:.24+.009*beat});
      ready=at+2.24+.09*beat;
    }
    if(volleys.length)result.set(u.id,volleys);
  }
  cache.set(sim,result);
  return result;
}

// The lead group remains at its recorded marker. The trailing figures can
// run around either end of its fixed wall, without leaving the group's lane.
const smooth=(n:number,a:number,b:number)=>{
  const f=Math.min(1,Math.max(0,(n-a)/(b-a)));
  return f*f*(3-2*f);
};
const mix=(a:number,b:number,f:number)=>a+(b-a)*f;
export function patrolRun(sim:Simulation,u:Unit,index:number,t:number){
  const mark=markFor(sim,u),street=town(sim.battle);
  if(index<5||mark.independent||!sim.events.length||street&&mark.count>5)return;
  const seed=(u.id*3+sim.run)%5;
  // On a paved lane the near shoulder is only 2.85 units from the centre.
  // Send one figure at a time around the inside end, in mirrored local space.
  const side=street?1:index===5?-1:index===6?1:seed%2?1:-1;
  const order=street?(index===6?0:index===7?1:2):index-5;
  const start=1.65+seed*.24+order*(street?1.91:1.27);
  const time=t-start;
  if(time<=0)return;
  const home=placeInPatrol(u.id,index),lane=side*(3.16+.09*(seed%3));
  const exit=street?1.05+order*.27:1.03;
  const first=order===0?6.6:order===1?5.25:3.68;
  const rest=side*(order===2?1.19:order===0?3.04:street?1.52:2.87);
  const next=sim.battle.seconds*(.22+.037*order)+seed*.71;
  const last=sim.battle.seconds*(.54+.046*order)+seed*.87;
  const course=(s:number)=>{
    const enter=smooth(s,0,exit),forward=smooth(s,exit-.16,exit+2.6);
    const second=smooth(s,next,next+2.16),third=smooth(s,last,last+1.54);
    const late=sim.finish?Math.max(0,s-sim.battle.seconds-seed*2.4-order*3.6):0;
    const stepUp=1.93*smooth(late,0,1.8)+1.54*smooth(late,23,24.5)+1.42*smooth(late,47,48.8);
    const x=mix(home.x,first,forward)+second*(4.47-order*.35)+third*2.54+stepUp
      -.33*smooth(s,0,.27)*(1-forward);
    const z=mix(mix(home.z,lane,enter),rest,smooth(x,2.42,first))
      +side*(third-second)*(order===0?.82:.53);
    return {x,z};
  };
  const here=course(time),ahead=course(time+.04),prev=course(time-.04);
  const dx=ahead.x-prev.x,dz=ahead.z-prev.z;
  const pace=Math.min(1,Math.hypot(dx,dz)/.18);
  const yaw=-Math.atan2(dz,Math.max(.0001,dx))*smooth(pace,0,.48);
  const step=(here.x-home.x+Math.abs(here.z-home.z))*4.25+index;
  return {...here,pace,yaw,step};
}
