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
          // Reserve the whole turn, including the rotor disk, beyond
          // the outer lane in a straight-down view.
          const team=sim.units.filter(v=>v.side===actor.side);
          const ground=team.filter(v=>group(v.kind)==='ground').length;
          const channel=team.filter(v=>group(v.kind)==='surface').reduce((sum,v)=>sum+berth(v.kind),0);
          const street=sim.battle.id==='town'||sim.battle.id==='station';
          const edge=ground?(street?34.65:2.5+(ground-1)*4.5):channel;
          centre=(rank%2?1:-1)*(edge+(street?16.5:20));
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

// Chapter shares always sum to one. Changing the timing leaves the same
// reserved lane, final stop and exchange windows available to each actor.
const journey={
  steady:[.45,.25,.18,.12], late:[.13,.17,.46,.24],
  early:[.54,.25,.13,.08], split:[.34,.11,.15,.40],
  crossing:[.18,.46,.25,.11], passage:[.24,.23,.23,.30],
} as const;
function pacing(sim:Simulation,u:Unit){
  const {rank}=markFor(sim,u);
  switch(sim.battle.id){
    case 'ridge': return u.kind==='transport'?journey.passage:journey.early;
    case 'town': return rank%2?journey.split:journey.crossing;
    case 'pass': return journey.late;
    case 'orchard': return journey.late;
    case 'station': return u.kind==='rover'?journey.early:journey.passage;
    case 'mesa': return rank%2?journey.late:journey.early;
    case 'snow': return u.kind==='transport'?journey.split:journey.crossing;
    case 'outpost': return u.kind==='transport'?journey.late:journey.split;
    case 'strait': return u.kind==='carrier'?journey.passage:journey.early;
    case 'isles': return rank%2?journey.late:journey.crossing;
    case 'storm': return journey.split;
    case 'harbour': return journey.crossing;
    case 'reef': return journey.passage;
    case 'fog': return journey.split;
    case 'narrows': return rank%2?journey.early:journey.split;
    case 'flagship': return u.kind==='carrier'?journey.early:journey.late;
    default:return journey.steady;
  }
}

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
  const shares=pacing(sim,u);
  const tempo=type==='surface'?(u.kind==='cutter'?.97:1.32):
    u.kind==='rover'?.79:u.kind==='transport'?1.13:1;
  let from=0;
  for(const [i,phase] of sim.phases.entries()){
    const choice=u.side==='Blue'?phase.blue:phase.red;
    const share=shares[i]!*(choice===0?1:choice===1?.74:.56)*(sim.finish?.at ? .74 : 1);
    // Ships need a longer run-in. Patrols and vehicles move in staggered
    // bursts. Leave a real hold at the end of each chapter.
    const duration=tempo*(i===0?6.4:4.1)+offset;
    const limit=phase.at+length*.78;
    const delay=shares===journey.late?1.6:shares===journey.split?.85:0;
    let start=phase.at+(i===0?delay*offset:.45+offset*1.85),remaining=duration;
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
  // Keep some of each original lane for late movement. A survivor uses
  // staggered windows between its exchanges, always inside its own lane.
  if(sim.finish){
    const until=Math.min(u.lost,sim.finish.at);
    let ready=sim.battle.seconds+offset*6;
    const shift=(end:number)=>{
      const span=Math.min(tempo*3.2,end-ready);
      if(span<1.12||from>=1)return;
      const distance=Math.min(1-from,.078*span/(tempo*3.2));
      legs.push({start:ready,stop:ready+span,from,distance});
      from+=distance;
      ready+=span+8+offset*7;
    };
    for(const event of involved){
      if(event.at<sim.battle.seconds)continue;
      while(ready+1.45<event.at&&from<1)shift(event.at-.32);
      ready=Math.max(ready,event.end+.68);
    }
    while(ready+1.13<until&&from<1)shift(until);
  }
  byUnit.set(u.id,legs);
  return legs;
}

export function advanceAt(sim:Simulation,u:Unit,t:number){
  // Practice squads take a short step up to a fixed barrier. Even the
  // earliest exchange (1.1 s) occurs after their feet have settled. Keep
  // this in the shared cursor so the blueprint and 3D view always agree.
  if(u.kind==='patrol'){
    const f=Math.max(0,Math.min(1,t/(.69+.025*(u.id%4))));
    return {progress:f*f*(3-2*f),pace:4*f*(1-f)};
  }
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

// Each helicopter flies its own circuit. The cursor is the only time input:
// no convoy orders, chapter boundaries, shot windows or frame-to-frame state.
// The smooth run-in and run-out make a short hover possible without a jump.
export function rotorPath(sim:Simulation,u:Unit,t:number,phase:number){
  const {centre,rank}=markFor(sim,u);
  const side=u.side==='Blue'?1:-1;
  const seed=phase+2.4*u.id+.71*side;
  const period=19+2.6*Math.sin(seed)+1.2*Math.cos(seed*.73);
  const hover=1.25+.45*Math.cos(seed*1.73);
  const duration=period-hover,ramp=1.5;
  const clock=t+period*(.12+.66*((phase*.137+u.id*.61803399)%1));
  const cycle=Math.floor(clock/period),local=clock-period*cycle;
  const elapsed=Math.min(duration,local),left=duration-elapsed;
  const pace=Math.min(1,elapsed/ramp,left/ramp);
  const distance=elapsed<ramp?elapsed**2/(2*ramp):
    left<ramp?duration-ramp-left**2/(2*ramp):elapsed-ramp/2;
  const direction=side*(rank%2?-1:1);
  const a=seed+direction*2*Math.PI*(cycle+distance/(duration-ramp));
  const street=sim.battle.id==='town'||sim.battle.id==='station';
  const width=14+1.6*Math.sin(seed),depth=street?4.5:7.6+.9*Math.cos(seed);
  // Two unequal bends and a slower drift vary successive passes. A pilot
  // stays on their own side even at the nearest point of the turn.
  const drift=.62*a+.37*seed;
  const x=-side*(32+width*Math.cos(a)+1.8*Math.sin(drift));
  const z=centre+depth*Math.sin(a)+.8*Math.cos(drift);
  const dx=side*(width*Math.sin(a)-1.8*.62*Math.cos(drift));
  const dz=depth*Math.cos(a)-.8*.62*Math.sin(drift);
  const yaw=Math.atan2(-dz*direction,dx*direction);
  const climb=t*(.35+.06*Math.sin(seed))+seed;
  const y=(street?19:14)+2.2*Math.sin(climb)+.45*Math.sin(t*1.1+seed);
  const speed=Math.hypot(dx,dz)*2*Math.PI/(duration-ramp)*pace;
  const bank=-side*direction*pace*(.11+.18*Math.cos(a)**2);
  const pitch=-.029*speed+.04*Math.cos(climb);
  return {x,y,z,yaw,bank,pitch,pace};
}

const flightTempo={
  canyon:{speed:.175,swing:.16},escort:{speed:.103,swing:.055},
  sunset:{speed:.137,swing:.11},glacier:{speed:.154,swing:.11},
  runway:{speed:.168,swing:.11},moon:{speed:.121,swing:.11},
  coast:{speed:.143,swing:.11},breakaway:{speed:.132,swing:.038},
};

// A loop is a sum of circular or elliptical sweeps. Each term contributes
// its tangent and curvature too, so seeking never needs a previous frame.
function libraryFlight(id:keyof typeof flightTempo,sim:Simulation,u:Unit,t:number,deck:number,phase:number){
  const {rank,count}=markFor(sim,u),side=u.side==='Blue'?1:-1;
  const heavy=u.kind==='bomber',fast=u.kind==='interceptor';
  const seed=phase+rank*1.72+side*.6;
  // Leave a gap on the figure eight. Opposite slots would reach the
  // crossing simultaneously, even with the two teams at separate heights.
  const slots=id==='breakaway'?5:count;
  const {speed,swing}=flightTempo[id];
  const beat=heavy?.12:fast?.29:.21;
  const a=t*speed*side+phase*.39+side*.57+rank*2*Math.PI/slots+swing*Math.sin(t*beat+seed);
  const rate=speed*side+swing*beat*Math.cos(t*beat+seed);
  const spread=(heavy?2:fast?-1:0)+Math.cos(seed);
  let x=-side*6,z=1.4*Math.sin(seed),dx=0,dz=0,ddx=0,ddz=0;
  function sweep(n:number,xCos:number,zSin:number,xSin=0,zCos=0){
    const c=Math.cos(n*a),s=Math.sin(n*a);
    const along=xCos*c+xSin*s,across=zSin*s+zCos*c;
    x+=along; z+=across;
    dx+=n*(xSin*c-xCos*s); dz+=n*(zSin*c-zCos*s);
    ddx-=n*n*along; ddz-=n*n*across;
  }
  let climb:number,cycles:number;
  switch(id){
    case 'canyon': // Weave through the valley and rise out of each bend.
      sweep(1,43+spread,21);
      sweep(3,0,0,0,7*side);
      cycles=2; climb=cycles*a+seed*.35;
      break;
    case 'escort': // Long, shallow arcs across the clouds.
      sweep(1,48+spread,30,0,6*side);
      cycles=.68; climb=cycles*a+seed;
      break;
    case 'sunset': // Two diagonal circuits, rising towards opposite horizons.
      sweep(1,43+spread,23,-11*side,19*side);
      cycles=1; climb=a+side*Math.PI/2;
      break;
    case 'glacier': // Rounded triangle with a climb at each of three peaks.
      sweep(1,35+spread,29);
      sweep(2,7,-7);
      cycles=3; climb=cycles*a+Math.PI/2;
      break;
    case 'runway': // Straighten the long passes and lift at both ends.
      sweep(1,45+spread,17);
      sweep(3,-3,2);
      cycles=2; climb=cycles*a+Math.PI/2;
      break;
    case 'moon': // A slow orbit whose centre drifts between laps.
      sweep(1,32+spread,28);
      sweep(.44,10,8);
      cycles=1.45; climb=cycles*a+seed;
      break;
    case 'coast': // Follow the shoreline, then bow out over the water.
      sweep(1,24+spread,34);
      sweep(2,9*side,0);
      cycles=1.75; climb=cycles*a+seed;
      break;
    case 'breakaway': // Reverse bank between the lobes of a figure eight.
      sweep(1,41+spread,0);
      sweep(2,0,26);
      cycles=1; climb=a;
  }
  const lift=heavy?1.8:fast?4.1:3.4;
  const y=deck+(side<0?21:0)+lift*Math.sin(climb);
  const yaw=Math.atan2(-dz*rate,dx*rate);
  const horizontal=Math.hypot(dx,dz)*Math.abs(rate);
  const pitch=Math.atan2(lift*cycles*rate*Math.cos(climb),horizontal);
  const turn=(dx*ddz-dz*ddx)*rate**3/horizontal;
  const bank=.64*Math.tanh(turn/(heavy?4.2:2.6));
  return {x,y,z,yaw,pitch,bank};
}

export function flightPath(sim:Simulation,u:Unit,t:number,deck:number,phase:number){
  const b=sim.battle;
  if(b.domain==='Air'&&b.practiceSeed===undefined&&b.id in flightTempo){
    return libraryFlight(b.id as keyof typeof flightTempo,sim,u,t,deck,phase);
  }
  // Preserve authored practice and carrier scene motion.
  const {rank:k,count}=markFor(sim,u);
  const side=u.side==='Blue'?1:-1;
  const heavy=u.kind==='bomber',fast=u.kind==='interceptor';
  const speed=(b.id==='canyon'?.171:b.id==='escort'?.11:b.id==='moon'?.123:
    b.id==='glacier'?.157:b.id==='breakaway'?.146:b.id==='runway'?.165:.135)*side;
  const seed=phase+k*1.72+side*.6;
  const rx=(b.id==='escort'?49:b.id==='sunset'?46:42)+(heavy?3:fast?-2:0)+1.5*Math.cos(seed);
  const rz=(b.id==='canyon'?27:b.id==='sunset'?25:b.id==='coast'?34:
    b.id==='runway'?23:b.id==='moon'?32:30)+2.4*Math.sin(seed);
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
