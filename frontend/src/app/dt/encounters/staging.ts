import type { Kind, Simulation, Unit } from './battles';

type Group='air'|'rotor'|'surface'|'ground';
function group(kind:Kind):Group{
  switch(kind){
    case 'interceptor':case 'fighter':case 'bomber':return 'air';
    case 'helicopter':return 'rotor';
    case 'frigate':case 'cutter':case 'carrier':return 'surface';
    default:return 'ground';
  }
}

// Include side fittings, the turn of the hull and space for the wake. The
// carrier's flight deck must never use a cutter-sized strip of water.
function berth(kind:Kind){
  return kind==='carrier'?7.6:kind==='frigate'?3.85:2.75;
}
interface Mark {rank:number; count:number; centre:number; road:number; independent:boolean}
const layouts=new WeakMap<Simulation,Mark[]>();

// Staging belongs to a scene, independent of losses or the playback cursor.
// Reserving the full route of a stopped actor prevents the next actor passing
// through it. A projection can have one clock per model, even during waits.
export function markFor(sim:Simulation,u:Unit){
  let marks=layouts.get(sim);
  if(!marks){
    const independent=!sim.units.some(actor=>actor.side==='Red');
    marks=sim.units.map(actor=>{
      const type=group(actor.kind),blue=actor.side==='Blue',sign=blue?-1:1;
      const peers=sim.units.filter(v=>v.side===actor.side&&group(v.kind)===type);
      const rank=peers.indexOf(actor),count=peers.length;
      let centre=0,road=0;
      if(type==='surface'){
        // The fleets now stop on opposite sides of the scene, so each
        // formation can use the width of the channel without interleaving.
        const start=-peers.reduce((n,v)=>n+berth(v.kind),0);
        centre=sign*(start+peers.slice(0,rank).reduce((n,v)=>n+2*berth(v.kind),0)+berth(actor.kind));
      }else if(type==='ground'){
        centre=(rank-(count-1)/2)*9+(independent?0:sign*2.5);
        const street=(rank%5)-Math.floor(Math.min(5,count)/2);
        road=street*16+sign*(rank<5?2.65:-2.65);
      }else if(type==='rotor'){
        centre=(rank-(count-1)/2)*18;
        if(!independent){
          // Hover beyond the outer lane, so even a straight-down camera
          // keeps the rotor separate from the vehicles and hulls below.
          const team=sim.units.filter(v=>v.side===actor.side);
          const ground=team.filter(v=>group(v.kind)==='ground').length;
          const channel=team.filter(v=>group(v.kind)==='surface').reduce((sum,v)=>sum+berth(v.kind),0);
          const street=sim.battle.id==='town'||sim.battle.id==='station';
          const edge=ground?(street?34.65:2.5+(ground-1)*4.5):channel;
          if(edge>0)centre=(rank%2?1:-1)*(edge+13);
        }
      }
      return {rank,count,centre,road,independent};
    });
    layouts.set(sim,marks);
  }
  return marks[u.id]!;
}

interface Leg { start:number; stop:number; from:number; distance:number }
const routes=new WeakMap<Simulation,Map<number,Leg[]>>();

// Time windows are taken from the chosen trial, never from the order in which
// frames are drawn. A later chapter cannot change a completed manoeuvre.
function route(sim:Simulation,u:Unit){
  let byUnit=routes.get(sim);
  if(!byUnit){byUnit=new Map();routes.set(sim,byUnit);}
  const previous=byUnit.get(u.id);
  if(previous)return previous;
  const legs:Leg[]=[];
  const type=group(u.kind),length=sim.battle.seconds/4;
  const offset=(u.id*7+sim.run*3)%11/11;
  const involved=sim.events.filter(e=>e.source===u.id||e.target===u.id);
  let from=0;
  for(const [i,phase] of sim.phases.entries()){
    const choice=u.side==='Blue'?phase.blue:phase.red;
    const share=[.45,.25,.18,.12][i]!*(choice===0?1:choice===1?.74:.56);
    // Ships need a longer run-in. Patrols and vehicles move in staggered
    // bursts. Leave a real hold at the end of each chapter.
    const duration=(type==='surface'?1.32:type==='rotor'?.88:1)*(i===0?6.4:4.1)+offset;
    const limit=phase.at+length*.78;
    let start=phase.at+(i===0?0:.45+offset*1.85),remaining=duration;
    const advanceUntil=(end:number)=>{
      const dt=Math.min(limit-start,end-start,remaining);
      if(dt<(start===0?.6:1.2))return;
      const distance=share*dt/duration;
      legs.push({start,stop:start+dt,from,distance});
      from+=distance;
      remaining-=dt;
    };
    for(const e of involved){
      if(e.at<phase.at)continue;
      if(e.at>=phase.at+length)break;
      advanceUntil(e.at-.32);
      start=Math.max(start,e.end+.68);
    }
    advanceUntil(limit);
  }
  byUnit.set(u.id,legs);
  return legs;
}

export function advanceAt(sim:Simulation,u:Unit,t:number){
  const legs=route(sim,u);
  for(let i=legs.length-1;i>=0;i--){
    const leg=legs[i]!;
    if(t<leg.start)continue;
    if(t>=leg.stop)return {progress:leg.from+leg.distance,pace:0};
    const f=(t-leg.start)/(leg.stop-leg.start);
    return {progress:leg.from+leg.distance*f*f*(3-2*f),pace:4*f*(1-f)};
  }
  return {progress:0,pace:0};
}

// Different bends, climb cycles and turn rates within a formation. Bounded
// phase offsets keep neighbours apart, with separate heights for the two teams.
export function flightPath(sim:Simulation,u:Unit,t:number,deck:number,phase:number){
  const b=sim.battle,{rank:k,count}=markFor(sim,u);
  const side=u.side==='Blue'?1:-1;
  const heavy=u.kind==='bomber',fast=u.kind==='interceptor';
  const speed=(b.id==='canyon'?.171:b.id==='escort'?.11:.135)*side;
  const seed=phase+k*1.72+side*.6;
  const rx=(b.id==='escort'?49:b.id==='sunset'?46:42)+(heavy?3:fast?-2:0)+1.5*Math.cos(seed);
  const rz=(b.id==='canyon'?27:30)+2.4*Math.sin(seed);
  const bend=side*4.2+1.4*Math.sin(seed);
  const wave=fast?.28:.19;
  const wobble=t*wave+seed;
  const a=t*speed+phase*.39+side*.57+k*2*Math.PI/count+.135*Math.sin(wobble);
  const rate=speed+.135*wave*Math.cos(wobble);
  const sin=Math.sin(a),cos=Math.cos(a);
  const x=rx*cos-side*7+1.4*Math.sin(seed);
  const z=rz*sin+bend*Math.cos(2*a+side*.7);
  const dx=-rx*sin,dz=rz*cos-2*bend*Math.sin(2*a+side*.7);
  const ddx=-rx*cos,ddz=-rz*sin-4*bend*Math.cos(2*a+side*.7);
  const climbRate=heavy?.115:fast?.28:.2;
  const climb=climbRate*t+seed,amplitude=heavy?1.85:fast?4.1:3;
  const y=deck+(side<0?21:0)+amplitude*Math.sin(climb);
  const yaw=Math.atan2(-dz*rate,dx*rate);
  const horizontal=Math.hypot(dx,dz)*Math.abs(rate);
  const pitch=Math.atan2(amplitude*climbRate*Math.cos(climb),horizontal);
  const roll=Math.atan2((dx*ddz-dz*ddx)*rate**3,2.5*horizontal);
  return {x,y,z,yaw,pitch,bank:Math.min(.64,Math.max(-.64,roll))};
}
