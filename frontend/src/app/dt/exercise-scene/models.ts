import { cargo } from './grounds';
import { amber, charcoal, Kit, light, orange, steel, white } from './kit';
import type { Landscape, Site } from './locations';
import { transportModel } from './transport';
export { rosterModel } from './transport';

const olive=0x586448,canvas=0xa59c72,concrete=0xaeb3a4,slate=0x516773;
const glass=0x203f4d,interior=0x1f3034,oxide=0xac5535;

// The exported structures share the same ground plane as the terrain props.
// Fixed sites lift them onto a slab and leave the front apron free for replay.
export function shelter(k:Kit,x:number,z:number,paint:number){
  k.box(x,z,3.96,2.76,1.49,0,paint);
  k.box(x,z,3.45,2.76,.24,1.48,paint);
  k.box(x,z,2.97,3.02,.16,1.71,paint);
  for(const side of [-1,1]){
    k.part('block',x+side*1.75,z,.77,3.02,.14,1.53,paint,0,-side*.62);
    for(const t of [-1,1])k.box(x+side*1.93,z+t*1.37,.16,.15,1.47,0,charcoal);
    k.box(x+side*1.98,z,.09,1.26,.44,.71,glass);
  }
  for(const i of [-1,0,1])k.box(x+i*.99,z,.09,3.06,.08,1.86,concrete);
  k.box(x+.68,z+1.4,1.04,.1,1.39,0,interior);
  k.box(x+.68,z+1.45,1.17,.16,.19,1.29,canvas);
  k.box(x-.87,z+1.4,1.22,.09,.5,.7,glass);
  k.box(x-.87,z+1.44,.09,.06,.5,.7,concrete);
  return 1.94;
}

// Recessed maintenance floor, rear wall, one shutter and one open service bay.
export function warehouse(k:Kit,x:number,z:number,paint:number){
  k.box(x,z,6.21,4.57,.12,0,slate);
  k.box(x,z-2.13,5.91,.23,2.69,.09,interior);
  k.box(x,z,6.13,4.47,.19,2.62,concrete);
  k.box(x,z,4.4,4.47,.18,2.81,concrete);
  k.box(x,z,2.32,4.47,.19,2.99,concrete);
  for(const side of [-1,1]){
    k.box(x+side*2.91,z,.25,4.45,2.57,.1,concrete);
    k.box(x+side*3.04,z,.08,3.87,.47,1.88,glass);
    for(const i of [-2,-1,0,1,2])k.box(x+side*3.04,z+i*1.07,.15,.14,2.59,.1,paint);
    k.part('block',x+side*1.56,z,3.26,4.88,.18,2.88,paint,0,-side*.19);
    for(const i of [-2,-1,0,1,2])k.part('block',x+side*1.56,z+i*1.09,3.26,.08,.07,3.06,light,0,-side*.19);
    for(const t of [-1,1])k.box(x+side*1.41+t*1.27,z+1.53,.1,1.46,.03,.12,amber);
  }
  k.box(x,z,.43,4.88,.18,3.19,steel);
  k.box(x,z+2.15,.24,.25,2.69,.1,paint);
  k.box(x,z+2.19,5.91,.24,.36,2.38,paint);
  k.box(x-1.46,z+2.08,2.74,.13,2.28,.12,slate);
  for(let j=0;j<5;j++)k.box(x-1.46,z+2.16,2.67,.07,.12,.42+j*.4,steel);
  k.box(x+1.43,z-1.58,2.26,.85,1.04,.12,olive);
  k.box(x+1.43,z-1.58,2.35,.9,.13,1.16,canvas);
  return 3.45;
}

export function pad(k:Kit,x:number,z:number,d=7.45){
  k.post(x,z,d,.15,0,slate);
  k.part('ring',x,z,d*.81,d*.81,.01,.17,white);
  for(const side of [-1,1])k.box(x+side*d*.12,z,d*.07,d*.43,.02,.17,amber);
  k.box(x,z,d*.23,d*.08,.02,.17,amber);
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    k.post(x+d*.46*Math.sin(a),z+d*.46*Math.cos(a),.21,.11,.15,light);
  }
  return .26;
}

export function tower(k:Kit,x:number,z:number){
  k.box(x,z,2.78,2.78,.43,0,slate);
  k.box(x,z,2.19,2.19,4.36,.4,concrete);
  k.box(x,z+1.11,.9,.15,1.68,.42,glass);
  for(const side of [-1,1]){
    k.box(x+side*1.09,z,.12,.65,4.23,.4,slate);
    for(const h of [2.36,3.49])k.box(x,z+side*1.09,1.28,.1,.48,h,glass);
  }
  k.box(x,z,3.14,3.14,.38,4.37,slate);
  k.box(x,z,3.76,3.76,.2,4.75,light);
  k.box(x,z,3.22,3.22,.45,4.94,steel);
  k.box(x,z,3.29,3.29,1.1,5.38,glass);
  for(const i of [-1,0,1])for(const j of [-1,0,1]){
    if(i||j)k.box(x+i*1.64,z+j*1.64,.13,.13,1.12,5.38,light);
  }
  k.box(x,z,3.76,3.76,.21,6.47,slate);
  k.box(x,z,2.62,2.62,.24,6.67,steel);
  k.post(x,z,.13,1.41,6.91,light);
  k.post(x,z,.25,.25,8.3,orange);
  return 8.55;
}

export function crane(k:Kit,x:number,z:number){
  for(const side of [-1,1]){
    k.box(x+side*1.23,z,.56,3.51,.49,0,charcoal);
    for(const t of [-1,1]){
      k.part('block',x+side*1.12,z+t*1.28,.31,.39,4.92,.41,amber,0,side*.06);
      k.part('block',x+side*1.12,z+t*.64,.14,.14,3.47,.29,oxide,Math.PI/2,t*.37);
    }
    k.box(x,z+side*1.28,3.09,.42,.33,5.24,amber);
    k.box(x-.37,z+side*3.39,.73,.51,.47,5.76,oxide);
  }
  k.box(x,z,3.16,2.86,.22,5.55,slate);
  k.box(x-.37,z,.61,7.34,.48,5.76,amber);
  k.box(x+1.01,z-.87,1.21,1.23,.87,5.76,glass);
  k.box(x+1.01,z-.87,1.31,1.36,.14,6.62,amber);
  for(const s of [-1,1])k.post(x-.37+s*.24,z+3.17,.07,2.49,3.32,charcoal);
  k.box(x-.37,z+3.17,1.71,.83,.22,3.24,slate);
  k.box(x-.37,z+3.17,1.64,.79,.73,2.51,canvas);
  return 6.77;
}

function caseRack(k:Kit,x:number,z:number,paint:number){
  k.box(x,z,1.85,1.27,.16,0,slate);
  k.box(x,z,1.72,1.21,.75,.16,paint);
  k.box(x,z,1.81,1.26,.16,.91,paint);
  for(const side of [-1,1])k.box(x+side*.52,z,.14,1.28,.95,.14,charcoal);
}

function pennant(k:Kit,x:number,z:number,paint:number){
  k.post(x,z,.52,.37,0,slate);
  k.post(x,z,.11,4.52,.33,steel);
  k.box(x+.63,z,1.28,.09,.66,4.18,paint);
  k.box(x+.35,z,.15,.11,.66,4.18,light);
}

// Stepped duty building with a glazed upper storey and a stores annex.
function command(k:Kit,paint:number){
  k.box(-1.04,-.51,4.7,3.99,.29,0,slate);
  k.box(-1.04,-.51,4.48,3.74,1.72,.29,concrete);
  k.box(-1.04,-.51,4.83,4.07,.19,1.99,paint);
  k.box(-1.32,-.79,3.91,3.19,.45,2.17,concrete);
  k.box(-1.32,-.79,3.91,3.19,.75,2.62,glass);
  k.box(-1.32,-.79,4.33,3.55,.23,3.36,paint);
  k.box(-1.32,-.79,3.79,3.04,.07,3.59,concrete);
  k.box(-2.02,-1.18,1.34,1.15,.38,3.65,steel);
  k.post(-2.02,-1.18,.74,.09,4.03,charcoal);
  for(const side of [-1,1]){
    for(let i=0;i<4;i++)k.box(-3.24+i*1.28,-.79+side*1.57,.12,.15,.79,2.61,concrete);
    k.box(-1.32+side*1.92,-.79,.15,.14,.79,2.61,concrete);
    k.box(-2.05+side*.64,1.38,.95,.1,.69,.83,glass);
    k.box(.32+side*.61,1.8,.13,.13,1.77,.14,paint);
    k.box(.32,1.74-side*.19,1.36,.39,.15,side>0 ? .15 : 0,concrete);
  }
  k.box(.32,1.39,1.05,.14,1.6,.29,glass);
  k.box(.32,1.73,1.68,.94,.17,1.84,paint);
  k.box(2.33,-.74,2.32,2.86,1.95,0,paint);
  k.box(2.33,-.74,2.57,3.09,.2,1.94,slate);
  k.box(2.33,.71,1.75,.12,1.59,.05,steel);
  caseRack(k,2.74,1.74,canvas);
  pennant(k,-3.76,2.27,paint);
  return 4.85;
}

function office(k:Kit,paint:number){
  shelter(k,-1.73,-.89,paint);
  k.box(1.94,-.86,3.16,3.25,.18,2.05,slate);
  for(const s of [-1,1]){
    for(const t of [-1,1])k.post(1.94+s*1.39,-.86+t*1.43,.14,2.06,0,steel);
    caseRack(k,1.94,-.86+s*.67,s<0?canvas:olive);
  }
  for(const x of [-2.69,2.56])caseRack(k,x,1.82,paint);
  return 2.23;
}

function store(k:Kit,paint:number){
  k.at(-1.5,-1.23,0,0,()=>cargo(k,oxide));
  k.at(-1.5,-1.23,1.79,0,()=>cargo(k,paint));
  k.at(-1.5,1.06,0,0,()=>cargo(k,canvas));
  k.at(2.55,-.29,0,Math.PI/2,()=>cargo(k,olive));
  return 3.58;
}

// Open sides keep the lift rails, recessed floor and striped posts visible.
function inspection(k:Kit,paint:number){
  k.box(0,0,6.86,5.47,.06,0,slate);
  k.box(0,.01,1.89,5.06,.045,.06,interior);
  for(const side of [-1,1]){
    k.box(side*1.19,.01,.5,5.06,.09,.06,steel);
    k.box(side*1.5,.01,.09,5.06,.03,.06,amber);
    for(const t of [-1,1]){
      const x=side*2.36,z=t*2.14;
      k.box(x,z,.27,.28,3.07,.06,slate);
      k.box(x,z,.35,.38,1.29,.06,amber);
      for(const h of [.33,.87])k.box(x,z,.37,.39,.25,h,charcoal);
    }
    k.box(side*2.36,0,.31,4.94,.37,2.89,paint);
    k.part('block',side*1.42,0,2.95,5.22,.21,3.21,paint,0,-side*.12);
    for(const z of [-2.24,-1.12,0,1.12,2.24])
      k.part('block',side*1.42,z,2.95,.11,.11,3.42,concrete,0,-side*.12);
    k.box(side*3.25,-.68,.83,1.94,1.2,.06,paint);
    k.box(side*3.25,-.68,.86,1.97,.12,1.26,canvas);
  }
  k.box(0,.92,4.78,.4,.31,2.65,amber);
  return 3.71;
}

function chiller(k:Kit,x:number,paint:number){
  k.box(x,-.13,3.1,4.63,.36,0,slate);
  k.box(x,-.13,2.97,4.43,2.5,.35,light);
  k.box(x,-.13,3.07,4.53,.23,2.84,paint);
  k.box(x,2.1,2.36,.12,1.91,.52,steel);
  for(let i=0;i<5;i++)k.box(x,2.19,2.13,.1,.12,.81+i*.31,charcoal);
  for(const z of [-1.12,.86]){
    k.post(x,z,1.86,.14,3.06,concrete);
    k.post(x,z,1.63,.09,3.19,slate);
    for(const a of [0,Math.PI/3,-Math.PI/3])k.box(x,z,1.49,.21,.06,3.27,steel,a);
    k.post(x,z,.39,.14,3.27,light);
  }
  return 3.41;
}

function coolingBay(k:Kit,paint:number){
  chiller(k,-1.81,paint);
  return chiller(k,1.81,paint);
}

function coldStore(k:Kit,paint:number){
  shelter(k,-1.93,-.96,paint);
  for(const x of [-2.95,-.88])caseRack(k,x,1.56,canvas);
  return chiller(k,2.12,slate);
}

function pumpYard(k:Kit,paint:number){
  for(const s of [-1,1]){
    const x=s*1.9;
    k.post(x,-.86,3.02,2.49,0,steel);
    k.post(x,-.86,3.05,.44,1.63,paint);
    k.post(x,-.86,3.09,.14,2.47,light);
    k.post(x,-.86,1.16,.19,2.61,slate);
    k.box(x,1.99,2.88,1.49,.21,0,slate);
    k.box(x-.39,1.99,1.43,1.22,.93,.21,paint);
    for(const z of [1.42,2.55])k.part('drum',x+.68,z,.98,.98,.13,.62,slate,Math.PI/2,Math.PI/2);
    k.part('drum',x+.68,1.99,.77,.77,1.15,.12,amber,Math.PI/2,Math.PI/2);
  }
  return 2.8;
}

function quay(k:Kit,paint:number){
  k.at(.62,0,0,Math.PI/2,()=>crane(k,0,0));
  k.at(-2.96,0,0,Math.PI/2,()=>cargo(k,paint));
  return 6.77;
}

function berth(k:Kit,paint:number){
  shelter(k,-1.22,-.92,paint);
  k.at(2.48,0,0,Math.PI/2,()=>cargo(k,canvas));
  for(const x of [-3.39,-1.47,.44]){
    k.post(x,1.79,.41,.71,0,charcoal);
    k.post(x,1.79,.6,.16,.7,amber);
  }
  return 1.94;
}

function mooring(k:Kit,paint:number){
  k.at(-1.57,-1.32,0,0,()=>cargo(k,paint));
  k.post(2.48,-1.11,2.17,.51,0,slate);
  k.post(2.48,-1.11,1.38,2.45,.5,light);
  for(const y of [.98,2.14])k.post(2.48,-1.11,1.41,.48,y,oxide);
  k.post(2.48,-1.11,1.84,.21,2.94,slate);
  k.post(2.48,-1.11,.81,.76,3.14,amber);
  k.post(2.48,-1.11,1.09,.15,3.9,paint);
  for(let i=-2;i<=2;i++){
    const x=i*1.57;
    k.post(x,1.72,.68,.93,0,charcoal);
    k.post(x,1.72,.74,.19,.52,amber);
    k.post(x,1.72,.89,.17,.93,slate);
  }
  return 4.06;
}

function landing(k:Kit){
  pad(k,0,0,6.32);
  pennant(k,-3.85,-2.53,orange);
  return 4.85;
}

function apron(k:Kit,paint:number){
  pad(k,-1.1,0,5.48);
  k.at(2.97,-.69,0,Math.PI/2,()=>cargo(k,paint));
  caseRack(k,2.97,2.37,canvas);
  return 1.79;
}

function lighting(k:Kit,paint:number){
  shelter(k,-1.5,-1.08,paint);
  caseRack(k,2.12,-.92,slate);
  for(let i=-2;i<=2;i++){
    const x=i*1.47;
    k.post(x,1.98,.55,.22,0,slate);
    k.post(x,1.98,.17,1.27,.22,steel);
    k.post(x,1.98,.5,.4,1.45,amber);
    k.post(x,1.98,.55,.13,1.84,slate);
  }
  return 1.97;
}

type Building=(k:Kit,paint:number)=>number;
const workshop:Building=(k,paint)=>warehouse(k,0,0,paint);
const control:Building=k=>tower(k,0,0);

// These are silhouettes for sites 1–4 and 6. Their names, status and task
// assignments still come exclusively from the selected exercise or snapshot.
const buildings:Record<Landscape,{paint:number;sites:[Building,Building,Building,Building,Building]}>={
  TRAIL: {paint:olive,sites:[inspection,store,office,command,workshop]},
  BRIDGE:{paint:olive,sites:[control,office,inspection,command,workshop]},
  LIFT:  {paint:slate,sites:[command,workshop,landing,office,apron]},
  RUNWAY:{paint:slate,sites:[inspection,workshop,lighting,control,office]},
  REEF:  {paint:slate,sites:[command,store,quay,berth,mooring]},
  DOCK:  {paint:steel,sites:[berth,store,quay,command,mooring]},
  ISLAND:{paint:steel,sites:[apron,store,quay,command,mooring]},
  DEPOT: {paint:olive,sites:[coolingBay,command,inspection,workshop,coldStore]},
  FLOOD: {paint:olive,sites:[command,inspection,workshop,office,pumpYard]},
  FIRE:  {paint:oxide,sites:[command,pumpYard,inspection,office,workshop]},
};

export function model(k:Kit,area:Landscape,site:Site){
  if(site.index===5)return transportModel(k,area);
  const {paint,sites}=buildings[area];
  const draw=sites[site.index===6?4:site.index-1]!;
  k.box(0,0,9.2,8.7,.31,-.1,concrete);
  k.box(0,0,8.86,8.32,.04,.21,0x858f89);
  k.shadow(0,-.84,8.02,7.13,.26);
  // The work cart spans local z = 2.72 to 3.66. Its entire lane stays level.
  for(const z of [2.58,3.8])k.box(0,z,8.56,.09,.02,.25,white);
  for(const x of [-4.1,4.1])for(let i=-2;i<=2;i++)
    k.box(x,3.2+i*.21,.29,.1,.015,.25,amber,.42);
  let height=0;
  k.at(0,-.69,.25,0,()=>{height=draw(k,paint);});
  return height+.25;
}
