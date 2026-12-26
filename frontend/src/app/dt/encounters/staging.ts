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
        const start=independent?-peers.reduce((n,v)=>n+berth(v.kind),0):1.75;
        centre=sign*(start+peers.slice(0,rank).reduce((n,v)=>n+2*berth(v.kind),0)+berth(actor.kind));
      }else if(type==='ground'){
        centre=independent?(rank-(count-1)/2)*9:sign*(3.55+rank*6.6);
        const street=(rank%5)-Math.floor(Math.min(5,count)/2);
        road=street*16+sign*(rank<5?2.65:-2.65);
      }else if(type==='rotor'){
        centre=(rank-(count-1)/2)*18;
      }
      return {rank,count,centre,road,independent};
    });
    layouts.set(sim,marks);
  }
  return marks[u.id]!;
}
